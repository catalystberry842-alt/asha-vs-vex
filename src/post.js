import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const AnimePostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uTime: { value: 0 },
    uChromatic: { value: 0 },
    uSpeedLines: { value: 0 },
    uSpeedLineColor: { value: new THREE.Color(0x39ff6a) },
    uSpecialGrade: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uChromatic;
    uniform float uSpeedLines;
    uniform vec3 uSpeedLineColor;
    uniform float uSpecialGrade;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    float hash11(float p) {
      p = fract(p * 0.1031);
      p *= p + 33.33;
      p *= p + p;
      return fract(p);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float aspect = uResolution.x / max(uResolution.y, 1.0);
      vec2 radial = vec2(centered.x * aspect, centered.y);
      float dist = length(radial);

      // 1. Radial chromatic aberration (heavy impacts, parries, dive slams, specials)
      float ca = clamp(uChromatic, 0.0, 1.0) * 0.014 * smoothstep(0.08, 0.85, dist);
      vec3 col;
      if (ca > 0.0001) {
        vec2 dir = normalize(centered + vec2(1e-5));
        col.r = texture2D(tDiffuse, clamp(vUv + dir * ca, 0.001, 0.999)).r;
        col.g = texture2D(tDiffuse, vUv).g;
        col.b = texture2D(tDiffuse, clamp(vUv - dir * ca, 0.001, 0.999)).b;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // 2. Subtle crisp micro-edge accent
      vec2 px = 1.0 / max(uResolution, vec2(1.0));
      float lc = luma(col);
      float lR = luma(texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb);
      float lU = luma(texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb);
      float edge = clamp((abs(lc - lR) + abs(lc - lU)) * 1.4, 0.0, 1.0);
      col *= (1.0 - edge * 0.04);

      // 3. Gentle cinematic daytime anime colour grade:
      //    warm sunlit highlights, slightly cool shadows, richer contrast & saturation
      float y = clamp(luma(col), 0.0, 1.0);
      vec3 shadowGrade = vec3(0.96, 0.99, 1.04);
      vec3 sunGrade = vec3(1.045, 1.015, 0.955);
      col *= mix(shadowGrade, sunGrade, smoothstep(0.16, 0.78, y));

      // Saturation boost
      float sat = mix(1.13, 1.25, clamp(uSpecialGrade, 0.0, 1.0));
      float lumPost = luma(col);
      col = mix(vec3(lumPost), col, sat);

      // Gentle perceptual contrast lift
      vec3 srgb = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
      float contrast = mix(1.06, 1.14, clamp(uSpecialGrade, 0.0, 1.0));
      srgb = clamp((srgb - 0.5) * contrast + 0.5, 0.0, 5.0);
      col = pow(srgb, vec3(2.2));

      // 4. Special / cinematic golden highlight grade
      if (uSpecialGrade > 0.001) {
        float sg = clamp(uSpecialGrade, 0.0, 1.0);
        vec3 warmGold = vec3(1.12, 1.01, 0.86);
        col *= mix(vec3(1.0), warmGold, sg * 0.45);
        float dramVig = smoothstep(0.32, 0.92, dist);
        col *= mix(1.0, 0.74, dramVig * sg);
      }

      // 5. Screen-edge anime speed lines (VEX charge, sprint, Sunrise Finale)
      if (uSpeedLines > 0.001) {
        float sl = clamp(uSpeedLines, 0.0, 1.0);
        float angle = atan(radial.y, radial.x);
        float stepT = floor(uTime * 20.0);
        float sector = floor((angle + 3.14159265) * 28.0);
        float rnd = hash11(sector + stepT * 19.37);
        float rnd2 = hash11(sector * 2.13 + stepT * 7.11);

        float wedge = fract((angle + 3.14159265) * 28.0);
        float lineShape = smoothstep(0.16, 0.36, wedge) * (1.0 - smoothstep(0.64, 0.84, wedge));
        float innerStart = mix(0.42, 0.62, rnd);
        float radialMask = smoothstep(innerStart, innerStart + 0.24, dist);
        float spike = step(0.38, rnd2) * lineShape * radialMask;

        float fineSector = floor((angle + 3.14159265) * 64.0);
        float fineRnd = hash11(fineSector + stepT * 31.7);
        float fineSpike = step(0.62, fineRnd) * smoothstep(0.48, 0.82, dist);

        float combined = clamp(spike * 0.85 + fineSpike * 0.55, 0.0, 1.0) * sl;
        vec3 lineCol = mix(uSpeedLineColor, vec3(1.0), 0.35 * fineSpike);
        col += lineCol * combined * 0.85;
      }

      // 6. Light cinematic edge vignette (keeps bright daytime sky open)
      float softVig = 1.0 - dot(centered, centered) * 0.24;
      col *= clamp(softVig, 0.84, 1.0);

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

/**
 * Desktop PC modern post-processing pipeline in exact order:
 *   RenderPass
 *   -> GTAOPass (subtle contact shadows; OFF on MEDIUM)
 *   -> UnrealBloomPass (threshold 0.85, strength 0.50; half-res on MEDIUM)
 *   -> AnimePostShader (colour grade, contrast/saturation, warm highlights, cool shadows, vignette, speed lines)
 *   -> BokehPass (Depth of Field ONLY during cinematics; OFF during gameplay & MEDIUM)
 *   -> SMAAPass (crisp edge anti-aliasing in linear-sRGB)
 *   -> OutputPass (ACESFilmic tone mapping + sRGB output)
 */
export function createPostProcessing(renderer, scene, camera) {
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);

  const w = Math.max(1, window.innerWidth || 1280);
  const h = Math.max(1, window.innerHeight || 720);
  renderer.setSize(w, h, false);

  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const canHalfFloat = !!(
    isWebGL2 &&
    (gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'))
  );
  const rtType = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const samples = isWebGL2 ? Math.min(4, renderer.capabilities.maxSamples || 0) : 0;

  const rt = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(w * pixelRatio)),
    Math.max(1, Math.floor(h * pixelRatio)),
    {
      type: rtType,
      samples,
    }
  );

  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(w, h);

  // 1. Base scene render pass
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // 2. Subtle Ground-Truth Ambient Occlusion (GTAOPass) so fighters & props sit grounded
  let gtaoPass = null;
  if (isWebGL2) {
    try {
      gtaoPass = new GTAOPass(scene, camera, Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
      gtaoPass.output = GTAOPass.OUTPUT.Default;
      gtaoPass.blendIntensity = 0.40;
      gtaoPass.updateGtaoMaterial({
        radius: 0.48,
        distanceExponent: 1.6,
        thickness: 1.0,
        scale: 1.0,
        samples: 8,
        distanceFallOff: 1.0,
      });
      gtaoPass.updatePdMaterial({
        lumaPhi: 8,
        depthPhi: 2,
        normalPhi: 3,
        radius: 4,
        samples: 8,
      });

      // Prevent sky dome, clouds, sun glare, transparent VFX, and outlines from writing into AO normal/depth buffer
      const origOverride = gtaoPass._overrideVisibility.bind(gtaoPass);
      gtaoPass._overrideVisibility = () => {
        origOverride();
        scene.traverse((object) => {
          if (
            object.userData?.skipAO ||
            object.userData?.isOutline ||
            object.isSprite ||
            (object.isMesh && object.material && !Array.isArray(object.material) && object.material.transparent)
          ) {
            object.visible = false;
          }
        });
      };

      composer.addPass(gtaoPass);
    } catch (err) {
      console.warn('[post] GTAOPass unavailable, skipping AO:', err);
      gtaoPass = null;
    }
  }

  // 3. Selective Bloom on bright VFX, gauntlet glow, sun glare, VEX green energy (threshold ~0.90, strength ~0.46)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
    0.46, // strength
    0.30, // radius
    0.90  // threshold
  );

  // Guard against NaN/Inf and cap peak energy so daytime sky & Fire Dragon stay vibrant without washing white
  bloomPass.materialHighPassFilter.fragmentShader =
    bloomPass.materialHighPassFilter.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 texel = texture2D( tDiffuse, vUv );\n' +
      'if (any(isnan(texel.rgb)) || any(isinf(texel.rgb))) texel.rgb = vec3(0.0);\n' +
      'texel.rgb = clamp(texel.rgb, vec3(0.0), vec3(4.5));'
    );
  bloomPass.materialHighPassFilter.needsUpdate = true;
  composer.addPass(bloomPass);

  // 4. Gentle daytime anime colour grade + impact chromatic + speed lines + light vignette
  const animePass = new ShaderPass(AnimePostShader);
  animePass.uniforms.uResolution.value.set(w * pixelRatio, h * pixelRatio);
  composer.addPass(animePass);

  // 5. Depth of Field ONLY in cinematics (VEX arrival, Sunrise Finale) — NEVER during gameplay!
  let bokehPass = null;
  try {
    bokehPass = new BokehPass(scene, camera, {
      focus: 5.5,
      aperture: 0.00016,
      maxblur: 0.0055,
    });
    bokehPass.enabled = false;
    composer.addPass(bokehPass);
  } catch (err) {
    console.warn('[post] BokehPass unavailable:', err);
    bokehPass = null;
  }

  // 6. SMAA anti-aliasing (runs in linear-sRGB right before OutputPass per Three.js SMAAPass docs)
  let smaaPass = null;
  try {
    smaaPass = new SMAAPass();
    composer.addPass(smaaPass);
  } catch (err) {
    console.warn('[post] SMAAPass unavailable:', err);
    smaaPass = null;
  }

  // 7. ACESFilmic tone mapping + linear -> sRGB output
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let hitChromatic = 0;
  let speedLines = 0;
  let specialGrade = 0;
  let currentDprCap = pixelRatio;
  let qualityTier = 'HIGH';
  let cinematicDofRequested = false;
  const startTime = performance.now();

  function applyResolution(ww, hh) {
    const dpr = Math.max(1.0, Math.min(window.devicePixelRatio || 1, currentDprCap));
    renderer.setPixelRatio(dpr);
    renderer.setSize(ww, hh, false);
    composer.setPixelRatio(dpr);
    composer.setSize(ww, hh);

    // On MEDIUM, halve bloom resolution (0.25x instead of 0.5x)
    const bloomScale = qualityTier === 'MEDIUM' ? 0.25 : 0.5;
    bloomPass.resolution.set(
      Math.max(1, Math.floor(ww * bloomScale)),
      Math.max(1, Math.floor(hh * bloomScale))
    );
    if (gtaoPass) {
      gtaoPass.setSize(Math.max(1, Math.floor(ww * 0.5)), Math.max(1, Math.floor(hh * 0.5)));
    }
    animePass.uniforms.uResolution.value.set(ww * dpr, hh * dpr);
  }

  function resize(newW, newH) {
    const ww = Math.max(1, Math.floor(newW));
    const hh = Math.max(1, Math.floor(newH));
    applyResolution(ww, hh);
  }

  function setPixelRatioCap(cap) {
    const next = Math.max(1.0, Math.min(2.0, Number(cap) || 1.0));
    if (next >= currentDprCap) return currentDprCap; // Never raise within same session
    currentDprCap = next;
    applyResolution(Math.max(1, window.innerWidth || 1280), Math.max(1, window.innerHeight || 720));
    return currentDprCap;
  }

  function setQualityTier(tier) {
    if (tier === 'MEDIUM' && qualityTier !== 'MEDIUM') {
      qualityTier = 'MEDIUM';
      if (gtaoPass) gtaoPass.enabled = false;
      if (bokehPass) bokehPass.enabled = false;
      applyResolution(Math.max(1, window.innerWidth || 1280), Math.max(1, window.innerHeight || 720));
    }
    return qualityTier;
  }

  function setCinematicDof(active, focusDistance = 5.5) {
    cinematicDofRequested = Boolean(active);
    if (!bokehPass) return;
    const allow = cinematicDofRequested && qualityTier === 'HIGH';
    bokehPass.enabled = allow;
    if (allow && bokehPass.uniforms?.focus) {
      bokehPass.uniforms.focus.value = Math.max(1.5, Number(focusDistance) || 5.5);
    }
  }

  function setHitChromatic(amount) {
    hitChromatic = Math.max(0, Math.min(1, Number(amount) || 0));
    animePass.uniforms.uChromatic.value = hitChromatic;
  }

  function setSpeedLines(amount, colorHex = 0x39ff6a) {
    speedLines = Math.max(0, Math.min(1, Number(amount) || 0));
    animePass.uniforms.uSpeedLines.value = speedLines;
    if (colorHex !== undefined && colorHex !== null) {
      animePass.uniforms.uSpeedLineColor.value.set(colorHex);
    }
  }

  function setSpecialGrade(amount) {
    specialGrade = Math.max(0, Math.min(1, Number(amount) || 0));
    animePass.uniforms.uSpecialGrade.value = specialGrade;
  }

  function setBloomStrength(val) {
    bloomPass.strength = Math.max(0, Math.min(0.62, Number(val) || 0));
  }

  function render() {
    animePass.uniforms.uTime.value = (performance.now() - startTime) * 0.001;
    composer.render();
  }

  return {
    composer,
    renderPass,
    gtaoPass,
    bloomPass,
    animePass,
    bokehPass,
    smaaPass,
    outputPass,
    render,
    resize,
    setPixelRatioCap,
    setQualityTier,
    getQualityTier: () => qualityTier,
    setCinematicDof,
    setHitChromatic,
    setSpeedLines,
    setSpecialGrade,
    setBloomStrength,
  };
}
