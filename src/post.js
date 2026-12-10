import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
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

      // 1. Radial chromatic aberration (for heavy impacts, parries, dive slams, specials)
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

      // 2. Subtle crisp anime micro-edge accent (keeps daytime cel silhouettes sharp at 1440p)
      vec2 px = 1.0 / max(uResolution, vec2(1.0));
      float lc = luma(col);
      float lR = luma(texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb);
      float lU = luma(texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb);
      float edge = clamp((abs(lc - lR) + abs(lc - lU)) * 1.6, 0.0, 1.0);
      col *= (1.0 - edge * 0.055);

      // 3. Vibrant Genshin / ZZZ daytime anime color grade
      float y = clamp(luma(col), 0.0, 1.0);
      // Gentle cool-neutral shadow lift + subtle warm sunlit highlights (never crushes shadows blue)
      vec3 shadowGrade = vec3(0.99, 0.995, 1.02);
      vec3 sunGrade = vec3(1.03, 1.01, 0.96);
      col *= mix(shadowGrade, sunGrade, smoothstep(0.18, 0.78, y));

      // Saturation boost (crisp vivid anime colours)
      float sat = mix(1.10, 1.24, clamp(uSpecialGrade, 0.0, 1.0));
      float lumPost = luma(col);
      col = mix(vec3(lumPost), col, sat);

      // Subtle perceptual contrast lift
      vec3 srgb = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
      float contrast = mix(1.03, 1.12, clamp(uSpecialGrade, 0.0, 1.0));
      srgb = clamp((srgb - 0.5) * contrast + 0.5, 0.0, 5.0);
      col = pow(srgb, vec3(2.2));

      // 4. Special / cinematic fiery golden highlight grade
      if (uSpecialGrade > 0.001) {
        float sg = clamp(uSpecialGrade, 0.0, 1.0);
        vec3 warmGold = vec3(1.12, 1.01, 0.86);
        col *= mix(vec3(1.0), warmGold, sg * 0.48);
        float dramVig = smoothstep(0.32, 0.92, dist);
        col *= mix(1.0, 0.72, dramVig * sg);
      }

      // 5. Screen-edge anime speed lines (VEX charge, sprint, Sunrise Finale)
      if (uSpeedLines > 0.001) {
        float sl = clamp(uSpeedLines, 0.0, 1.0);
        float angle = atan(radial.y, radial.x);
        // Step time at 20 FPS for authentic hand-drawn anime flicker
        float stepT = floor(uTime * 20.0);
        float sector = floor((angle + 3.14159265) * 28.0);
        float rnd = hash11(sector + stepT * 19.37);
        float rnd2 = hash11(sector * 2.13 + stepT * 7.11);

        // Sharp angular wedge streaks radiating from outside the action center
        float wedge = fract((angle + 3.14159265) * 28.0);
        float lineShape = smoothstep(0.16, 0.36, wedge) * (1.0 - smoothstep(0.64, 0.84, wedge));
        float innerStart = mix(0.42, 0.62, rnd);
        float radialMask = smoothstep(innerStart, innerStart + 0.24, dist);
        float spike = step(0.38, rnd2) * lineShape * radialMask;

        // Secondary finer bright streaks
        float fineSector = floor((angle + 3.14159265) * 64.0);
        float fineRnd = hash11(fineSector + stepT * 31.7);
        float fineSpike = step(0.62, fineRnd) * smoothstep(0.48, 0.82, dist);

        float combined = clamp(spike * 0.85 + fineSpike * 0.55, 0.0, 1.0) * sl;
        vec3 lineCol = mix(uSpeedLineColor, vec3(1.0), 0.35 * fineSpike);
        col += lineCol * combined * 0.88;
      }

      // 6. Very gentle daytime edge framing vignette (keeps sky bright and open)
      float softVig = 1.0 - dot(centered, centered) * 0.20;
      col *= clamp(softVig, 0.88, 1.0);

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

/**
 * Create the desktop PC max-graphics post-processing pipeline:
 * RenderPass -> selective high-threshold UnrealBloomPass -> Anime Grade + Chromatic + SpeedLines -> OutputPass.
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

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // High-threshold selective bloom so bright daytime sky, VEX intro, and Fire Dragon stay crisp
  // and never blow out to solid white while HDR emissives keep a clean anime glow.
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
    0.28, // strength
    0.28, // radius
    1.08  // threshold
  );

  // Guard against NaN/Inf pixels poisoning the Gaussian mip pyramid
  bloomPass.materialHighPassFilter.fragmentShader =
    bloomPass.materialHighPassFilter.fragmentShader.replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 texel = texture2D( tDiffuse, vUv );\n' +
      'if (any(isnan(texel.rgb)) || any(isinf(texel.rgb))) texel.rgb = vec3(0.0);\n' +
      'texel.rgb = clamp(texel.rgb, vec3(0.0), vec3(6.0));'
    );
  bloomPass.materialHighPassFilter.needsUpdate = true;
  composer.addPass(bloomPass);

  const animePass = new ShaderPass(AnimePostShader);
  animePass.uniforms.uResolution.value.set(w * pixelRatio, h * pixelRatio);
  composer.addPass(animePass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let hitChromatic = 0;
  let speedLines = 0;
  let specialGrade = 0;
  const startTime = performance.now();

  function resize(newW, newH) {
    const ww = Math.max(1, Math.floor(newW));
    const hh = Math.max(1, Math.floor(newH));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(ww, hh, false);
    composer.setPixelRatio(dpr);
    composer.setSize(ww, hh);
    bloomPass.resolution.set(Math.max(1, Math.floor(ww * 0.5)), Math.max(1, Math.floor(hh * 0.5)));
    animePass.uniforms.uResolution.value.set(ww * dpr, hh * dpr);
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
    bloomPass.strength = Math.max(0, Math.min(0.45, Number(val) || 0));
  }

  function render() {
    animePass.uniforms.uTime.value = (performance.now() - startTime) * 0.001;
    composer.render();
  }

  return {
    composer,
    renderPass,
    bloomPass,
    animePass,
    outputPass,
    render,
    resize,
    setHitChromatic,
    setSpeedLines,
    setSpecialGrade,
    setBloomStrength,
  };
}
