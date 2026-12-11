import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyCelShading, createCelMaterial, createOutlineMesh } from './toon.js';
import { loadWithProgress } from './assetTracker.js';

const loader = new GLTFLoader();

function loadGlb(url, tracker, id, label) {
  return loadWithProgress(loader, url, tracker, id, label);
}

/**
 * Prepare a loaded Tripo GLB template: preserve full PBR maps (base color, normal, ORM:
 * roughness/metalness/AO) on MeshStandardMaterial with envMapIntensity ~0.9 for HDRI
 * reflections, enable castShadow & receiveShadow on every mesh, and measure exact Box3.
 */
function prepareTemplate(gltfScene, targetHeight, { envMapIntensity = 0.9 } = {}) {
  gltfScene.updateMatrixWorld(true);

  gltfScene.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;

    const srcMats = Array.isArray(child.material) ? child.material : [child.material];
    const nextMats = srcMats.map((src) => {
      if (!src) return src;
      if (src.isMeshStandardMaterial) {
        if (src.map) src.map.colorSpace = THREE.SRGBColorSpace;
        src.color?.setHex(0xffffff);
        src.envMapIntensity = envMapIntensity;
        // Tripo ORM encodes roughness in G and metalness in B; if no metalnessMap is present,
        // avoid metallic darkening on wood/terracotta surfaces.
        if (!src.metalnessMap && src.metalness > 0.35) {
          src.metalness = 0.08;
        } else if (src.metalnessMap) {
          src.metalness = Math.min(src.metalness, 0.85);
        }
        if (src.aoMap) {
          src.aoMapIntensity = 0.85;
        }
        src.roughness = Math.max(0.35, Math.min(1.0, src.roughness || 0.85));
        src.needsUpdate = true;
        return src;
      }

      const std = new THREE.MeshStandardMaterial({
        name: src.name || 'prop_pbr',
        color: src.map ? 0xffffff : (src.color ? src.color.clone() : 0xffffff),
        map: src.map || null,
        normalMap: src.normalMap || null,
        roughnessMap: src.roughnessMap || null,
        metalnessMap: src.metalnessMap || null,
        aoMap: src.aoMap || null,
        aoMapIntensity: 0.85,
        roughness: src.roughnessMap ? 0.92 : 0.72,
        metalness: src.metalnessMap ? 0.8 : 0.1,
        envMapIntensity,
      });
      if (std.map) std.map.colorSpace = THREE.SRGBColorSpace;
      return std;
    });
    child.material = Array.isArray(child.material) ? nextMats : nextMats[0];
  });

  const rawBox = new THREE.Box3().setFromObject(gltfScene);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const safeH = Math.max(0.001, rawSize.y);
  const scale = targetHeight / safeH;

  gltfScene.scale.setScalar(scale);
  gltfScene.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(gltfScene);
  const scaledSize = new THREE.Vector3();
  const scaledCenter = new THREE.Vector3();
  scaledBox.getSize(scaledSize);
  scaledBox.getCenter(scaledCenter);

  return {
    template: gltfScene,
    scaledBox,
    scaledSize,
    scaledCenter,
  };
}

/**
 * Clone a prepared template sharing geometries & materials/textures.
 * If centerOriginY is true, shifts child so wrapper (0,0,0) is center of mass (for dynamic physics).
 * Otherwise shifts child by -scaledBox.min.y so wrapper (0,0,0) sits precisely on the ground.
 */
function instantiateTemplate(prepared, { centerOriginY = false } = {}) {
  const wrapper = new THREE.Group();
  const clone = prepared.template.clone(true);

  clone.traverse((child) => {
    if (child.isMesh && !(child.userData && child.userData.isOutline)) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  const { scaledBox, scaledCenter, scaledSize } = prepared;
  const offsetY = centerOriginY
    ? -scaledBox.min.y - scaledSize.y * 0.5
    : -scaledBox.min.y;

  clone.position.set(-scaledCenter.x, offsetY, -scaledCenter.z);
  wrapper.add(clone);
  return wrapper;
}

/**
 * Fallback cel-shaded flower box if GLB fails to load.
 */
function createFallbackFlowerBox() {
  const g = new THREE.Group();
  const boxMat = createCelMaterial(null, { color: 0x8b5a36, preserveTextures: false, rimIntensity: 0.15 });
  const leafMat = createCelMaterial(null, { color: 0x4ca64c, preserveTextures: false, rimIntensity: 0.18 });
  const flowerMat = createCelMaterial(null, { color: 0xff6b9d, preserveTextures: false, rimIntensity: 0.2 });

  const planter = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.8), boxMat);
  planter.position.y = 0.12;
  planter.castShadow = true;
  planter.receiveShadow = true;
  g.add(planter);

  const bush = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.72), leafMat);
  bush.position.y = 0.30;
  bush.castShadow = true;
  g.add(bush);

  for (let i = -2; i <= 2; i++) {
    const fl = new THREE.Mesh(new THREE.DodecahedronGeometry(0.055, 0), flowerMat);
    fl.position.set((i % 2) * 0.07, 0.37, i * 0.14);
    g.add(fl);
  }
  return g;
}

function createFallbackBarrel() {
  const g = new THREE.Group();
  const woodMat = createCelMaterial(null, { color: 0x8c552b, preserveTextures: false, rimIntensity: 0.16 });
  const ironMat = createCelMaterial(null, { color: 0x3b4452, preserveTextures: false, rimIntensity: 0.2 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.9, 14), woodMat);
  body.position.y = 0.45;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  for (const ry of [0.22, 0.68]) {
    const hoop = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.06, 14), ironMat);
    hoop.position.y = ry;
    g.add(hoop);
  }
  return g;
}

function createFallbackMarketStall() {
  const g = new THREE.Group();
  const woodMat = createCelMaterial(null, { color: 0x7c4b27, preserveTextures: false, rimIntensity: 0.14 });
  const clothMat = createCelMaterial(null, { color: 0xd44d3e, preserveTextures: false, rimIntensity: 0.18 });
  const counter = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.95, 1.9), woodMat);
  counter.position.y = 0.475;
  counter.castShadow = true;
  counter.receiveShadow = true;
  g.add(counter);
  for (const sx of [-0.8, 0.8]) {
    for (const sz of [-0.85, 0.85]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.35, 8), woodMat);
      post.position.set(sx, 1.175, sz);
      post.castShadow = true;
      g.add(post);
    }
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 2.2), clothMat);
  roof.position.y = 2.36;
  roof.rotation.z = -0.14;
  roof.castShadow = true;
  g.add(roof);
  return g;
}

/**
 * Styled cel-shaded copper-patina oil drum (0.6m dia x 0.9m tall, origin at center of mass).
 */
function createOilDrumMesh(sharedMats) {
  const group = new THREE.Group();
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.90, 16), sharedMats.copperBody);
  drum.castShadow = true;
  drum.receiveShadow = true;
  const drumOutline = createOutlineMesh(drum, 0.0055, 0x1b2230);
  if (drumOutline) drum.add(drumOutline);
  group.add(drum);

  // Patina middle band + raised metal ribs
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.306, 0.306, 0.24, 16), sharedMats.patinaBand);
  band.castShadow = true;
  band.receiveShadow = true;
  group.add(band);

  for (const ry of [-0.43, -0.16, 0.16, 0.43]) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.302, 0.018, 6, 16), sharedMats.copperRim);
    rib.rotation.x = Math.PI / 2;
    rib.position.y = ry;
    group.add(rib);
  }
  return group;
}

/**
 * Styled cel-shaded breakable wooden crate (0.8m cube, origin at center of mass).
 */
function createWoodenCrateMesh(sharedMats) {
  const group = new THREE.Group();
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.74, 0.74), sharedMats.crateInner);
  core.castShadow = true;
  core.receiveShadow = true;
  const out = createOutlineMesh(core, 0.006, 0x241912);
  if (out) core.add(out);
  group.add(core);

  // Edge framing slats & diagonal cross-brace on each side
  const frameGeomH = new THREE.BoxGeometry(0.80, 0.10, 0.80);
  const topFrame = new THREE.Mesh(frameGeomH, sharedMats.crateFrame);
  topFrame.position.y = 0.35;
  topFrame.castShadow = true;
  topFrame.receiveShadow = true;
  group.add(topFrame);

  const botFrame = new THREE.Mesh(frameGeomH, sharedMats.crateFrame);
  botFrame.position.y = -0.35;
  botFrame.castShadow = true;
  botFrame.receiveShadow = true;
  group.add(botFrame);

  const postGeom = new THREE.BoxGeometry(0.10, 0.78, 0.10);
  for (const sx of [-0.35, 0.35]) {
    for (const sz of [-0.35, 0.35]) {
      const post = new THREE.Mesh(postGeom, sharedMats.crateFrame);
      post.position.set(sx, 0, sz);
      post.castShadow = true;
      group.add(post);
    }
  }

  // Diagonal planks on front/back & left/right
  const diagGeom = new THREE.BoxGeometry(0.84, 0.09, 0.04);
  for (const sz of [-0.38, 0.38]) {
    const d = new THREE.Mesh(diagGeom, sharedMats.crateFrame);
    d.position.set(0, 0, sz);
    d.rotation.z = Math.PI / 4;
    group.add(d);
  }
  for (const sx of [-0.38, 0.38]) {
    const d = new THREE.Mesh(diagGeom, sharedMats.crateFrame);
    d.position.set(sx, 0, 0);
    d.rotation.y = Math.PI / 2;
    d.rotation.z = Math.PI / 4;
    group.add(d);
  }

  return group;
}

/**
 * Styled ornate street lamp post (3.5m tall, base at y=0, static).
 */
function createLampPostMesh(sharedMats) {
  const group = new THREE.Group();

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.42, 8), sharedMats.lampIron);
  plinth.position.y = 0.21;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.09, 2.75, 10), sharedMats.lampIron);
  pole.position.y = 1.75;
  pole.castShadow = true;
  pole.receiveShadow = true;
  const poleOut = createOutlineMesh(pole, 0.005, 0x141824);
  if (poleOut) pole.add(poleOut);
  group.add(pole);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.08, 0.14, 8), sharedMats.copperRim);
  collar.position.y = 3.12;
  group.add(collar);

  // Curved bracket + hanging lantern glass
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.06, 0.06), sharedMats.lampIron);
  arm.position.set(0.20, 3.22, 0);
  arm.castShadow = true;
  group.add(arm);

  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.16, 6), sharedMats.copperRim);
  lanternCap.position.set(0.38, 3.36, 0);
  lanternCap.castShadow = true;
  group.add(lanternCap);

  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.10, 0.28, 6), sharedMats.lampGlow);
  glass.position.set(0.38, 3.14, 0);
  group.add(glass);

  const lanternBase = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.10, 6), sharedMats.copperRim);
  lanternBase.rotation.x = Math.PI;
  lanternBase.position.set(0.38, 2.95, 0);
  group.add(lanternBase);

  return group;
}

/**
 * Load all Tripo GLB props + construct styled cel-shaded primitives, attach cannon-es colliders,
 * and place them along the Street Zone alley & Rooftop Arena perimeter (never blocking fighting lanes).
 */
export async function loadAndPlaceProps(scene, physics, layout, tracker = null) {
  const propsGroup = new THREE.Group();
  propsGroup.name = 'world_props';
  scene.add(propsGroup);

  const props = [];
  const marketStalls = [];
  const crates = [];
  const plankDebris = [];

  // Shared PBR materials for procedural props & flying crate planks (catch HDRI reflections cleanly)
  const sharedMats = {
    copperBody: new THREE.MeshStandardMaterial({ color: 0xb8683b, roughness: 0.38, metalness: 0.72, envMapIntensity: 0.95 }),
    patinaBand: new THREE.MeshStandardMaterial({ color: 0x4ca38d, roughness: 0.64, metalness: 0.25, envMapIntensity: 0.85 }),
    copperRim: new THREE.MeshStandardMaterial({ color: 0x8f502b, roughness: 0.32, metalness: 0.80, envMapIntensity: 0.95 }),
    crateInner: new THREE.MeshStandardMaterial({ color: 0xb88148, roughness: 0.82, metalness: 0.04, envMapIntensity: 0.82 }),
    crateFrame: new THREE.MeshStandardMaterial({ color: 0x7c4f28, roughness: 0.85, metalness: 0.04, envMapIntensity: 0.82 }),
    lampIron: new THREE.MeshStandardMaterial({ color: 0x2d3a4b, roughness: 0.42, metalness: 0.72, envMapIntensity: 0.95 }),
    lampGlow: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.25, 0.72) }),
  };

  const plankGeom = new THREE.BoxGeometry(0.72, 0.11, 0.05);

  // Load Tripo prop GLBs concurrently with clean fallbacks and byte progress tracking
  const [flowerGltf, barrelGltf, stallGltf] = await Promise.all([
    loadGlb('./assets/props/prop_flower_box.glb', tracker, 'prop_flower_box', 'Loading street props...').catch((err) => {
      console.warn('[props] prop_flower_box.glb fallback:', err);
      return null;
    }),
    loadGlb('./assets/props/prop_barrel.glb', tracker, 'prop_barrel', 'Loading street props...').catch((err) => {
      console.warn('[props] prop_barrel.glb fallback:', err);
      return null;
    }),
    loadGlb('./assets/props/prop_market_stall.glb', tracker, 'prop_market_stall', 'Loading street props...').catch((err) => {
      console.warn('[props] prop_market_stall.glb fallback:', err);
      return null;
    }),
  ]);

  const flowerPrepared = prepareTemplate(
    flowerGltf ? flowerGltf.scene : createFallbackFlowerBox(),
    0.40,
    { outline: false }
  );

  const barrelPrepared = prepareTemplate(
    barrelGltf ? barrelGltf.scene : createFallbackBarrel(),
    0.90,
    { outline: false }
  );

  const stallPrepared = prepareTemplate(
    stallGltf ? stallGltf.scene : createFallbackMarketStall(),
    2.50,
    { outline: false }
  );

  const rCenter = layout?.rooftopCenter || new THREE.Vector3(0, 0, -20);

  // 1. FLOWER BOXES (0.4m tall, 15kg dynamic box collider, slides/tips/topples on hit)
  const flowerPlacements = [
    { x: -3.90, z: 20.5, rotY: 0.0 },
    { x:  3.90, z: 16.8, rotY: Math.PI },
    { x: -3.90, z: 10.6, rotY: 0.0 },
    { x:  3.90, z:  5.4, rotY: Math.PI },
    { x: rCenter.x - 14.2, z: rCenter.z + 9.2, rotY: 0.58 },
    { x: rCenter.x + 14.2, z: rCenter.z + 9.2, rotY: -0.58 },
  ];

  const fHalfX = Math.max(0.16, flowerPrepared.scaledSize.x * 0.48);
  const fHalfY = Math.max(0.18, flowerPrepared.scaledSize.y * 0.50);
  const fHalfZ = Math.max(0.32, flowerPrepared.scaledSize.z * 0.48);

  for (const fp of flowerPlacements) {
    const mesh = instantiateTemplate(flowerPrepared, { centerOriginY: true });
    propsGroup.add(mesh);
    const body = physics.addDynamicBox({
      mesh,
      pos: { x: fp.x, y: fHalfY, z: fp.z },
      halfExtents: { x: fHalfX, y: fHalfY, z: fHalfZ },
      mass: 15,
      rotY: fp.rotY,
      linearDamping: 0.28,
      angularDamping: 0.36,
      startSleeping: true,
      userData: { kind: 'flower_box' },
    });
    props.push({ kind: 'flower_box', mesh, body, dynamic: true });
  }

  // 2. BARRELS (0.9m tall, upright cylinder r~0.42m h~0.9m, 30kg dynamic rolls/slides/topples)
  const barrelPlacements = [
    { x: -3.55, z: 22.8, rotY: 0.3 },
    { x:  3.55, z: 13.8, rotY: 1.1 },
    { x: -3.55, z:  2.6, rotY: 2.2 },
    { x: rCenter.x - 14.8, z: rCenter.z - 4.2, rotY: 0.7 },
    { x: rCenter.x + 14.8, z: rCenter.z - 4.2, rotY: 1.9 },
  ];

  const bRadius = Math.max(0.36, Math.min(0.45, Math.max(barrelPrepared.scaledSize.x, barrelPrepared.scaledSize.z) * 0.48));
  const bHeight = Math.max(0.85, barrelPrepared.scaledSize.y);

  for (const bp of barrelPlacements) {
    const mesh = instantiateTemplate(barrelPrepared, { centerOriginY: true });
    propsGroup.add(mesh);
    const body = physics.addDynamicCylinder({
      mesh,
      pos: { x: bp.x, y: bHeight * 0.5, z: bp.z },
      radius: bRadius,
      height: bHeight,
      mass: 30,
      rotY: bp.rotY,
      linearDamping: 0.16,
      angularDamping: 0.24,
      startSleeping: true,
      userData: { kind: 'barrel' },
    });
    props.push({ kind: 'barrel', mesh, body, dynamic: true });
  }

  // 3. MARKET STALLS (2.5m tall, HEAVY/STATIC fixed box collider on wooden counter base only!)
  const stallPlacements = [
    { x: -3.45, z: 14.6, rotY: Math.PI / 2 },
    { x:  3.45, z:  9.6, rotY: -Math.PI / 2 },
    { x: -3.45, z:  5.6, rotY: Math.PI / 2 },
  ];

  const sHalfX = Math.max(0.65, stallPrepared.scaledSize.x * 0.44);
  const sHalfZ = Math.max(0.75, stallPrepared.scaledSize.z * 0.44);
  const counterHalfY = 0.50; // Fixed box collider covers wooden counter base (~1.0m tall)

  for (const sp of stallPlacements) {
    const mesh = instantiateTemplate(stallPrepared, { centerOriginY: false });
    mesh.position.set(sp.x, 0, sp.z);
    mesh.rotation.y = sp.rotY;
    propsGroup.add(mesh);

    const body = physics.addStaticBox(
      { x: sp.x, y: counterHalfY, z: sp.z },
      { x: sHalfX, y: counterHalfY, z: sHalfZ },
      sp.rotY,
      { kind: 'market_stall' }
    );

    const stallEntry = {
      kind: 'market_stall',
      mesh,
      body,
      dynamic: false,
      baseRotY: sp.rotY,
      wobbleAmp: 0,
      wobblePhase: Math.random() * Math.PI * 2,
    };
    marketStalls.push(stallEntry);
    props.push(stallEntry);
  }

  // 4. COPPER-PATINA OIL DRUMS (0.6m dia x 0.9m tall, dynamic knockable cylinder)
  const drumPlacements = [
    { x: rCenter.x - 15.0, z: rCenter.z + 3.2, rotY: 0.4 },
    { x: rCenter.x + 15.0, z: rCenter.z + 3.2, rotY: 2.1 },
    { x: rCenter.x - 11.8, z: rCenter.z - 11.2, rotY: 1.0 },
    { x: rCenter.x + 11.8, z: rCenter.z - 11.2, rotY: 2.8 },
  ];

  for (const dp of drumPlacements) {
    const mesh = createOilDrumMesh(sharedMats);
    propsGroup.add(mesh);
    const body = physics.addDynamicCylinder({
      mesh,
      pos: { x: dp.x, y: 0.45, z: dp.z },
      radius: 0.30,
      height: 0.90,
      mass: 24,
      rotY: dp.rotY,
      linearDamping: 0.16,
      angularDamping: 0.24,
      startSleeping: true,
      userData: { kind: 'oil_drum' },
    });
    props.push({ kind: 'oil_drum', mesh, body, dynamic: true });
  }

  // 5. BREAKABLE WOODEN CRATES (0.8m box, dynamic + shatters into flying planks on hard hit!)
  const cratePlacements = [
    { x:  3.45, z: 22.8, rotY: 0.14 },
    { x: rCenter.x - 11.5, z: rCenter.z + 7.5, rotY: 0.45 },
    { x: rCenter.x + 11.5, z: rCenter.z + 7.5, rotY: -0.35 },
    { x: rCenter.x - 12.2, z: rCenter.z - 8.5, rotY: 0.25 },
    { x: rCenter.x + 12.2, z: rCenter.z - 8.5, rotY: -0.42 },
  ];

  for (const cp of cratePlacements) {
    const mesh = createWoodenCrateMesh(sharedMats);
    propsGroup.add(mesh);
    const body = physics.addDynamicBox({
      mesh,
      pos: { x: cp.x, y: 0.40, z: cp.z },
      halfExtents: { x: 0.40, y: 0.40, z: 0.40 },
      mass: 20,
      rotY: cp.rotY,
      linearDamping: 0.22,
      angularDamping: 0.30,
      startSleeping: true,
      userData: { kind: 'crate' },
    });
    const crateEntry = {
      kind: 'crate',
      mesh,
      body,
      dynamic: true,
      broken: false,
      initialPos: new THREE.Vector3(cp.x, 0.40, cp.z),
      initialRotY: cp.rotY,
    };
    crates.push(crateEntry);
    props.push(crateEntry);
  }

  // 6. ORNATE LAMP POSTS (3.5m tall, thin static cylinder/box collider)
  const lampPlacements = [
    { x: -4.15, z: 24.4, rotY: 0 },
    { x:  4.15, z: 18.8, rotY: Math.PI },
    { x: -4.15, z:  1.4, rotY: 0 },
    { x:  4.15, z:  1.4, rotY: Math.PI },
  ];

  for (const lp of lampPlacements) {
    const mesh = createLampPostMesh(sharedMats);
    mesh.position.set(lp.x, 0, lp.z);
    mesh.rotation.y = lp.rotY;
    propsGroup.add(mesh);

    const body = physics.addStaticBox(
      { x: lp.x, y: 1.75, z: lp.z },
      { x: 0.22, y: 1.75, z: 0.22 },
      0,
      { kind: 'lamp_post' }
    );
    props.push({ kind: 'lamp_post', mesh, body, dynamic: false });
  }

  /**
   * Shatter a single intact wooden crate into 6 flying rigid-body wooden planks.
   */
  function shatterCrate(crate, origin, force = 140) {
    if (!crate || crate.broken) return false;
    crate.broken = true;

    const cx = crate.body.position.x;
    const cy = crate.body.position.y;
    const cz = crate.body.position.z;

    crate.mesh.visible = false;
    physics.removeBody(crate.body);
    crate.body = null;

    const ox = origin ? (origin.x ?? 0) : cx;
    const oz = origin ? (origin.z ?? 0) : cz;
    let outX = cx - ox;
    let outZ = cz - oz;
    const outLen = Math.hypot(outX, outZ);
    if (outLen > 1e-3) {
      outX /= outLen;
      outZ /= outLen;
    } else {
      outX = 0;
      outZ = -1;
    }

    const plankCount = 6;
    for (let i = 0; i < plankCount; i++) {
      const ang = (i / plankCount) * Math.PI * 2 + Math.random() * 0.5;
      const pMesh = new THREE.Mesh(plankGeom, i % 2 === 0 ? sharedMats.crateFrame : sharedMats.crateInner);
      pMesh.castShadow = true;
      pMesh.receiveShadow = true;
      propsGroup.add(pMesh);

      const px = cx + Math.cos(ang) * 0.24;
      const py = Math.max(0.25, cy + (i % 3 - 1) * 0.18);
      const pz = cz + Math.sin(ang) * 0.24;

      const pBody = physics.addDynamicBox({
        mesh: pMesh,
        pos: { x: px, y: py, z: pz },
        halfExtents: { x: 0.36, y: 0.055, z: 0.025 },
        mass: 2.2,
        rotY: ang,
        linearDamping: 0.15,
        angularDamping: 0.18,
        startSleeping: false,
        isDebris: true,
        userData: { kind: 'plank_debris' },
      });

      const speedScale = Math.min(18, Math.max(6, force * 0.08));
      pBody.velocity.set(
        (outX * 0.7 + Math.cos(ang) * 0.65) * speedScale,
        4.2 + Math.random() * 4.5,
        (outZ * 0.7 + Math.sin(ang) * 0.65) * speedScale
      );
      pBody.angularVelocity.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );

      plankDebris.push({ mesh: pMesh, body: pBody, age: 0, maxAge: 7.5 });
    }
    return true;
  }

  /**
   * Break intact wooden crates within radius of an attack / slam.
   */
  function breakNearbyCrates(origin, radius = 3.2, force = 150) {
    if (!origin) return 0;
    const ox = origin.x ?? 0;
    const oz = origin.z ?? 0;
    let brokenCount = 0;

    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      if (c.broken || !c.body) continue;
      const d = Math.hypot(c.body.position.x - ox, c.body.position.z - oz);
      if (d <= radius) {
        if (shatterCrate(c, origin, force)) {
          brokenCount++;
        }
      }
    }
    return brokenCount;
  }

  /**
   * Trigger a radial combat/slam shockwave: applies physics impulses to knockable props,
   * shatters nearby wooden crates on hard hits, and subtly wobbles nearby market stall canopies.
   */
  function triggerShockwave(origin, force = 180, radius = 6.0) {
    if (!origin) return;
    if (force >= 110) {
      breakNearbyCrates(origin, radius * 0.72, force);
    }
    physics.applyImpulse(origin, null, force, radius);

    const ox = origin.x ?? 0;
    const oz = origin.z ?? 0;
    for (let i = 0; i < marketStalls.length; i++) {
      const s = marketStalls[i];
      const d = Math.hypot(s.mesh.position.x - ox, s.mesh.position.z - oz);
      if (d < radius * 1.4) {
        const amp = Math.min(0.055, (1 - d / (radius * 1.4)) * (force / 180) * 0.045);
        s.wobbleAmp = Math.max(s.wobbleAmp, amp);
      }
    }
  }

  function update(dt, time) {
    // Subtle canopy shudder on static market stalls after nearby shockwaves
    for (let i = 0; i < marketStalls.length; i++) {
      const s = marketStalls[i];
      if (s.wobbleAmp > 0.0005) {
        s.wobbleAmp *= Math.exp(-dt * 6.5);
        s.mesh.rotation.z = Math.sin(time * 24 + s.wobblePhase) * s.wobbleAmp;
      } else if (s.mesh.rotation.z !== 0) {
        s.mesh.rotation.z = 0;
      }
    }

    // Fade & clean up aged plank debris after several seconds
    for (let i = plankDebris.length - 1; i >= 0; i--) {
      const pd = plankDebris[i];
      pd.age += dt;
      if (pd.age > pd.maxAge - 1.2) {
        const s = Math.max(0.01, (pd.maxAge - pd.age) / 1.2);
        pd.mesh.scale.setScalar(s);
      }
      if (pd.age >= pd.maxAge) {
        physics.removeBody(pd.body);
        if (pd.mesh.parent) pd.mesh.parent.remove(pd.mesh);
        plankDebris.splice(i, 1);
      }
    }
  }

  function resetProps() {
    // Clean up flying planks
    for (let i = plankDebris.length - 1; i >= 0; i--) {
      const pd = plankDebris[i];
      physics.removeBody(pd.body);
      if (pd.mesh.parent) pd.mesh.parent.remove(pd.mesh);
    }
    plankDebris.length = 0;

    // Reset existing dynamic bodies
    physics.resetDynamicBodies();

    // Restore broken crates
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i];
      if (c.broken) {
        c.broken = false;
        c.mesh.visible = true;
        c.body = physics.addDynamicBox({
          mesh: c.mesh,
          pos: { x: c.initialPos.x, y: c.initialPos.y, z: c.initialPos.z },
          halfExtents: { x: 0.40, y: 0.40, z: 0.40 },
          mass: 20,
          rotY: c.initialRotY,
          linearDamping: 0.22,
          angularDamping: 0.30,
          startSleeping: true,
          userData: { kind: 'crate' },
        });
      }
    }
  }

  return {
    props,
    group: propsGroup,
    update,
    triggerShockwave,
    breakNearbyCrates,
    resetProps,
  };
}
