import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import { getToonGradientMap } from './toon.js';

const LIGHT_CANDIDATES = [
  { pos: new THREE.Vector3(-8, 5, 0),    color: 0xffb347, intensity: 42, distance: 22 },
  { pos: new THREE.Vector3(8, 5, 0),     color: 0xffb347, intensity: 42, distance: 22 },
  { pos: new THREE.Vector3(-37, 2.5, 0), color: 0xff6a1a, intensity: 65, distance: 30 },
  { pos: new THREE.Vector3(0, -2, -16),  color: 0xff9a3c, intensity: 48, distance: 24 },
  { pos: new THREE.Vector3(33, 4.2, 1.5),color: 0xffc88a, intensity: 52, distance: 28 },
  { pos: new THREE.Vector3(69, 17, 0),   color: 0xffb347, intensity: 48, distance: 28 },
];

function createSoftRadialTexture(innerHex, outerHex, size = 128) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, innerHex);
  g.addColorStop(0.5, outerHex);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createShaftTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(255,255,255,0.42)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 128);
  // Soften left/right edges
  ctx.globalCompositeOperation = 'destination-in';
  const hg = ctx.createLinearGradient(0, 0, 64, 0);
  hg.addColorStop(0, 'rgba(0,0,0,0)');
  hg.addColorStop(0.35, 'rgba(0,0,0,1)');
  hg.addColorStop(0.65, 'rgba(0,0,0,1)');
  hg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export async function loadWorld(scene, onProgress) {
  const loader = new GLTFLoader();
  const gltf = await new Promise((resolve, reject) => {
    loader.load(
      './assets/map.glb',
      resolve,
      (e) => {
        if (onProgress && e.total) onProgress(e.loaded / e.total);
      },
      reject
    );
  });

  const root = gltf.scene;
  root.updateMatrixWorld(true);

  const gradMap = getToonGradientMap();
  const matCache = new Map();
  const colliderGeoms = [];
  let colliderNodeCount = 0;
  let visibleMeshCount = 0;

  let elevatorCar = null;
  let foundryHook = null;
  const barFans = [];

  root.traverse((obj) => {
    if (obj.name === 'elevator_car') elevatorCar = obj;
    if (obj.name === 'foundry_hook') foundryHook = obj;
    if (obj.name && obj.name.startsWith('bar_fan_')) barFans.push(obj);

    const isCol =
      (obj.userData && obj.userData.collider === true) ||
      (obj.name && obj.name.startsWith('collider'));

    if (isCol) {
      colliderNodeCount++;
      obj.visible = false;
      if (obj.isMesh && obj.geometry) {
        const g = obj.geometry.clone();
        g.applyMatrix4(obj.matrixWorld);
        // Strip non-position attributes for clean merge
        const pos = g.getAttribute('position');
        const clean = new THREE.BufferGeometry();
        clean.setAttribute('position', pos.clone());
        if (g.index) {
          clean.setIndex(g.index.clone());
        } else {
          const idx = new Uint32Array(pos.count);
          for (let i = 0; i < pos.count; i++) idx[i] = i;
          clean.setIndex(new THREE.BufferAttribute(idx, 1));
        }
        colliderGeoms.push(clean);
        g.dispose();
      }
      return;
    }

    if (obj.isMesh) {
      visibleMeshCount++;
      obj.castShadow = false;
      obj.receiveShadow = false;
      if (obj.geometry && !obj.geometry.getAttribute('normal')) {
        obj.geometry.computeVertexNormals();
      }
      const oldMat = obj.material;
      if (oldMat && oldMat.isMeshStandardMaterial) {
        let toon = matCache.get(oldMat);
        if (!toon) {
          toon = new THREE.MeshToonMaterial({
            name: oldMat.name,
            color: oldMat.color.clone(),
            emissive: oldMat.emissive ? oldMat.emissive.clone() : new THREE.Color(0x000000),
            emissiveIntensity: oldMat.emissiveIntensity ?? 1.0,
            gradientMap: gradMap,
            transparent: oldMat.transparent,
            opacity: oldMat.opacity,
            side: oldMat.side,
          });
          matCache.set(oldMat, toon);
        }
        obj.material = toon;
      }
    }
  });

  if (colliderGeoms.length === 0) {
    throw new Error('No collider meshes found in map.glb');
  }

  const mergedColGeom = mergeGeometries(colliderGeoms, false);
  for (const g of colliderGeoms) g.dispose();
  mergedColGeom.computeBoundingBox();
  mergedColGeom.computeBoundingSphere();
  const bvh = new MeshBVH(mergedColGeom, { maxLeafTris: 10 });
  mergedColGeom.boundsTree = bvh;

  scene.add(root);

  // Lighting: Hemisphere (sky #3a8f93, ground #4a2a10) + amber east rim DirectionalLight + 4 nearest PointLights
  const hemi = new THREE.HemisphereLight(0x4aaeb3, 0x6b3e1c, 1.45);
  scene.add(hemi);

  const rimDir = new THREE.DirectionalLight(0xffc078, 1.85);
  rimDir.position.set(85, 42, 24);
  rimDir.castShadow = false;
  scene.add(rimDir);

  const fillDir = new THREE.DirectionalLight(0x4cb8be, 0.85);
  fillDir.position.set(-45, 28, 26);
  fillDir.castShadow = false;
  scene.add(fillDir);

  const pointLights = [];
  for (let i = 0; i < 4; i++) {
    const pl = new THREE.PointLight(0xffb347, 42, 26, 1.35);
    pl.castShadow = false;
    scene.add(pl);
    pointLights.push(pl);
  }

  // Fog: FogExp2 #0b1a20 density 0.018, fading to warm #1a0d08 in foundry and density 0.010 on rooftop
  const fog = new THREE.FogExp2(0x0b1a20, 0.018);
  scene.fog = fog;
  scene.background = new THREE.Color(0x0b1a20);

  // 6 Additive gradient cone light shafts merged into ONE draw call!
  const shaftSpecs = [
    { x: -8, y: 2.6, z: 0,    rTop: 0.35, rBot: 2.2, h: 5.2, color: 0xffb347 },
    { x: 0,  y: 2.6, z: 0,    rTop: 0.35, rBot: 2.1, h: 5.2, color: 0xffb347 },
    { x: 8,  y: 2.6, z: 0,    rTop: 0.35, rBot: 2.2, h: 5.2, color: 0xffb347 },
    { x: -35,y: 2.8, z: -2.0, rTop: 0.8,  rBot: 3.4, h: 5.6, color: 0xff6a1a },
    { x: -35,y: 2.8, z: 2.0,  rTop: 0.8,  rBot: 3.4, h: 5.6, color: 0xff6a1a },
    { x: 0,  y: -1.9,z: -16,  rTop: 0.5,  rBot: 2.8, h: 4.0, color: 0xff9a3c },
  ];
  const shaftParts = [];
  const tmpCol = new THREE.Color();
  for (const s of shaftSpecs) {
    const cg = new THREE.CylinderGeometry(s.rTop, s.rBot, s.h, 10, 1, true);
    cg.translate(s.x, s.y, s.z);
    const vc = cg.getAttribute('position').count;
    const cols = new Float32Array(vc * 3);
    tmpCol.setHex(s.color);
    for (let i = 0; i < vc; i++) {
      cols[i * 3] = tmpCol.r;
      cols[i * 3 + 1] = tmpCol.g;
      cols[i * 3 + 2] = tmpCol.b;
    }
    cg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    shaftParts.push(cg);
  }
  const mergedShafts = mergeGeometries(shaftParts, false);
  for (const g of shaftParts) g.dispose();
  const shaftMesh = new THREE.Mesh(
    mergedShafts,
    new THREE.MeshBasicMaterial({
      map: createShaftTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  shaftMesh.frustumCulled = false;
  scene.add(shaftMesh);

  // Foundry dust: 400 slow-drifting Points inside x -40..-16, y 0..10, z -9..9 (1 draw call)
  const DUST_COUNT = 400;
  const dustPos = new Float32Array(DUST_COUNT * 3);
  const dustPhase = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    dustPos[i * 3]     = -40 + Math.random() * 24;
    dustPos[i * 3 + 1] = 0.2 + Math.random() * 9.5;
    dustPos[i * 3 + 2] = -9 + Math.random() * 18;
    dustPhase[i] = Math.random() * Math.PI * 2;
  }
  const dustGeom = new THREE.BufferGeometry();
  dustGeom.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: 0xffb366,
    map: createSoftRadialTexture('rgba(255,215,150,0.9)', 'rgba(255,140,60,0.25)', 32),
    size: 0.22,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const dustPoints = new THREE.Points(dustGeom, dustMat);
  scene.add(dustPoints);

  // River mist: 12 big soft cards at y -5..0 over x 17..53, z -12..12 scrolling slowly (1 InstancedMesh draw call!)
  const MIST_COUNT = 12;
  const mistGeom = new THREE.PlaneGeometry(11, 5.5);
  const mistMat = new THREE.MeshBasicMaterial({
    map: createSoftRadialTexture('rgba(56,168,162,0.28)', 'rgba(18,74,80,0.12)', 128),
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mistMesh = new THREE.InstancedMesh(mistGeom, mistMat, MIST_COUNT);
  const mistData = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < MIST_COUNT; i++) {
    const md = {
      x: 17 + (i / MIST_COUNT) * 36,
      y: -4.4 + (i % 3) * 1.4,
      z: -11 + ((i * 7) % 12) * 2.0,
      speed: 0.55 + (i % 4) * 0.22,
      scale: 0.85 + (i % 3) * 0.28,
    };
    mistData.push(md);
    dummy.position.set(md.x, md.y, md.z);
    dummy.scale.setScalar(md.scale);
    dummy.updateMatrix();
    mistMesh.setMatrixAt(i, dummy.matrix);
  }
  mistMesh.instanceMatrix.needsUpdate = true;
  mistMesh.frustumCulled = false;
  scene.add(mistMesh);

  // Scratch objects for zero per-frame allocations
  const fogBaseCol = new THREE.Color(0x0b1a20);
  const fogFoundryCol = new THREE.Color(0x1a0d08);
  const fogTargetCol = new THREE.Color();
  const sortedIdx = [0, 1, 2, 3, 4, 5];
  const distSq = new Float32Array(LIGHT_CANDIDATES.length);

  function updateAtmosphere(dt, elapsed, camPos, focusPos) {
    // 1. Choose 4 nearest point lights to camera (insertion sort on 6 elements, zero alloc)
    for (let i = 0; i < LIGHT_CANDIDATES.length; i++) {
      distSq[i] = camPos.distanceToSquared(LIGHT_CANDIDATES[i].pos);
      sortedIdx[i] = i;
    }
    for (let i = 1; i < sortedIdx.length; i++) {
      const key = sortedIdx[i];
      const kd = distSq[key];
      let j = i - 1;
      while (j >= 0 && distSq[sortedIdx[j]] > kd) {
        sortedIdx[j + 1] = sortedIdx[j];
        j--;
      }
      sortedIdx[j + 1] = key;
    }
    for (let i = 0; i < 4; i++) {
      const c = LIGHT_CANDIDATES[sortedIdx[i]];
      const pl = pointLights[i];
      pl.position.copy(c.pos);
      pl.color.setHex(c.color);
      pl.intensity = c.intensity;
      pl.distance = c.distance;
    }

    // 2. Zone-reactive FogExp2
    const fx = focusPos.x;
    const fy = focusPos.y;
    const inFoundry = fx < -14.5;
    const onRoof = fy > 11.5;
    fogTargetCol.copy(inFoundry ? fogFoundryCol : fogBaseCol);
    const targetDensity = onRoof ? 0.010 : 0.018;
    const blend = Math.min(1, dt * 2.5);
    fog.color.lerp(fogTargetCol, blend);
    scene.background.copy(fog.color);
    fog.density += (targetDensity - fog.density) * blend;

    // 3. Subtle world props alive animation
    if (foundryHook) {
      foundryHook.rotation.z = Math.sin(elapsed * 0.9) * 0.035;
    }
    for (let i = 0; i < barFans.length; i++) {
      barFans[i].rotation.y += dt * (2.2 + i * 0.35);
    }

    // 4. Foundry dust drift (only update when camera near foundry to save CPU on phone)
    if (camPos.x < 10) {
      const arr = dustGeom.attributes.position.array;
      for (let i = 0; i < DUST_COUNT; i++) {
        let y = arr[i * 3 + 1] + dt * 0.22;
        if (y > 9.8) y = 0.2;
        arr[i * 3 + 1] = y;
        arr[i * 3] += Math.sin(elapsed * 0.5 + dustPhase[i]) * dt * 0.05;
      }
      dustGeom.attributes.position.needsUpdate = true;
    }

    // 5. River mist slow scroll + face camera horizontally
    const camYaw = Math.atan2(camPos.x - 35, camPos.z);
    for (let i = 0; i < MIST_COUNT; i++) {
      const md = mistData[i];
      md.z += md.speed * dt;
      if (md.z > 13) md.z = -13;
      dummy.position.set(md.x, md.y + Math.sin(elapsed * 0.4 + i) * 0.2, md.z);
      dummy.rotation.set(0, camYaw, 0);
      dummy.scale.setScalar(md.scale);
      dummy.updateMatrix();
      mistMesh.setMatrixAt(i, dummy.matrix);
    }
    mistMesh.instanceMatrix.needsUpdate = true;
  }

  return {
    root,
    bvh,
    colliderGeom: mergedColGeom,
    colliderNodeCount,
    visibleMeshCount,
    elevatorCar,
    updateAtmosphere,
  };
}
