import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { applyCelShading, createCelMaterial, createOutlineMesh } from './toon.js';
import { createPhysicsWorld } from './physics.js';
import { loadAndPlaceProps } from './props.js';
import { loadWithProgress } from './assetTracker.js';

const gltfLoader = new GLTFLoader();
const rgbeLoader = new RGBELoader();

function loadGlb(url, tracker, id, label) {
  return loadWithProgress(gltfLoader, url, tracker, id, label);
}

/**
 * Load 2K Poly Haven daytime sky HDRI into PMREM environment map for real IBL reflections
 * and soft daytime sky fill on PBR props, ground, copper roofs, and distant castle.
 */
async function loadDaytimeHDRI(scene, renderer, tracker) {
  if (!renderer) return null;
  try {
    const hdrTex = await loadWithProgress(
      rgbeLoader,
      './assets/sky_daytime.hdr',
      tracker,
      'sky_hdri',
      'Loading daytime sky lighting...'
    );
    // Soft-clamp extreme solar disc spikes (Poly Haven daytime HDRIs peak at ~65504)
    // in-place on HalfFloat data so PMREMGenerator works on all GPUs without blowing out diffuse PBR floors
    const data = hdrTex.image?.data;
    if (data && data.length && THREE.DataUtils?.fromHalfFloat && THREE.DataUtils?.toHalfFloat) {
      const knee = 3.0;
      const head = 1.5;
      for (let i = 0; i < data.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const v = THREE.DataUtils.fromHalfFloat(data[i + c]);
          if (!Number.isFinite(v) || v < 0) {
            data[i + c] = 0;
          } else if (v > knee) {
            const clamped = knee + Math.tanh((v - knee) / 10.0) * head;
            data[i + c] = THREE.DataUtils.toHalfFloat(clamped);
          }
        }
      }
      hdrTex.needsUpdate = true;
    }
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(hdrTex);
    hdrTex.dispose();
    pmrem.dispose();
    scene.environment = envRT.texture;
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = 0.58;
    }
    return envRT;
  } catch (err) {
    console.warn('[world] Daytime HDRI failed to load, continuing with hemisphere/directional fill:', err);
    return null;
  }
}

/**
 * Procedural high-res cobblestone street texture (warm sunlit anime town stone).
 */
function createCobblestoneTexture(anisotropy = 8) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  // Mortar base (warm sunlit stone mortar so shadows never crush dark blue)
  ctx.fillStyle = '#66646a';
  ctx.fillRect(0, 0, size, size);

  const rows = 12;
  const cols = 8;
  const cellH = size / rows;
  const cellW = size / cols;
  const palette = ['#989ba5', '#a5a19a', '#8f949f', '#ac9f93', '#9b9da6', '#b2aaa0'];

  let seed = 42;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cellW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cellW + offset + 3;
      const y = r * cellH + 3;
      const w = cellW - 6;
      const h = cellH - 6;
      const colHex = palette[Math.floor(rand() * palette.length)];

      ctx.fillStyle = colHex;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 7);
      ctx.fill();

      // Subtle top sunlit bevel highlight
      ctx.fillStyle = 'rgba(255, 250, 240, 0.16)';
      ctx.fillRect(x + 4, y + 2, w - 8, 5);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3.2, 9.5);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural sunlit rooftop texture: overlapping curved warm stone-copper panels
 * matching Rows 2-4 of the storyboard.
 */
function createRooftopPanelTexture(anisotropy = 8) {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  // Sun-baked warm stone-copper base
  ctx.fillStyle = '#bfb2a0';
  ctx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Concentric overlapping rooftop panel rings
  const ringCount = 9;
  const tones = ['#bfb2a0', '#b5a896', '#c5b7a5', '#b9ac9b', '#c8bba9'];
  for (let i = ringCount; i >= 1; i--) {
    const r = (i / ringCount) * (size * 0.49);
    ctx.fillStyle = tones[i % tones.length];
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Seam ring
    ctx.strokeStyle = '#6f655c';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Sunlit inner edge highlight
    ctx.strokeStyle = 'rgba(255, 248, 236, 0.20)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Radial curved panel joints + rivet dots
  const spokes = 24;
  ctx.strokeStyle = '#73695f';
  ctx.lineWidth = 3;
  for (let s = 0; s < spokes; s++) {
    const a = (s / spokes) * Math.PI * 2;
    const innerR = (s % 2 === 0) ? size * 0.08 : size * 0.22;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
    ctx.lineTo(cx + Math.cos(a) * size * 0.49, cy + Math.sin(a) * size * 0.49);
    ctx.stroke();
  }

  // Outer copper-patina trim rim band
  ctx.strokeStyle = '#b46f43';
  ctx.lineWidth = 24;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.478, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#4c3224';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.464, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural scalloped BLUE-TILED roof texture matching the storyboard townhouses.
 */
function createBlueRoofTileTexture(anisotropy = 8) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#26539e';
  ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const cols = 8;
  const rh = size / rows;
  const cw = size / cols;
  const blues = ['#2d64bd', '#3671cf', '#2859a8', '#3e7ad9', '#2b5fb4'];

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + off;
      const y = r * rh;
      ctx.fillStyle = blues[(r * 5 + col + 10) % blues.length];
      ctx.beginPath();
      ctx.arc(x + cw * 0.5, y + rh * 0.55, cw * 0.52, 0, Math.PI);
      ctx.lineTo(x, y);
      ctx.lineTo(x + cw, y);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#18366b';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural copper-brown overlapping curved roof texture for surrounding rooftop domes.
 */
function createCopperDomeTexture(anisotropy = 8) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#a85e36';
  ctx.fillRect(0, 0, size, size);

  const rows = 8;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    ctx.fillStyle = r % 2 === 0 ? '#bd6c3f' : '#a45b34';
    ctx.fillRect(0, r * rh, size, rh - 2);
    ctx.fillStyle = '#6b381e';
    ctx.fillRect(0, (r + 1) * rh - 3, size, 3);
  }
  ctx.strokeStyle = '#733e22';
  ctx.lineWidth = 3;
  for (let col = 0; col < 8; col++) {
    ctx.beginPath();
    ctx.moveTo(col * 32, 0);
    ctx.lineTo(col * 32, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural glowing jagged molten-orange roof crack decal texture for shatterRoofAt().
 */
function createMoltenCrackTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Dark scorch ring
  const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, size * 0.44);
  grad.addColorStop(0, 'rgba(35, 16, 10, 0.85)');
  grad.addColorStop(0.5, 'rgba(42, 20, 12, 0.45)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.44, 0, Math.PI * 2);
  ctx.fill();

  // Jagged branching molten cracks
  const rays = 9;
  for (let i = 0; i < rays; i++) {
    const baseAngle = (i / rays) * Math.PI * 2 + (i % 2) * 0.22;
    let x = cx;
    let y = cy;
    const pts = [[x, y]];
    const segs = 6;
    for (let s = 1; s <= segs; s++) {
      const len = (size * 0.42) / segs;
      const jitter = Math.sin(i * 3.1 + s * 4.7) * 0.35;
      x += Math.cos(baseAngle + jitter) * len;
      y += Math.sin(baseAngle + jitter) * len;
      pts.push([x, y]);
    }

    // Outer fiery orange glow
    ctx.strokeStyle = '#ff5a00';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 14;
    ctx.beginPath();
    pts.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();

    // Inner white-yellow molten core
    ctx.strokeStyle = '#fff08a';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  // Bright center impact pit
  const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, 42);
  core.addColorStop(0, 'rgba(255, 250, 195, 1)');
  core.addColorStop(0.45, 'rgba(255, 130, 18, 0.92)');
  core.addColorStop(1, 'rgba(255, 80, 0, 0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, 42, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Vivid daytime anime sky dome shader (Genshin Impact / ZZZ bright azure sky + warm horizon glow).
 */
function createDaytimeSkyDome() {
  const skyGeom = new THREE.SphereGeometry(420, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(0x1b6ee0) },
      uMidSkyColor: { value: new THREE.Color(0x47a8f5) },
      uHorizonColor: { value: new THREE.Color(0xcceaff) },
      uSunDir: { value: new THREE.Vector3(0.42, 0.65, 0.32).normalize() },
      uSunColor: { value: new THREE.Color(0xfff6d8) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uZenithColor, smoothstep(0.24, 0.85, h));

        // Subtle crisp daytime sun disc & warm halo
        float sunDot = max(dot(dir, uSunDir), 0.0);
        col += uSunColor * pow(sunDot, 22.0) * 0.28;
        col += vec3(1.0, 0.98, 0.9) * smoothstep(0.9965, 0.9992, sunDot) * 0.85;

        // Soft below-horizon sky reflection so distant gaps never look black
        if (dir.y < 0.0) {
          col = mix(uHorizonColor, vec3(0.58, 0.78, 0.94), clamp(-dir.y * 3.0, 0.0, 1.0));
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeom, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -100;
  skyMesh.userData.skipAO = true;
  return skyMesh;
}

/**
 * Build ring of fluffy stylized cel-shaded cumulus cloud clusters drifting across the azure sky.
 */
function createStylizedClouds(scene) {
  const cloudGroup = new THREE.Group();
  cloudGroup.name = 'daytime_clouds';
  cloudGroup.userData.skipAO = true;
  scene.add(cloudGroup);

  const puffGeom = new THREE.IcosahedronGeometry(1, 2);
  // Custom anime cumulus cloud material: crisp snowy white top, soft cerulean sky-blue belly
  const cloudMat = new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(0xffffff) },
      uMidColor: { value: new THREE.Color(0xeef6ff) },
      uBottomColor: { value: new THREE.Color(0x9bc4ec) },
      uSunDir: { value: new THREE.Vector3(0.42, 0.72, 0.32).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      void main() {
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uBottomColor;
      uniform vec3 uSunDir;
      varying vec3 vNormalW;
      void main() {
        float sunLit = dot(vNormalW, uSunDir) * 0.5 + 0.5;
        float up = vNormalW.y * 0.5 + 0.5;
        float shade = sunLit * 0.55 + up * 0.45;
        // Crisp 3-band stylized anime cumulus shading
        vec3 col = shade > 0.64 ? uTopColor : (shade > 0.42 ? uMidColor : uBottomColor);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const clusters = [];
  const cloudDefs = [
    // Prominent dramatic cumulus bank framing the castle & north horizon (exact storyboard match!)
    { angle: -Math.PI * 0.5, dist: 215, y: 42, scale: 1.55, speed: 0.0045 },
    { angle: -Math.PI * 0.36, dist: 205, y: 50, scale: 1.45, speed: 0.0052 },
    { angle: -Math.PI * 0.64, dist: 210, y: 46, scale: 1.40, speed: 0.0048 },
    { angle: -Math.PI * 0.22, dist: 225, y: 58, scale: 1.25, speed: 0.0060 },
    { angle: -Math.PI * 0.78, dist: 225, y: 55, scale: 1.30, speed: 0.0056 },
    // Surrounding sky clouds
    { angle:  0.05, dist: 230, y: 66, scale: 1.20, speed: 0.0050 },
    { angle:  0.65, dist: 240, y: 74, scale: 1.15, speed: 0.0044 },
    { angle:  1.35, dist: 235, y: 62, scale: 1.25, speed: 0.0055 },
    { angle:  2.15, dist: 235, y: 68, scale: 1.15, speed: 0.0048 },
    { angle:  2.85, dist: 220, y: 58, scale: 1.30, speed: 0.0052 },
    // High fluffy zenith puffs
    { angle: -1.1, dist: 165, y: 88, scale: 0.95, speed: 0.0068 },
    { angle: -2.0, dist: 170, y: 92, scale: 0.90, speed: 0.0064 },
  ];

  const puffOffsets = [
    [0, 0, 0, 14, 10, 11],
    [-12, -2, 2, 10, 8, 9],
    [12, -1.5, -1, 11, 8.5, 9.5],
    [-6, 6, 1, 9.5, 8.5, 8.5],
    [6, 5, -2, 8.8, 7.5, 8.2],
    [-20, -4, 0, 7.5, 5.5, 7],
    [21, -3.5, 2, 8, 6, 7.2],
  ];

  for (let i = 0; i < cloudDefs.length; i++) {
    const def = cloudDefs[i];
    const cluster = new THREE.Group();
    for (let p = 0; p < puffOffsets.length; p++) {
      const [ox, oy, oz, sx, sy, sz] = puffOffsets[p];
      const m = new THREE.Mesh(puffGeom, cloudMat);
      m.position.set(ox, oy, oz);
      m.scale.set(sx, sy, sz);
      m.rotation.y = (i * 0.7 + p * 1.1);
      cluster.add(m);
    }
    cluster.scale.setScalar(def.scale);
    cluster.position.set(
      Math.cos(def.angle) * def.dist,
      def.y,
      -15 + Math.sin(def.angle) * def.dist
    );
    cluster.lookAt(0, def.y, -15);
    cloudGroup.add(cluster);
    clusters.push({ group: cluster, ...def });
  }

  return {
    group: cloudGroup,
    update(dt) {
      for (let i = 0; i < clusters.length; i++) {
        const cl = clusters[i];
        cl.angle += cl.speed * dt;
        cl.group.position.set(
          Math.cos(cl.angle) * cl.dist,
          cl.y,
          -15 + Math.sin(cl.angle) * cl.dist
        );
        cl.group.lookAt(0, cl.y, -15);
      }
    },
  };
}

/**
 * Build the sunlit Street Zone (cobblestone alley, stucco townhouses, wood trim,
 * BLUE-TILED roofs, cloth awnings, swaying colourful bunting flags, south archway).
 */
function buildStreetZone(worldGroup, physics, anisotropy) {
  const streetGroup = new THREE.Group();
  streetGroup.name = 'street_zone';
  worldGroup.add(streetGroup);

  // 1. Cobblestone Street Pavement (X: -5.2..5.2, Z: -3.5..28.5) — PBR stone catching daytime HDRI sheen
  const cobbleTex = createCobblestoneTexture(anisotropy);
  const cobbleMat = new THREE.MeshStandardMaterial({
    map: cobbleTex,
    color: 0xffffff,
    roughness: 0.80,
    metalness: 0.05,
    envMapIntensity: 0.72,
  });

  const streetFloor = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.8, 32.5), cobbleMat);
  streetFloor.position.set(0, -0.4, 12.6);
  streetFloor.receiveShadow = true;
  streetGroup.add(streetFloor);

  // Raised stone side curbs along both walls
  const curbMat = createCelMaterial(null, { color: 0xc9bca8, preserveTextures: false, rimIntensity: 0.08 });
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 28.0), curbMat);
    curb.position.set(side * 4.55, 0.07, 14.5);
    curb.receiveShadow = true;
    curb.castShadow = true;
    streetGroup.add(curb);
  }

  // 2. Stucco Townhouses with Wood Trim, Shuttered Windows, Awnings & BLUE-TILED ROOFS
  const blueTileTex = createBlueRoofTileTexture(anisotropy);
  const blueRoofMat = createCelMaterial(null, { preserveTextures: false, color: 0xffffff, rimIntensity: 0.16 });
  blueRoofMat.map = blueTileTex;
  blueRoofMat.needsUpdate = true;

  const stuccoMats = [
    createCelMaterial(null, { color: 0xf4e7d2, preserveTextures: false, rimIntensity: 0.08 }),
    createCelMaterial(null, { color: 0xebd4b2, preserveTextures: false, rimIntensity: 0.08 }),
    createCelMaterial(null, { color: 0xe4b892, preserveTextures: false, rimIntensity: 0.08 }),
    createCelMaterial(null, { color: 0xf7f0e4, preserveTextures: false, rimIntensity: 0.08 }),
  ];
  const woodMat = createCelMaterial(null, { color: 0x5c3a24, preserveTextures: false, rimIntensity: 0.10 });
  const darkWoodMat = createCelMaterial(null, { color: 0x3f2718, preserveTextures: false, rimIntensity: 0.10 });
  const shutterMat = createCelMaterial(null, { color: 0x3b6e94, preserveTextures: false, rimIntensity: 0.12 });
  const windowGlassMat = createCelMaterial(null, { color: 0x5c89b0, preserveTextures: false, rimIntensity: 0.25 });
  const redAwningMat = createCelMaterial(null, { color: 0xc9493b, preserveTextures: false, rimIntensity: 0.14 });
  const blueAwningMat = createCelMaterial(null, { color: 0x2e6cb8, preserveTextures: false, rimIntensity: 0.14 });
  const stonePlinthMat = createCelMaterial(null, { color: 0xb0a18f, preserveTextures: false, rimIntensity: 0.08 });

  const buildingBays = [
    { z: 24.0, len: 6.4, h: 8.6, stucco: 0, awning: 'red' },
    { z: 17.5, len: 6.6, h: 9.8, stucco: 1, awning: 'blue' },
    { z: 10.9, len: 6.6, h: 8.2, stucco: 2, awning: 'red' },
    { z:  4.4, len: 6.4, h: 9.2, stucco: 3, awning: 'blue' },
  ];

  for (const side of [-1, 1]) {
    for (let i = 0; i < buildingBays.length; i++) {
      const bay = buildingBays[i];
      const bDepth = 7.4;
      const bH = bay.h + (side === 1 ? (i % 2 === 0 ? 0.5 : -0.4) : 0);
      const bx = side * (4.85 + bDepth * 0.5);
      const faceX = side * 4.85;
      const inward = -side;

      const bGroup = new THREE.Group();
      streetGroup.add(bGroup);

      // Main stucco body
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(bDepth, bH, bay.len - 0.08),
        stuccoMats[(bay.stucco + (side === 1 ? 1 : 0)) % stuccoMats.length]
      );
      body.position.set(bx, bH * 0.5, bay.z);
      body.castShadow = true;
      body.receiveShadow = true;
      bGroup.add(body);

      // Stone base plinth
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 1.35, bay.len - 0.06),
        stonePlinthMat
      );
      plinth.position.set(faceX + inward * 0.08, 0.675, bay.z);
      plinth.receiveShadow = true;
      bGroup.add(plinth);

      // Half-timber wood beams (horizontal floor bands + corner pilasters)
      for (const beamY of [3.4, 6.2, bH - 0.25]) {
        if (beamY > bH - 0.1) continue;
        const hBeam = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, bay.len), woodMat);
        hBeam.position.set(faceX + inward * 0.08, beamY, bay.z);
        hBeam.castShadow = true;
        bGroup.add(hBeam);
      }
      for (const dz of [-bay.len * 0.46, 0, bay.len * 0.46]) {
        const vPost = new THREE.Mesh(new THREE.BoxGeometry(0.24, bH, 0.24), woodMat);
        vPost.position.set(faceX + inward * 0.08, bH * 0.5, bay.z + dz);
        vPost.castShadow = true;
        bGroup.add(vPost);
      }

      // Ground-floor arched timber doorway
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.22, 2.35, 1.35), darkWoodMat);
      door.position.set(faceX + inward * 0.06, 1.18, bay.z - bay.len * 0.2);
      bGroup.add(door);

      // Upper-story shuttered windows (2 per floor)
      for (const winY of [4.8, 7.4]) {
        if (winY > bH - 0.9) continue;
        for (const dz of [-bay.len * 0.24, bay.len * 0.24]) {
          const frame = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.45, 1.15), woodMat);
          frame.position.set(faceX + inward * 0.08, winY, bay.z + dz);
          bGroup.add(frame);

          const pane = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.18, 0.88), windowGlassMat);
          pane.position.set(faceX + inward * 0.09, winY, bay.z + dz);
          bGroup.add(pane);

          // Left & right painted shutters
          for (const sz of [-0.66, 0.66]) {
            const sh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.32, 0.36), shutterMat);
            sh.position.set(faceX + inward * 0.14, winY, bay.z + dz + sz);
            bGroup.add(sh);
          }
        }
      }

      // Slanted cloth awning overhanging alley
      const awningMat = (bay.awning === 'red' ? (side === 1 ? blueAwningMat : redAwningMat) : (side === 1 ? redAwningMat : blueAwningMat));
      const awning = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.10, 3.2), awningMat);
      awning.position.set(faceX + inward * 0.72, 3.15, bay.z + bay.len * 0.12);
      awning.rotation.z = side * 0.26;
      awning.castShadow = true;
      awning.receiveShadow = true;
      bGroup.add(awning);

      // Pitched BLUE-TILED ROOF sloping toward the alley (iconic storyboard feature!)
      const roofW = bDepth + 1.45;
      const roofPitch = 0.42;
      const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(roofW, 0.36, bay.len + 0.35), blueRoofMat);
      roofSlab.position.set(bx + inward * 0.18, bH + 0.85, bay.z);
      roofSlab.rotation.z = side * roofPitch;
      roofSlab.castShadow = true;
      roofSlab.receiveShadow = true;
      const roofOut = createOutlineMesh(roofSlab, 0.012, 0x172b52);
      if (roofOut) roofSlab.add(roofOut);
      bGroup.add(roofSlab);

      // Roof eave timber trim
      const eave = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.30, bay.len + 0.38), darkWoodMat);
      eave.position.set(faceX + inward * 0.55, bH - 0.15, bay.z);
      bGroup.add(eave);
    }

    // Static physics walls along both alley building facades so knocked props bounce cleanly!
    physics.addStaticBox(
      { x: side * 5.0, y: 4.5, z: 14.0 },
      { x: 0.4, y: 4.5, z: 14.5 },
      0,
      { isPerimeter: true }
    );
  }

  // 3. South Entrance Stone Archway closing the alley behind player spawn (Z = 27.6)
  const archMat = createCelMaterial(null, { color: 0xe6d4b8, preserveTextures: false, rimIntensity: 0.10 });
  for (const sx of [-3.9, 3.9]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.5, 7.2, 1.5), archMat);
    pillar.position.set(sx, 3.6, 27.8);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    streetGroup.add(pillar);
  }
  const archBeam = new THREE.Mesh(new THREE.BoxGeometry(10.6, 2.2, 1.7), archMat);
  archBeam.position.set(0, 7.4, 27.8);
  archBeam.castShadow = true;
  streetGroup.add(archBeam);

  const archRoof = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.4, 2.8), blueRoofMat);
  archRoof.position.set(0, 8.8, 27.8);
  archRoof.castShadow = true;
  streetGroup.add(archRoof);

  // Low wrought-iron closed gate across south end so the street clearly starts here
  const gateIron = createCelMaterial(null, { color: 0x2c3645, preserveTextures: false, rimIntensity: 0.18 });
  const gateBar = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.14, 0.14), gateIron);
  gateBar.position.set(0, 2.6, 27.8);
  streetGroup.add(gateBar);
  for (let gx = -3.0; gx <= 3.0; gx += 0.6) {
    const picket = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.7, 6), gateIron);
    picket.position.set(gx, 1.35, 27.8);
    streetGroup.add(picket);
  }
  physics.addStaticBox({ x: 0, y: 2.0, z: 27.6 }, { x: 4.8, y: 2.0, z: 0.4 }, 0, { isPerimeter: true });

  // 4. Swaying Colourful Bunting Flags Strung Overhead Across the Alley!
  const buntingLines = [];
  const flagColors = [0xe84848, 0xf6c93b, 0x2f7eed, 0x2bb3b1, 0xf27d2e, 0x4db85c, 0xfff3d1];
  const flagMats = flagColors.map((hex) =>
    createCelMaterial(null, {
      color: hex,
      preserveTextures: false,
      rimIntensity: 0.12,
      side: THREE.DoubleSide,
    })
  );
  const ropeMat = new THREE.MeshBasicMaterial({ color: 0x3b2c20 });
  const flagGeom = new THREE.PlaneGeometry(0.56, 0.74, 1, 2);
  // Shift pivot to top edge so flags hinge naturally from the rope!
  flagGeom.translate(0, -0.37, 0);

  const buntingZPositions = [23.2, 18.8, 14.5, 10.2, 6.0, 2.0];
  for (let l = 0; l < buntingZPositions.length; l++) {
    const bz = buntingZPositions[l];
    const baseY = 5.4 + (l % 2) * 0.75;
    const span = 9.4;

    // Catenary rope curve
    const curvePts = [];
    for (let s = 0; s <= 12; s++) {
      const t = s / 12;
      const x = -span * 0.5 + t * span;
      const sag = Math.sin(t * Math.PI) * 0.72;
      curvePts.push(new THREE.Vector3(x, baseY - sag, bz));
    }
    const curve = new THREE.CatmullRomCurve3(curvePts);
    const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.025, 5, false), ropeMat);
    streetGroup.add(rope);

    const flags = [];
    const flagCount = 11;
    for (let f = 0; f < flagCount; f++) {
      const t = (f + 0.5) / flagCount;
      const pt = curve.getPoint(t);
      const fm = new THREE.Mesh(flagGeom, flagMats[(l * 3 + f) % flagMats.length]);
      fm.position.copy(pt);
      fm.castShadow = true;
      streetGroup.add(fm);
      flags.push({
        mesh: fm,
        phase: l * 1.3 + f * 0.55,
      });
    }
    buntingLines.push(flags);
  }

  return {
    group: streetGroup,
    updateBunting(time) {
      for (let l = 0; l < buntingLines.length; l++) {
        const flags = buntingLines[l];
        for (let f = 0; f < flags.length; f++) {
          const item = flags[f];
          item.mesh.rotation.x = Math.sin(time * 2.4 + item.phase) * 0.24 + 0.08;
          item.mesh.rotation.z = Math.cos(time * 1.7 + item.phase * 0.8) * 0.06;
        }
      }
    },
  };
}

/**
 * Build the wide sunlit Rooftop Arena (curved overlapping copper/metal panels,
 * low parapet perimeter with open entrance from Street Zone, surrounding copper domes & town roofs).
 */
function buildRooftopArena(worldGroup, physics, layout, anisotropy) {
  const roofGroup = new THREE.Group();
  roofGroup.name = 'rooftop_arena';
  worldGroup.add(roofGroup);

  const cx = layout.rooftopCenter.x;
  const cz = layout.rooftopCenter.z;
  const deckR = layout.rooftopRadius + 1.1; // 18.6m visual deck

  // 1. Main Sunlit Rooftop Deck (overlapping copper/metal panels — PBR catching soft sky reflections)
  const panelTex = createRooftopPanelTexture(anisotropy);
  const deckMat = new THREE.MeshStandardMaterial({
    map: panelTex,
    color: 0xffffff,
    roughness: 0.74,
    metalness: 0.14,
    envMapIntensity: 0.72,
  });

  const deckEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x9b5f3a,
    roughness: 0.42,
    metalness: 0.65,
    envMapIntensity: 0.92,
  });
  const deckMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(deckR, deckR + 1.6, 1.4, 48),
    [deckEdgeMat, deckMat, deckEdgeMat]
  );
  deckMesh.position.set(cx, -0.7, cz);
  deckMesh.receiveShadow = true;
  roofGroup.add(deckMesh);

  // Structural base tower supporting the rooftop deck down into the lower town
  const baseTowerMat = createCelMaterial(null, { color: 0xd6c4ac, preserveTextures: false, rimIntensity: 0.06 });
  const baseTower = new THREE.Mesh(new THREE.CylinderGeometry(deckR + 0.6, deckR + 2.8, 22, 32), baseTowerMat);
  baseTower.position.set(cx, -12.4, cz);
  roofGroup.add(baseTower);

  // Seamless bridge threshold slab connecting Street Zone Z=0..-3.5 onto Rooftop deck
  const thresholdMat = createCelMaterial(null, { color: 0xd0c7b9, preserveTextures: false, rimIntensity: 0.06 });
  const threshold = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.78, 5.2), thresholdMat);
  threshold.position.set(0, -0.405, -2.1);
  threshold.receiveShadow = true;
  roofGroup.add(threshold);

  // 2. Low Parapet Perimeter Wall with Open South Entrance Mouth
  const parapetStoneMat = createCelMaterial(null, { color: 0xd9c5a9, preserveTextures: false, rimIntensity: 0.12 });
  const copperCapMat = createCelMaterial(null, { color: 0xb96839, preserveTextures: false, rimIntensity: 0.22 });
  const parapetR = layout.rooftopRadius + 0.55; // 18.05m
  const segments = 32;

  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const midA = (a0 + a1) * 0.5;
    const sx = cx + Math.sin(midA) * parapetR;
    const sz = cz + Math.cos(midA) * parapetR;

    // Leave the wide Street Zone entrance open at the south mouth!
    if (sz > cz + 14.2 && Math.abs(sx) < 4.75) {
      continue;
    }

    const segLen = 2 * parapetR * Math.sin(Math.PI / segments) + 0.18;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(segLen, 1.02, 0.62), parapetStoneMat);
    wall.position.set(sx, 0.51, sz);
    wall.rotation.y = midA;
    wall.castShadow = true;
    wall.receiveShadow = true;
    roofGroup.add(wall);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(segLen + 0.06, 0.18, 0.76), copperCapMat);
    cap.position.set(sx, 1.08, sz);
    cap.rotation.y = midA;
    cap.castShadow = true;
    cap.receiveShadow = true;
    roofGroup.add(cap);

    // Every 4th segment gets a thicker copper-topped corner bollard post
    if (i % 4 === 0) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.42, 0.92), parapetStoneMat);
      post.position.set(cx + Math.sin(a0) * parapetR, 0.71, cz + Math.cos(a0) * parapetR);
      post.rotation.y = a0;
      post.castShadow = true;
      post.receiveShadow = true;
      roofGroup.add(post);

      const postCap = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.42, 4), copperCapMat);
      postCap.position.set(cx + Math.sin(a0) * parapetR, 1.62, cz + Math.cos(a0) * parapetR);
      postCap.rotation.y = a0 + Math.PI / 4;
      postCap.castShadow = true;
      roofGroup.add(postCap);
    }

    // Physics perimeter wall segment so knocked barrels/crates bounce off the parapet!
    physics.addStaticBox(
      { x: sx, y: 1.0, z: sz },
      { x: segLen * 0.5, y: 1.0, z: 0.35 },
      midA,
      { isPerimeter: true }
    );
  }

  // Pair of grand copper-topped gateway pillars + side connector walls framing the Street -> Rooftop opening!
  for (const side of [-1, 1]) {
    const gx = side * 4.85;
    const gz = -2.2;
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.3, 1.1), parapetStoneMat);
    pillar.position.set(gx, 1.15, gz);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    roofGroup.add(pillar);

    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.84, 0.55, 4), copperCapMat);
    cap.position.set(gx, 2.55, gz);
    cap.rotation.y = Math.PI / 4;
    cap.castShadow = true;
    roofGroup.add(cap);

    // Seamless low parapet connector bridging townhouse facade (z=1.2) to gateway pillar (z=-2.2)
    const connWall = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.15, 3.6), parapetStoneMat);
    connWall.position.set(gx, 0.575, -0.5);
    connWall.castShadow = true;
    connWall.receiveShadow = true;
    roofGroup.add(connWall);

    const connCap = new THREE.Mesh(new THREE.BoxGeometry(0.80, 0.18, 3.7), copperCapMat);
    connCap.position.set(gx, 1.22, -0.5);
    connCap.castShadow = true;
    roofGroup.add(connCap);
  }

  // 3. Surrounding Curved Copper-Brown Dome Roofs & Blue-Tiled Lower-Town Roofs (iconic horizon framing!)
  const copperTex = createCopperDomeTexture(anisotropy);
  const copperDomeMat = new THREE.MeshStandardMaterial({
    map: copperTex,
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.58,
    envMapIntensity: 0.95,
  });

  const blueRoofTex = createBlueRoofTileTexture(anisotropy);
  const townBlueMat = createCelMaterial(null, { preserveTextures: false, color: 0xffffff, rimIntensity: 0.16 });
  townBlueMat.map = blueRoofTex;
  townBlueMat.needsUpdate = true;

  const townWallMat = createCelMaterial(null, { color: 0xebd7bc, preserveTextures: false, rimIntensity: 0.08 });
  const terracottaRoofMat = createCelMaterial(null, { color: 0xc96241, preserveTextures: false, rimIntensity: 0.15 });

  // Flanking curved copper dome roofs visible right over the parapet in Rows 1-4 of storyboard
  const copperDomes = [
    { x: -27, y: -2.0, z: -26, r: 9.5, len: 16, rotY: 0.25 },
    { x:  27, y: -2.0, z: -26, r: 9.5, len: 16, rotY: -0.25 },
    { x: -24, y: -3.2, z: -43, r: 8.5, len: 14, rotY: 0.72 },
    { x:  24, y: -3.2, z: -43, r: 8.5, len: 14, rotY: -0.72 },
    { x: -30, y: -2.6, z: -9,  r: 8.0, len: 14, rotY: 0.08 },
    { x:  30, y: -2.6, z: -9,  r: 8.0, len: 14, rotY: -0.08 },
  ];

  for (const cd of copperDomes) {
    const domeGroup = new THREE.Group();
    domeGroup.position.set(cd.x, cd.y, cd.z);
    domeGroup.rotation.y = cd.rotY;

    const wallBox = new THREE.Mesh(new THREE.BoxGeometry(cd.r * 1.5, 16, cd.len * 0.92), townWallMat);
    wallBox.position.y = -8;
    domeGroup.add(wallBox);

    // Barrel-vaulted curved copper roof
    const vault = new THREE.Mesh(
      new THREE.CylinderGeometry(cd.r * 0.82, cd.r * 0.82, cd.len, 16, 1, false, 0, Math.PI),
      copperDomeMat
    );
    vault.rotation.x = Math.PI / 2;
    vault.rotation.z = Math.PI / 2;
    vault.position.y = 0.0;
    domeGroup.add(vault);

    roofGroup.add(domeGroup);
  }

  // Surrounding distant sunlit fantasy town skyline ring (blue-tiled & terracotta roofs)
  const skylineRingCount = 20;
  for (let i = 0; i < skylineRingCount; i++) {
    const angle = (i / skylineRingCount) * Math.PI * 2;
    // Keep clear center-north sightline for the huge background castle!
    const bx = Math.sin(angle) * (58 + (i % 3) * 14);
    const bz = -20 + Math.cos(angle) * (58 + (i % 3) * 14);
    if (bz < -48 && Math.abs(bx) < 22) continue;

    const w = 10 + (i % 4) * 3.5;
    const d = 10 + ((i + 2) % 3) * 3.5;
    const h = 14 + (i % 5) * 4.5;
    const baseY = -20;

    const bldg = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), townWallMat);
    bldg.position.set(bx, baseY + h * 0.5, bz);
    bldg.rotation.y = angle;
    roofGroup.add(bldg);

    const isBlue = i % 3 !== 2;
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(Math.max(w, d) * 0.78, 5.5 + (i % 3) * 1.5, 4),
      isBlue ? townBlueMat : terracottaRoofMat
    );
    roof.position.set(bx, baseY + h + 2.6, bz);
    roof.rotation.y = angle + Math.PI / 4;
    roofGroup.add(roof);
  }

  return roofGroup;
}

/**
 * Integrate public/assets/map.glb cleanly as re-themed sunlit lower-city architectural backdrop
 * (hides all magenta collider_* meshes and dark clutter, converts remaining geometry to warm
 * daytime cel-shaded town colours).
 */
async function integrateMapBackdrop(scene, tracker = null) {
  try {
    const gltf = await loadGlb('./assets/map.glb', tracker, 'map_glb', 'Loading city backdrop...');
    const mapRoot = gltf.scene;
    mapRoot.name = 'map_glb_backdrop';

    const paletteByMat = {
      rooftop_cream: 0xe6d6be,
      bridge_sandstone: 0xd9bf9a,
      piltover_brass: 0xc47e45,
      stair_rail_brass: 0xb6723b,
      bar_wood: 0x8f6241,
      bridge_deck: 0xa79a8c,
      alley_walls: 0xdccab4,
      alley_ground: 0xb2b6c2,
    };

    const hiddenPrefixes = ['collider', 'bar', 'foundry', 'river', 'elevator', 'alley_static', 'bridge_static'];
    const matCache = new Map();

    mapRoot.traverse((obj) => {
      const name = (obj.name || '').toLowerCase();
      if (
        (obj.userData && obj.userData.collider === true) ||
        hiddenPrefixes.some((p) => name.startsWith(p))
      ) {
        obj.visible = false;
        return;
      }

      if (obj.isMesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        const oldMat = obj.material;
        const matName = (oldMat && oldMat.name ? oldMat.name : '').toLowerCase();
        if (matName.includes('collider') || matName.includes('puddle') || matName.includes('chem') || matName.includes('furnace')) {
          obj.visible = false;
          return;
        }

        const isSkyline = name.includes('skyline');
        const targetHex = isSkyline
          ? 0x8eb8df // hazy sunlit blue-grey distant city silhouette
          : (paletteByMat[matName] || 0xc7bba9);

        let celMat = matCache.get(targetHex);
        if (!celMat) {
          celMat = createCelMaterial(null, {
            color: targetHex,
            preserveTextures: false,
            rimIntensity: isSkyline ? 0.04 : 0.08,
          });
          matCache.set(targetHex, celMat);
        }
        obj.material = celMat;
      }
    });

    // Nest map.glb gracefully below the elevated Street-to-Rooftop terrace as lower-city depth
    mapRoot.position.set(-28, -24, -46);
    mapRoot.scale.setScalar(1.1);
    scene.add(mapRoot);
    return mapRoot;
  } catch (err) {
    console.warn('[world] Could not load map.glb backdrop:', err);
    return null;
  }
}

/**
 * Load distant giant fantasy castle (public/assets/props/prop_castle.glb), scale to ~220m tall,
 * position far behind the north edge of the Rooftop Arena with atmospheric sky-haze blending
 * (no shadows, no physics).
 */
async function loadDistantCastle(scene, tracker = null) {
  try {
    const gltf = await loadGlb('./assets/props/prop_castle.glb', tracker, 'prop_castle', 'Loading distant castle...');
    const castle = gltf.scene;
    castle.name = 'distant_fantasy_castle';

    castle.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(castle);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);

    const targetHeight = 220;
    const scale = targetHeight / Math.max(0.01, rawSize.y);
    castle.scale.setScalar(scale);
    castle.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(castle);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);

    castle.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = false;
      obj.receiveShadow = false;

      const srcMats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = srcMats.map((srcMat) => {
        if (!srcMat) return srcMat;
        const map = srcMat.map || null;
        if (map) map.colorSpace = THREE.SRGBColorSpace;
        const mat = new THREE.MeshStandardMaterial({
          name: srcMat.name || 'castle_mat',
          color: 0xfffaf2,
          map,
          normalMap: srcMat.normalMap || null,
          normalScale: new THREE.Vector2(0.80, 0.80),
          roughnessMap: srcMat.roughnessMap || null,
          aoMap: srcMat.aoMap || null,
          aoMapIntensity: 0.92,
          roughness: srcMat.roughnessMap ? 0.95 : 0.88,
          metalness: 0.03,
          envMapIntensity: 0.36,
          fog: false, // Custom light 8-16% atmospheric haze below so towers/windows/blue roofs stay crisp
        });

        mat.onBeforeCompile = (shader) => {
          shader.vertexShader = shader.vertexShader
            .replace(
              '#include <common>',
              '#include <common>\nvarying vec3 vCastleWorldPos;'
            )
            .replace(
              '#include <worldpos_vertex>',
              '#include <worldpos_vertex>\nvCastleWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
            );

          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              '#include <common>\nvarying vec3 vCastleWorldPos;'
            )
            .replace(
              '#include <dithering_fragment>',
              `
              // Linear-space saturation & crisp midtone contrast so cream stone, blue roofs & dark arches pop
              vec3 _cCol = max(gl_FragColor.rgb, vec3(0.0));
              float _cLum = dot(_cCol, vec3(0.2126, 0.7152, 0.0722));
              _cCol = mix(vec3(_cLum), _cCol, 1.38);
              _cCol = pow(max(_cCol, vec3(0.0)), vec3(1.10));
              // Light 8-16% daytime horizon haze so stone/roofs stay vivid and never read like pale blue ice
              float _elevT = clamp((vCastleWorldPos.y + 40.0) / 170.0, 0.0, 1.0);
              float _hazeAmt = mix(0.16, 0.08, _elevT);
              vec3 _skyHazeLin = vec3(0.38, 0.56, 0.78);
              gl_FragColor.rgb = mix(_cCol, _skyHazeLin, _hazeAmt);
              #include <dithering_fragment>
              `
            );
        };
        mat.customProgramCacheKey = () => 'distant-castle-crisp-haze-v3';
        return mat;
      });

      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    });

    const holder = new THREE.Group();
    holder.name = 'distant_castle_holder';
    castle.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
    holder.add(castle);

    // Placed dead-center north beyond the Rooftop Arena, visible from both Street & Rooftop beneath the clouds
    holder.position.set(0, -58, -245);
    holder.rotation.y = 0.12;
    scene.add(holder);
    return holder;
  } catch (err) {
    console.warn('[world] prop_castle.glb fallback silhouette:', err);
    // Clean distant fantasy spire silhouette fallback
    const holder = new THREE.Group();
    const hazeMat = createCelMaterial(null, { color: 0x9ec6eb, preserveTextures: false, rimIntensity: 0.15 });
    const specs = [
      [0, 110, 0, 26, 220],
      [-45, 78, 12, 18, 156],
      [48, 82, 8, 20, 164],
      [-24, 92, -10, 16, 184],
      [26, 96, -8, 17, 192],
    ];
    for (const [x, y, z, r, h] of specs) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), hazeMat);
      m.position.set(x, y, z);
      holder.add(m);
    }
    holder.position.set(0, -68, -245);
    scene.add(holder);
    return holder;
  }
}

/**
 * Build daytime atmospheric polish:
 *  - Soft sun glare sprite + subtle diagonal warm light shafts toward the sun direction
 *  - Light floating sunlit dust & warm ember motes drifting gently across the street and rooftop
 */
function createDaytimeAtmosphere(scene, sunDir) {
  const atmoGroup = new THREE.Group();
  atmoGroup.name = 'daytime_atmosphere';
  atmoGroup.userData.skipAO = true;
  scene.add(atmoGroup);

  // 1. Soft radial sun glare sprite positioned high in the sky along sunDir
  const glareCanvas = document.createElement('canvas');
  glareCanvas.width = 256;
  glareCanvas.height = 256;
  const gctx = glareCanvas.getContext('2d');
  const rad = gctx.createRadialGradient(128, 128, 4, 128, 128, 126);
  rad.addColorStop(0.0, 'rgba(255, 252, 232, 0.95)');
  rad.addColorStop(0.18, 'rgba(255, 235, 175, 0.55)');
  rad.addColorStop(0.45, 'rgba(255, 214, 130, 0.16)');
  rad.addColorStop(1.0, 'rgba(255, 200, 110, 0.0)');
  gctx.fillStyle = rad;
  gctx.fillRect(0, 0, 256, 256);

  const glareTex = new THREE.CanvasTexture(glareCanvas);
  glareTex.colorSpace = THREE.SRGBColorSpace;
  const glareMat = new THREE.SpriteMaterial({
    map: glareTex,
    color: new THREE.Color(1.45, 1.32, 1.05),
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  const sunGlare = new THREE.Sprite(glareMat);
  sunGlare.position.copy(sunDir).multiplyScalar(290);
  sunGlare.scale.set(95, 95, 1);
  sunGlare.userData.skipAO = true;
  atmoGroup.add(sunGlare);

  // 2. Subtle diagonal sunlit light shafts drifting softly across the cobblestone alley & rooftop edge
  const shaftCanvas = document.createElement('canvas');
  shaftCanvas.width = 128;
  shaftCanvas.height = 256;
  const sctx = shaftCanvas.getContext('2d');
  const sgrad = sctx.createLinearGradient(0, 0, 0, 256);
  sgrad.addColorStop(0.0, 'rgba(255, 244, 204, 0.0)');
  sgrad.addColorStop(0.28, 'rgba(255, 240, 196, 0.16)');
  sgrad.addColorStop(0.68, 'rgba(255, 232, 178, 0.09)');
  sgrad.addColorStop(1.0, 'rgba(255, 224, 160, 0.0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 128, 256);

  const hMask = sctx.createLinearGradient(0, 0, 128, 0);
  hMask.addColorStop(0, 'rgba(0,0,0,0)');
  hMask.addColorStop(0.5, 'rgba(255,255,255,1)');
  hMask.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.globalCompositeOperation = 'destination-in';
  sctx.fillStyle = hMask;
  sctx.fillRect(0, 0, 128, 256);

  const shaftTex = new THREE.CanvasTexture(shaftCanvas);
  shaftTex.colorSpace = THREE.SRGBColorSpace;
  const shaftMat = new THREE.MeshBasicMaterial({
    map: shaftTex,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const shaftGeom = new THREE.PlaneGeometry(5.5, 16.5);
  const shaftPositions = [
    { x: -1.4, y: 6.2, z: 17.5, ry: 0.35 },
    { x:  1.2, y: 6.5, z:  8.5, ry: 0.42 },
    { x: -5.5, y: 7.4, z: -14.0, ry: 0.28 },
    { x:  6.2, y: 7.8, z: -22.5, ry: 0.32 },
  ];
  const shafts = [];
  for (let i = 0; i < shaftPositions.length; i++) {
    const sp = shaftPositions[i];
    const m = new THREE.Mesh(shaftGeom, shaftMat);
    m.position.set(sp.x, sp.y, sp.z);
    m.rotation.set(0.18, sp.ry, -0.42);
    m.userData.skipAO = true;
    atmoGroup.add(m);
    shafts.push({ mesh: m, baseX: sp.x, phase: i * 1.4 });
  }

  // 3. Light floating sunlit dust & warm ember motes across the Street Zone & Rooftop Arena
  const count = 200;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  const cDust = new THREE.Color(0xfff6dc);
  const cEmber = new THREE.Color(0xffb454);

  for (let i = 0; i < count; i++) {
    const inStreet = i < 75;
    if (inStreet) {
      positions[i * 3] = (Math.random() - 0.5) * 8.2;
      positions[i * 3 + 1] = 0.5 + Math.random() * 5.8;
      positions[i * 3 + 2] = -2 + Math.random() * 27;
    } else {
      const ang = Math.random() * Math.PI * 2;
      const radDist = Math.sqrt(Math.random()) * 17.2;
      positions[i * 3] = Math.cos(ang) * radDist;
      positions[i * 3 + 1] = 0.45 + Math.random() * 7.0;
      positions[i * 3 + 2] = -20 + Math.sin(ang) * radDist;
    }
    const isEmber = i % 5 === 0;
    const c = isEmber ? cEmber : cDust;
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    seeds[i * 3] = Math.random() * Math.PI * 2;
    seeds[i * 3 + 1] = 0.22 + Math.random() * 0.42;
    seeds[i * 3 + 2] = 0.14 + Math.random() * 0.28;
  }

  const moteGeom = new THREE.BufferGeometry();
  moteGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  moteGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const moteCanvas = document.createElement('canvas');
  moteCanvas.width = 64;
  moteCanvas.height = 64;
  const mctx = moteCanvas.getContext('2d');
  const mgrad = mctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  mgrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  mgrad.addColorStop(0.45, 'rgba(255, 240, 200, 0.65)');
  mgrad.addColorStop(1.0, 'rgba(255, 220, 150, 0.0)');
  mctx.fillStyle = mgrad;
  mctx.fillRect(0, 0, 64, 64);
  const moteTex = new THREE.CanvasTexture(moteCanvas);

  const moteMat = new THREE.PointsMaterial({
    size: 0.16,
    map: moteTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const motes = new THREE.Points(moteGeom, moteMat);
  motes.userData.skipAO = true;
  atmoGroup.add(motes);

  return {
    group: atmoGroup,
    update(dt, time) {
      const posAttr = moteGeom.getAttribute('position');
      const arr = posAttr.array;
      for (let i = 0; i < count; i++) {
        const ph = seeds[i * 3];
        const rise = seeds[i * 3 + 1];
        const drift = seeds[i * 3 + 2];
        arr[i * 3] += Math.sin(time * 0.65 + ph) * drift * dt;
        arr[i * 3 + 1] += rise * dt;
        arr[i * 3 + 2] += Math.cos(time * 0.55 + ph) * drift * dt;
        if (arr[i * 3 + 1] > 7.6) {
          arr[i * 3 + 1] = 0.45;
        }
      }
      posAttr.needsUpdate = true;

      for (let i = 0; i < shafts.length; i++) {
        const sh = shafts[i];
        sh.mesh.position.x = sh.baseX + Math.sin(time * 0.35 + sh.phase) * 0.35;
      }
    },
  };
}

/**
 * Create the complete bright-daytime anime 2-zone world (Street Zone + Rooftop Arena),
 * sky dome, drifting cumulus clouds, crisp sunlight shadows, HDRI IBL, atmospheric fog,
 * distant castle, cannon-es physics, and interactive knockable/breakable props.
 */
export async function createWorld(scene, renderer, tracker = null) {
  const anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;

  // 1. Bright Daytime Sky, Atmospheric Fog & Sunlight Rig
  scene.background = new THREE.Color(0x6ec0ff);
  scene.fog = new THREE.Fog(0xc4e2ff, 125, 420);

  const skyDome = createDaytimeSkyDome();
  scene.add(skyDome);

  const clouds = createStylizedClouds(scene);

  const sunOffset = new THREE.Vector3(34, 62, 26);
  const sunDir = sunOffset.clone().normalize();
  const atmosphere = createDaytimeAtmosphere(scene, sunDir);

  // Warm daytime sun DirectionalLight with tight player-fitted PCFSoftShadowMap (radius 3.5)
  const sunLight = new THREE.DirectionalLight(0xfff4de, 1.60);
  sunLight.position.copy(sunOffset);
  sunLight.target.position.set(0, 0, 12);
  sunLight.castShadow = true;
  const maxTex = renderer ? renderer.capabilities.maxTextureSize : 4096;
  let currentShadowSize = Math.min(4096, maxTex);
  const shadowHalfExtent = 22;
  sunLight.shadow.mapSize.set(currentShadowSize, currentShadowSize);
  sunLight.shadow.radius = 3.5;
  sunLight.shadow.camera.near = 12;
  sunLight.shadow.camera.far = 155;
  sunLight.shadow.camera.left = -shadowHalfExtent;
  sunLight.shadow.camera.right = shadowHalfExtent;
  sunLight.shadow.camera.top = shadowHalfExtent;
  sunLight.shadow.camera.bottom = -shadowHalfExtent;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.024;
  scene.add(sunLight);
  scene.add(sunLight.target);

  function updateShadowFocus(focusPos) {
    if (!focusPos) return;
    // Snap to shadow texel grid so soft shadows stay rock-solid with zero shimmer while running
    const texelWorld = (shadowHalfExtent * 2) / Math.max(512, currentShadowSize);
    const sx = Math.round((focusPos.x || 0) / texelWorld) * texelWorld;
    const sz = Math.round((focusPos.z || 0) / texelWorld) * texelWorld;
    sunLight.target.position.set(sx, 0, sz);
    sunLight.position.set(sx + sunOffset.x, sunOffset.y, sz + sunOffset.z);
    sunLight.target.updateMatrixWorld();
  }

  function stepDownShadowMap() {
    if (currentShadowSize <= 1024) return currentShadowSize;
    currentShadowSize = Math.max(1024, currentShadowSize >> 1);
    sunLight.shadow.mapSize.set(currentShadowSize, currentShadowSize);
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
    sunLight.shadow.needsUpdate = true;
    return currentShadowSize;
  }

  // Cool sky fill + warm sunlit ground bounce (balanced cleanly with daytime HDRI IBL)
  const hemiLight = new THREE.HemisphereLight(0xaad6ff, 0xe0cbb0, 0.50);
  scene.add(hemiLight);

  // Subtle soft rim fill from behind the castle for crisp character pop
  const fillLight = new THREE.DirectionalLight(0xcce7ff, 0.18);
  fillLight.position.set(-34, 26, -48);
  scene.add(fillLight);

  // 2. Canonical Shared Level Layout (2 seamless zones on Y = 0)
  const layout = {
    streetStart: new THREE.Vector3(0, 0, 22.5),
    streetDirection: new THREE.Vector3(0, 0, -1),
    rooftopCenter: new THREE.Vector3(0, 0, -20.0),
    rooftopRadius: 17.5,
    rooftopTriggerPos: new THREE.Vector3(0, 0, -4.5),
    thugSpawns: [
      new THREE.Vector3(-5.2, 0, -18.5),
      new THREE.Vector3(0.0, 0, -23.0),
      new THREE.Vector3(5.2, 0, -18.5),
    ],
    vexSpawn: new THREE.Vector3(0, 0, -26.5),
    bounds: [
      { name: 'street', type: 'rect', minX: -4.3, maxX: 4.3, minZ: -4.0, maxZ: 26.8 },
      {
        name: 'rooftop',
        type: 'circle',
        cx: 0,
        cz: -20.0,
        radius: 17.5,
        minX: -17.5,
        maxX: 17.5,
        minZ: -37.5,
        maxZ: -2.5,
      },
    ],
  };

  // 3. Physics & World Architecture
  const physics = createPhysicsWorld();
  const worldGroup = new THREE.Group();
  worldGroup.name = 'world_architecture';
  scene.add(worldGroup);

  const street = buildStreetZone(worldGroup, physics, anisotropy);
  buildRooftopArena(worldGroup, physics, layout, anisotropy);

  // 4. Load Daytime HDRI, Props, Distant Castle, and Re-themed map.glb Backdrop in Parallel
  const [props] = await Promise.all([
    loadAndPlaceProps(scene, physics, layout, tracker),
    loadDistantCastle(scene, tracker),
    integrateMapBackdrop(scene, tracker),
    loadDaytimeHDRI(scene, renderer, tracker),
  ]);

  // 5. Shatter Roof Cracks & Debris System (for Dive Slam & VEX Slams!)
  const crackTex = createMoltenCrackTexture();
  const crackGeom = new THREE.PlaneGeometry(5.8, 5.8);
  crackGeom.rotateX(-Math.PI / 2);
  const roofChunkGeom = new THREE.BoxGeometry(0.46, 0.14, 0.36);
  const roofChunkMat = createCelMaterial(null, { color: 0x9b6442, preserveTextures: false, rimIntensity: 0.16 });
  const activeCracks = [];
  const roofDebris = [];

  function shatterRoofAt(pos) {
    if (!pos) return;
    const px = pos.x ?? 0;
    const pz = pos.z ?? 0;

    // Glowing molten-orange jagged crack decal on rooftop surface
    const crackMat = new THREE.MeshBasicMaterial({
      map: crackTex,
      color: new THREE.Color(1.42, 0.92, 0.42), // Balanced HDR glow without blowing out to white
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const crackMesh = new THREE.Mesh(crackGeom, crackMat);
    crackMesh.position.set(px, 0.025 + activeCracks.length * 0.002, pz);
    crackMesh.rotation.y = Math.random() * Math.PI * 2;
    scene.add(crackMesh);
    activeCracks.push({ mesh: crackMesh, mat: crackMat, age: 0, maxAge: 6.5 });

    // Keep max 6 active decals
    if (activeCracks.length > 6) {
      const old = activeCracks.shift();
      scene.remove(old.mesh);
      old.mat.dispose();
    }

    // Spawn 8 flying copper/stone roof panel debris chunks with cannon-es physics
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 0.4 + Math.random() * 1.1;
      const chunk = new THREE.Mesh(roofChunkGeom, roofChunkMat);
      chunk.castShadow = true;
      chunk.receiveShadow = true;
      const sx = 0.65 + Math.random() * 0.8;
      const sz = 0.65 + Math.random() * 0.8;
      chunk.scale.set(sx, 0.8 + Math.random() * 0.6, sz);
      scene.add(chunk);

      const body = physics.addDynamicBox({
        mesh: chunk,
        pos: { x: px + Math.cos(ang) * dist, y: 0.28, z: pz + Math.sin(ang) * dist },
        halfExtents: { x: 0.23 * sx, y: 0.08, z: 0.18 * sz },
        mass: 3.5,
        rotY: ang,
        linearDamping: 0.12,
        angularDamping: 0.16,
        startSleeping: false,
        isDebris: true,
        userData: { kind: 'roof_debris' },
      });

      const spd = 5.5 + Math.random() * 5.5;
      body.velocity.set(Math.cos(ang) * spd, 6.2 + Math.random() * 5.0, Math.sin(ang) * spd);
      body.angularVelocity.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 16
      );
      roofDebris.push({ mesh: chunk, body, age: 0, maxAge: 5.5 });
    }

    // Blast nearby knockable props & shatter crates!
    props.triggerShockwave({ x: px, y: 0.3, z: pz }, 240, 8.0);
  }

  function triggerShockwave(origin, force = 180, radius = 6.5) {
    props.triggerShockwave(origin, force, radius);
  }

  function getGroundHeight(/* x, z */) {
    return 0.0;
  }

  /**
   * Constrain a fighter or camera XZ position cleanly inside the seamless union of
   * Street Zone + Rooftop Arena AND push smoothly around static prop obstacles (market stall counters, lamp posts).
   */
  function constrainPosition(pos, radius = 0.45) {
    if (!pos) return pos;
    const r = Math.max(0.1, radius);

    const sMinX = -4.3 + r;
    const sMaxX =  4.3 - r;
    const sMinZ = -4.5;
    const sMaxZ = 26.8 - r;

    const rCx = layout.rooftopCenter.x;
    const rCz = layout.rooftopCenter.z;
    const rMax = Math.max(1.0, layout.rooftopRadius - r);

    const inStreet =
      pos.x >= sMinX && pos.x <= sMaxX && pos.z >= sMinZ && pos.z <= sMaxZ;

    const rdx = pos.x - rCx;
    const rdz = pos.z - rCz;
    const rDistSq = rdx * rdx + rdz * rdz;
    const inRooftop = rDistSq <= rMax * rMax;

    if (!inStreet && !inRooftop) {
      // Closest point in Street rect
      const sx = Math.max(sMinX, Math.min(sMaxX, pos.x));
      const sz = Math.max(sMinZ, Math.min(sMaxZ, pos.z));
      const dStreetSq = (pos.x - sx) * (pos.x - sx) + (pos.z - sz) * (pos.z - sz);

      // Closest point in Rooftop circle
      const rDist = Math.sqrt(rDistSq) || 1;
      const cxPt = rCx + (rdx / rDist) * rMax;
      const czPt = rCz + (rdz / rDist) * rMax;
      const dRoofSq = (pos.x - cxPt) * (pos.x - cxPt) + (pos.z - czPt) * (pos.z - czPt);

      if (dStreetSq <= dRoofSq) {
        pos.x = sx;
        pos.z = sz;
      } else {
        pos.x = cxPt;
        pos.z = czPt;
      }
    }

    // Push smoothly out of static prop counter/lamp colliders (market stalls, lamp posts)
    const obstacles = physics.getStaticObstacles();
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      if (ob.meta && ob.meta.isPerimeter) continue;

      const dx = pos.x - ob.x;
      const dz = pos.z - ob.z;
      const cosA = Math.cos(-ob.rotY);
      const sinA = Math.sin(-ob.rotY);
      const lx = dx * cosA - dz * sinA;
      const lz = dx * sinA + dz * cosA;

      const clx = Math.max(-ob.hx, Math.min(ob.hx, lx));
      const clz = Math.max(-ob.hz, Math.min(ob.hz, lz));
      const ox = lx - clx;
      const oz = lz - clz;
      const dSq = ox * ox + oz * oz;

      if (dSq < r * r) {
        let pushLx = 0;
        let pushLz = 0;
        if (dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const pen = r - d;
          pushLx = (ox / d) * pen;
          pushLz = (oz / d) * pen;
        } else {
          // Center inside box: push out along shallowest axis
          const penX = ob.hx - Math.abs(lx) + r;
          const penZ = ob.hz - Math.abs(lz) + r;
          if (penX < penZ) {
            pushLx = (lx >= 0 ? 1 : -1) * penX;
          } else {
            pushLz = (lz >= 0 ? 1 : -1) * penZ;
          }
        }
        const cosW = Math.cos(ob.rotY);
        const sinW = Math.sin(ob.rotY);
        pos.x += pushLx * cosW - pushLz * sinW;
        pos.z += pushLx * sinW + pushLz * cosW;
      }
    }

    return pos;
  }

  function getMinimapData() {
    return {
      bounds: layout.bounds,
      streetStart: layout.streetStart,
      rooftopCenter: layout.rooftopCenter,
      rooftopRadius: layout.rooftopRadius,
      north: new THREE.Vector2(0, -1),
      worldExtent: { minX: -22, maxX: 22, minZ: -40, maxZ: 30 },
    };
  }

  function update(dt, time) {
    const clampedDt = Math.min(Math.max(dt || 0, 0), 0.05);
    clouds.update(clampedDt);
    atmosphere.update(clampedDt, time || 0);
    street.updateBunting(time || 0);
    physics.step(clampedDt);
    props.update(clampedDt, time || 0);

    // Update molten crack decals
    for (let i = activeCracks.length - 1; i >= 0; i--) {
      const c = activeCracks[i];
      c.age += clampedDt;
      if (c.age > c.maxAge - 1.5) {
        c.mat.opacity = Math.max(0, (c.maxAge - c.age) / 1.5);
      }
      if (c.age >= c.maxAge) {
        scene.remove(c.mesh);
        c.mat.dispose();
        activeCracks.splice(i, 1);
      }
    }

    // Update flying roof debris chunks
    for (let i = roofDebris.length - 1; i >= 0; i--) {
      const rd = roofDebris[i];
      rd.age += clampedDt;
      if (rd.age > rd.maxAge - 1.0) {
        const s = Math.max(0.01, (rd.maxAge - rd.age) / 1.0);
        rd.mesh.scale.setScalar(s);
      }
      if (rd.age >= rd.maxAge) {
        physics.removeBody(rd.body);
        if (rd.mesh.parent) rd.mesh.parent.remove(rd.mesh);
        roofDebris.splice(i, 1);
      }
    }
  }

  function resetWorld() {
    for (let i = activeCracks.length - 1; i >= 0; i--) {
      scene.remove(activeCracks[i].mesh);
      activeCracks[i].mat.dispose();
    }
    activeCracks.length = 0;

    for (let i = roofDebris.length - 1; i >= 0; i--) {
      physics.removeBody(roofDebris[i].body);
      if (roofDebris[i].mesh.parent) roofDebris[i].mesh.parent.remove(roofDebris[i].mesh);
    }
    roofDebris.length = 0;

    props.resetProps();
  }

  return {
    layout,
    physics,
    props,
    sunLight,
    updateShadowFocus,
    stepDownShadowMap,
    getShadowMapSize: () => currentShadowSize,
    update,
    getGroundHeight,
    constrainPosition,
    getMinimapData,
    triggerShockwave,
    shatterRoofAt,
    resetWorld,
  };
}
