import * as THREE from 'three';

const _gradientCache = new Map();

/**
 * Create a crisp NearestFilter DataTexture gradient map for Genshin / ZZZ daytime cel-shading.
 * Default 3 steps gives bright lit band, clean midtone, and luminous daytime shadow floor.
 */
export function createToonGradient(steps = 3) {
  const n = Math.max(2, Math.min(8, Math.round(steps)));
  if (_gradientCache.has(n)) return _gradientCache.get(n);

  const data = new Uint8Array(n * 4);
  const presets = {
    2: [160, 255],
    3: [156, 210, 255],
    4: [148, 186, 222, 255],
  };
  const vals = presets[n] || Array.from({ length: n }, (_, i) =>
    Math.round(152 + (i / (n - 1)) * (255 - 152))
  );

  for (let i = 0; i < n; i++) {
    const v = vals[i];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  _gradientCache.set(n, tex);
  return tex;
}

/** Legacy alias for compatibility */
export function getToonGradientMap(steps = 3) {
  return createToonGradient(steps);
}

const _outlineMatCache = new Map();

/**
 * Create (or reuse cached) scale-invariant view-space extruded inverted-hull outline material.
 * Works identically on SkinnedMesh (cm-scale Mixamo FBX/GLB) and static Mesh (any scale).
 */
export function createOutlineMaterial(thickness = 0.008, color = 0x1a1e2e) {
  const key = `${Number(thickness).toFixed(4)}_${new THREE.Color(color).getHexString()}`;
  if (_outlineMatCache.has(key)) return _outlineMatCache.get(key);

  const mat = new THREE.MeshBasicMaterial({
    color,
    side: THREE.BackSide,
    fog: true,
  });

  const uniforms = {
    uOutlineThickness: { value: thickness },
  };
  mat.userData.outlineUniforms = uniforms;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = uniforms.uOutlineThickness;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uOutlineThickness;'
      )
      .replace(
        '#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )',
        '#if 1'
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec3 _outN = transformedNormal;
        #ifdef FLIP_SIDED
          _outN = -_outN;
        #endif
        float _outNLen = length(_outN);
        vec3 _safeViewN = _outNLen > 1e-4 ? (_outN / _outNLen) : vec3(0.0, 1.0, 0.0);
        float _distScale = clamp(-mvPosition.z * 0.06, 0.72, 2.0);
        mvPosition.xyz += _safeViewN * (uOutlineThickness * _distScale);
        gl_Position = projectionMatrix * mvPosition;`
      );
  };

  mat.customProgramCacheKey = () => 'daytime-anime-outline-v2';
  _outlineMatCache.set(key, mat);
  return mat;
}

/**
 * Create an inverted-hull outline mesh for either a SkinnedMesh (sharing the exact skeleton
 * and bindMatrix) or a static Mesh.
 */
export function createOutlineMesh(mesh, thickness = 0.008, color = 0x1a1e2e) {
  if (!mesh || !mesh.geometry) return null;

  if (!mesh.geometry.getAttribute('normal')) {
    mesh.geometry.computeVertexNormals();
  }

  const outlineMat = createOutlineMaterial(thickness, color);
  let outline;

  if (mesh.isSkinnedMesh && mesh.skeleton) {
    outline = new THREE.SkinnedMesh(mesh.geometry, outlineMat);
    outline.bindMode = mesh.bindMode;
    outline.bind(mesh.skeleton, mesh.bindMatrix);
    outline.frustumCulled = false;
  } else {
    outline = new THREE.Mesh(mesh.geometry, outlineMat);
    outline.frustumCulled = mesh.frustumCulled;
  }

  outline.name = `${mesh.name || 'mesh'}_outline`;
  outline.castShadow = false;
  outline.receiveShadow = false;
  outline.userData.isOutline = true;
  outline.userData.skipCel = true;
  return outline;
}

/**
 * Create a daytime Genshin/ZZZ cel-shaded MeshToonMaterial with:
 * - Crisp 3-band NearestFilter gradientMap
 * - Warm sunlit highlights & cool sky-blue shadow tint
 * - Optional crisp anime Fresnel rim glow
 * - Preserved embedded diffuse/baseColor map & subtle normalMap when preserveTextures is true
 */
export function createCelMaterial(sourceMat, options = {}) {
  const {
    preserveTextures = true,
    steps = 3,
    normalScale = 0.35,
    shadowTint = 0xd2dbed,
    sunWarmth = 0xfff8ee,
    rimColor = 0xe8f4ff,
    rimIntensity = 0.22,
    rimPower = 3.2,
    color = null,
    emissive = null,
    emissiveIntensity = null,
    side = null,
  } = options;

  const isSourceMat = sourceMat && sourceMat.isMaterial;
  const srcMap = preserveTextures && isSourceMat ? sourceMat.map || null : null;
  const srcNormal = preserveTextures && isSourceMat ? sourceMat.normalMap || null : null;
  const srcAlpha = preserveTextures && isSourceMat ? sourceMat.alphaMap || null : null;
  const srcEmissiveMap = preserveTextures && isSourceMat ? sourceMat.emissiveMap || null : null;

  if (srcMap && srcMap.colorSpace !== THREE.SRGBColorSpace) {
    srcMap.colorSpace = THREE.SRGBColorSpace;
  }
  if (srcEmissiveMap && srcEmissiveMap.colorSpace !== THREE.SRGBColorSpace) {
    srcEmissiveMap.colorSpace = THREE.SRGBColorSpace;
  }

  let baseColor;
  if (color !== null && !preserveTextures) {
    baseColor = new THREE.Color(color);
  } else if (preserveTextures && srcMap) {
    // Keep 4K embedded diffuse textures bright (Mixamo FBX Phong often exports dim #cccccc)
    baseColor = color !== null ? new THREE.Color(color) : new THREE.Color(0xffffff);
  } else if (isSourceMat && sourceMat.color) {
    baseColor = sourceMat.color.clone();
    if (color !== null) {
      baseColor.multiply(new THREE.Color(color));
    }
  } else {
    baseColor = new THREE.Color(color !== null ? color : 0xffffff);
  }

  const baseEmissive = emissive !== null
    ? new THREE.Color(emissive)
    : (isSourceMat && sourceMat.emissive ? sourceMat.emissive.clone() : new THREE.Color(0x000000));

  const finalEmissiveIntensity = emissiveIntensity !== null
    ? emissiveIntensity
    : (isSourceMat && typeof sourceMat.emissiveIntensity === 'number' ? sourceMat.emissiveIntensity : 1.0);

  const params = {
    name: isSourceMat ? sourceMat.name : '',
    color: baseColor,
    gradientMap: createToonGradient(steps),
    emissive: baseEmissive,
    emissiveIntensity: finalEmissiveIntensity,
    transparent: isSourceMat ? Boolean(sourceMat.transparent) : false,
    opacity: isSourceMat && typeof sourceMat.opacity === 'number' ? sourceMat.opacity : 1.0,
    alphaTest: isSourceMat && typeof sourceMat.alphaTest === 'number' ? sourceMat.alphaTest : 0,
    side: side !== null ? side : (isSourceMat ? sourceMat.side : THREE.FrontSide),
    vertexColors: isSourceMat ? Boolean(sourceMat.vertexColors) : false,
  };

  if (srcMap) params.map = srcMap;
  if (srcAlpha) params.alphaMap = srcAlpha;
  if (srcEmissiveMap) params.emissiveMap = srcEmissiveMap;
  if (srcNormal) {
    params.normalMap = srcNormal;
    params.normalScale = new THREE.Vector2(normalScale, normalScale);
  }

  const toon = new THREE.MeshToonMaterial(params);

  const uShadowTint = { value: new THREE.Color(shadowTint) };
  const uSunWarmth = { value: new THREE.Color(sunWarmth) };
  const uRimColor = { value: new THREE.Color(rimColor) };
  const uRimIntensity = { value: rimIntensity };
  const uRimPower = { value: rimPower };

  toon.userData.celUniforms = {
    uShadowTint,
    uSunWarmth,
    uRimColor,
    uRimIntensity,
    uRimPower,
  };

  toon.onBeforeCompile = (shader) => {
    shader.uniforms.uShadowTint = uShadowTint;
    shader.uniforms.uSunWarmth = uSunWarmth;
    shader.uniforms.uRimColor = uRimColor;
    shader.uniforms.uRimIntensity = uRimIntensity;
    shader.uniforms.uRimPower = uRimPower;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uShadowTint;
        uniform vec3 uSunWarmth;
        uniform vec3 uRimColor;
        uniform float uRimIntensity;
        uniform float uRimPower;`
      )
      .replace(
        'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
        `float _baseLum = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.06);
        float _dirLum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
        float _litBand = smoothstep(0.16, 0.58, clamp(_dirLum / _baseLum, 0.0, 1.0));
        vec3 _celTint = mix(uShadowTint, uSunWarmth, _litBand);
        vec3 _litColor = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * _celTint;

        vec3 _viewDir = normalize(vViewPosition);
        float _ndotv = clamp(dot(normalize(normal), _viewDir), 0.0, 1.0);
        float _rimRaw = pow(1.0 - _ndotv, uRimPower);
        float _rimStep = smoothstep(0.42, 0.78, _rimRaw);
        float _rimUp = clamp(normal.y * 0.45 + 0.65, 0.25, 1.0);
        vec3 _rimLight = uRimColor * (_rimStep * uRimIntensity * _rimUp * (0.45 + 0.55 * _litBand));

        vec3 outgoingLight = _litColor + _rimLight + totalEmissiveRadiance;`
      );
  };

  toon.customProgramCacheKey = () => 'genshin-daytime-cel-v2';
  return toon;
}

/**
 * Recursively apply Genshin/ZZZ cel-shading (and optional inverted-hull outlines) to an Object3D.
 * Preserves 4K embedded diffuse + subtle normalMap textures by default and supports both
 * SkinnedMesh and static Mesh.
 */
export function applyCelShading(object, options = {}) {
  if (!object) return object;

  const {
    preserveTextures = true,
    outline = false,
    outlineThickness = 0.008,
    outlineColor = 0x1a1e2e,
    castShadow = true,
    receiveShadow = true,
  } = options;

  const meshes = [];
  object.traverse((child) => {
    if (!child.isMesh) return;
    if (child.userData && (child.userData.isOutline || child.userData.skipCel)) return;
    meshes.push(child);
  });

  const materialMap = new Map();
  const convertMat = (m) => {
    if (!m) return createCelMaterial(null, options);
    if (m.userData && m.userData.skipCel) return m;
    if (materialMap.has(m)) return materialMap.get(m);
    const cel = createCelMaterial(m, { ...options, preserveTextures });
    materialMap.set(m, cel);
    return cel;
  };

  for (const mesh of meshes) {
    if (mesh.geometry && !mesh.geometry.getAttribute('normal')) {
      mesh.geometry.computeVertexNormals();
    }

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(convertMat);
    } else if (mesh.material) {
      mesh.material = convertMat(mesh.material);
    } else {
      mesh.material = createCelMaterial(null, options);
    }

    if (castShadow !== null) mesh.castShadow = Boolean(castShadow);
    if (receiveShadow !== null) mesh.receiveShadow = Boolean(receiveShadow);

    if (outline) {
      // Remove existing outline child if re-applying
      const prev = mesh.children.find((c) => c.userData && c.userData.isOutline);
      if (prev) {
        mesh.remove(prev);
        if (prev.material) prev.material.dispose();
      }
      const outlineMesh = createOutlineMesh(mesh, outlineThickness, outlineColor);
      if (outlineMesh) {
        mesh.add(outlineMesh);
      }
    }
  }

  return object;
}
