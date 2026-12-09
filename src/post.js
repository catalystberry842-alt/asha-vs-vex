import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

function createPaperGrainTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  // Painterly paper + directional brush grain
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < size; y++) {
    const streak = (rand() - 0.5) * 28;
    for (let x = 0; x < size; x++) {
      const n = 128 + (rand() - 0.5) * 58 + streak * 0.45 + Math.sin(x * 0.25 + y * 0.08) * 12;
      const v = Math.max(0, Math.min(255, n)) | 0;
      const idx = (y * size + x) * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

const ArcaneGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    tGrain: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uEdgeStrength: { value: 0.15 },
    uGrainStrength: { value: 0.04 },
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
    uniform sampler2D tGrain;
    uniform vec2 uResolution;
    uniform float uEdgeStrength;
    uniform float uGrainStrength;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      // 1. Luminance Sobel edge darkening (0.15)
      if (uEdgeStrength > 0.001) {
        vec2 tx = 1.0 / uResolution;
        float tl = luma(texture2D(tDiffuse, vUv + vec2(-tx.x,  tx.y)).rgb);
        float t  = luma(texture2D(tDiffuse, vUv + vec2( 0.0,   tx.y)).rgb);
        float tr = luma(texture2D(tDiffuse, vUv + vec2( tx.x,  tx.y)).rgb);
        float l  = luma(texture2D(tDiffuse, vUv + vec2(-tx.x,  0.0 )).rgb);
        float r  = luma(texture2D(tDiffuse, vUv + vec2( tx.x,  0.0 )).rgb);
        float bl = luma(texture2D(tDiffuse, vUv + vec2(-tx.x, -tx.y)).rgb);
        float b  = luma(texture2D(tDiffuse, vUv + vec2( 0.0,  -tx.y)).rgb);
        float br = luma(texture2D(tDiffuse, vUv + vec2( tx.x, -tx.y)).rgb);

        float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
        float gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
        float edge = clamp(sqrt(gx * gx + gy * gy) * 1.4, 0.0, 1.0);
        col *= (1.0 - edge * uEdgeStrength);
      }

      // 2. Arcane colour grading: teal in shadows, warm amber in highlights
      float y = clamp(luma(col), 0.0, 1.0);
      vec3 shadowTint = vec3(0.90, 1.04, 1.08);
      vec3 highTint   = vec3(1.07, 1.01, 0.91);
      col *= mix(shadowTint, highTint, smoothstep(0.15, 0.78, y));

      // Saturation 1.1
      float lum2 = luma(col);
      col = mix(vec3(lum2), col, 1.1);

      // Contrast 1.08 in perceptual space so linear darks are never crushed to black
      vec3 gCol = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
      gCol = clamp((gCol - 0.5) * 1.08 + 0.5, 0.0, 4.0);
      col = pow(gCol, vec3(2.2));

      // 3. Subtle painterly paper & brush grain (0.04)
      float grain = texture2D(tGrain, vUv * 3.5).r - 0.5;
      col += grain * uGrainStrength;

      // 4. Soft vignette
      vec2 dc = vUv - 0.5;
      float vig = 1.0 - dot(dc, dc) * 0.55;
      col *= clamp(vig, 0.65, 1.0);

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

export class ArcanePostPipeline {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    this.maxDpr = isMobile ? Math.min(window.devicePixelRatio || 1, 1.5) : Math.min(window.devicePixelRatio || 1, 2.0);
    this.minDpr = 1.0;
    this.pixelRatio = this.maxDpr;
    renderer.setPixelRatio(this.pixelRatio);

    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    renderer.setSize(w, h, false);

    // Check if HalfFloat render target is actually supported by this GPU/driver
    const gl = renderer.getContext();
    const canHalfFloat = !!(
      renderer.capabilities.isWebGL2 &&
      (gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'))
    );
    const rtType = canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

    const rt = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * this.pixelRatio)),
      Math.max(1, Math.floor(h * this.pixelRatio)),
      { type: rtType, samples: 0 }
    );
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // UnrealBloomPass at HALF resolution (threshold 0.85, strength 0.55, radius 0.6)
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
      0.55,
      0.6,
      0.85
    );
    // Belt-and-suspenders NaN/Inf guard so a degenerate mesh pixel can never poison the Gaussian mip pyramid
    this.bloomPass.materialHighPassFilter.fragmentShader =
      this.bloomPass.materialHighPassFilter.fragmentShader.replace(
        'vec4 texel = texture2D( tDiffuse, vUv );',
        'vec4 texel = texture2D( tDiffuse, vUv );\n' +
        'if (any(isnan(texel.rgb)) || any(isinf(texel.rgb))) texel.rgb = vec3(0.0);\n' +
        'texel.rgb = clamp(texel.rgb, vec3(0.0), vec3(12.0));'
      );
    this.bloomPass.materialHighPassFilter.needsUpdate = true;
    this.composer.addPass(this.bloomPass);

    this.gradePass = new ShaderPass(ArcaneGradeShader);
    this.gradePass.uniforms.tGrain.value = createPaperGrainTexture(256);
    this.gradePass.uniforms.uResolution.value.set(w * this.pixelRatio, h * this.pixelRatio);
    this.composer.addPass(this.gradePass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Accumulate full-frame draw calls across all composer passes
    renderer.info.autoReset = false;

    // Dynamic resolution state
    this.frameSum = 0;
    this.frameCount = 0;
    this.fastStreak = 0;
    this.slowAtMinCount = 0;
    this.bloomEnabled = true;
    this.edgeEnabled = true;
    this.lastCalls = 0;
    this.lastTris = 0;
  }

  resize(w, h) {
    const ww = Math.max(1, w);
    const hh = Math.max(1, h);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(ww, hh, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(ww, hh);
    this.bloomPass.resolution.set(Math.max(1, Math.floor(ww * 0.5)), Math.max(1, Math.floor(hh * 0.5)));
    this.gradePass.uniforms.uResolution.value.set(ww * this.pixelRatio, hh * this.pixelRatio);
  }

  /**
   * Every 60 frames: if avg > 18.5 ms lower ratio by 0.15 down to 1.0;
   * if still slow at 1.0, disable bloom then edge detection.
   * After 180 consecutive frames < 13.5 ms, raise ratio by 0.1 up to maxDpr.
   */
  recordFrameMs(ms) {
    this.frameSum += ms;
    this.frameCount++;
    if (ms < 13.5) {
      this.fastStreak++;
    } else {
      this.fastStreak = 0;
    }

    if (this.frameCount >= 60) {
      const avg = this.frameSum / this.frameCount;
      this.frameSum = 0;
      this.frameCount = 0;

      if (avg > 18.5) {
        if (this.pixelRatio > this.minDpr + 0.01) {
          this.pixelRatio = Math.max(this.minDpr, +(this.pixelRatio - 0.15).toFixed(2));
          this.resize(window.innerWidth, window.innerHeight);
        } else {
          this.slowAtMinCount++;
          if (this.slowAtMinCount === 1 && this.bloomEnabled) {
            this.bloomEnabled = false;
            this.bloomPass.enabled = false;
          } else if (this.slowAtMinCount >= 2 && this.edgeEnabled) {
            this.edgeEnabled = false;
            this.gradePass.uniforms.uEdgeStrength.value = 0.0;
          }
        }
      }
    }

    if (this.fastStreak >= 180) {
      this.fastStreak = 0;
      if (this.pixelRatio < this.maxDpr - 0.01) {
        this.pixelRatio = Math.min(this.maxDpr, +(this.pixelRatio + 0.1).toFixed(2));
        this.resize(window.innerWidth, window.innerHeight);
      }
    }
  }

  render() {
    this.renderer.info.reset();
    this.composer.render();
    this.lastCalls = this.renderer.info.render.calls;
    this.lastTris = this.renderer.info.render.triangles;
  }
}
