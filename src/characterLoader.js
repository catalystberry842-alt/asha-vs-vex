import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { applyCelShading, createCelMaterial, createOutlineMesh } from './toon.js';
import { fetchJsonWithProgress, loadWithProgress } from './assetTracker.js';

export const ASHA_MOVES = [
  'fighting_idle',
  'running',
  'jump',
  'dodging',
  'cross_punch',
  'punch_combo',
  'hook_punch',
  'mma_kick',
  'hurricane_kick',
  'flying_kick',
  'center_block',
  'hit_reaction',
  'knocked_down',
  'taunt',
];

export const VEX_MOVES = [
  ...ASHA_MOVES,
  'mutant_roaring',
];

const BONE_LOOKUP = {
  hips: ['mixamorigHips', 'Hips'],
  spine2: ['mixamorigSpine2', 'Spine2', 'mixamorigSpine1'],
  head: ['mixamorigHead', 'Head'],
  leftShoulder: ['mixamorigLeftShoulder', 'LeftShoulder'],
  rightShoulder: ['mixamorigRightShoulder', 'RightShoulder'],
  leftArm: ['mixamorigLeftArm', 'LeftArm'],
  rightArm: ['mixamorigRightArm', 'RightArm'],
  leftForeArm: ['mixamorigLeftForeArm', 'LeftForeArm'],
  rightForeArm: ['mixamorigRightForeArm', 'RightForeArm'],
  leftHand: ['mixamorigLeftHand', 'LeftHand'],
  rightHand: ['mixamorigRightHand', 'RightHand'],
  leftFoot: ['mixamorigLeftFoot', 'LeftFoot'],
  rightFoot: ['mixamorigRightFoot', 'RightFoot'],
};

/**
 * Lock Hips X and Z translation tracks to frame-0 values so every Mixamo clip plays
 * strictly in place while keeping vertical (Y) bob/jump/fall motion intact.
 */
export function lockHipsXZToFrameZero(clip) {
  if (!clip || !clip.tracks) return clip;
  for (const track of clip.tracks) {
    if (track.name.toLowerCase().includes('hips') && track.name.endsWith('.position')) {
      const values = track.values;
      if (values && values.length >= 3) {
        const x0 = values[0];
        const z0 = values[2];
        for (let i = 0; i < values.length; i += 3) {
          values[i] = x0;
          values[i + 2] = z0;
        }
      }
    }
  }
  return clip;
}

/**
 * Dispose duplicate FBX scene meshes, geometries, materials, and textures immediately
 * after extracting its AnimationClip so GPU & heap memory stay lean.
 */
function disposeFbxObject(root) {
  if (!root) return;
  const disposedGeoms = new Set();
  const disposedMats = new Set();
  const disposedTexs = new Set();

  root.traverse((obj) => {
    if (obj.isMesh) {
      if (obj.geometry && !disposedGeoms.has(obj.geometry)) {
        disposedGeoms.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || disposedMats.has(mat)) continue;
        disposedMats.add(mat);
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap', 'bumpMap', 'specularMap']) {
          const tex = mat[key];
          if (tex && tex.isTexture && !disposedTexs.has(tex)) {
            disposedTexs.add(tex);
            tex.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}

function loadFbx(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

/**
 * Fast optimized loader: loads ONE character model GLB (mesh + skeleton + 2K WebP textures)
 * and ONE compact AnimationClip JSON bundle (parsed via THREE.AnimationClip.parse).
 */
async function loadCharacterGlbBundle(gltfLoader, prefix, moves, tracker) {
  const modelUrl = `./assets/chars/${prefix}_model.glb`;
  const clipsUrl = `./assets/chars/${prefix}_clips.json`;
  const upper = prefix.toUpperCase();

  const [gltf, clipsJson] = await Promise.all([
    loadWithProgress(gltfLoader, modelUrl, tracker, `${prefix}_model`, `Loading ${upper} model...`),
    fetchJsonWithProgress(clipsUrl, tracker, `${prefix}_clips`, `Loading ${upper} animations...`),
  ]);

  const baseModel = gltf.scene;
  baseModel.updateMatrixWorld(true);

  const clips = {};
  for (const move of moves) {
    const rawClip = clipsJson[move];
    if (!rawClip) {
      console.warn(`[characterLoader] Missing clip "${move}" in ${clipsUrl}`);
      continue;
    }
    const parsed = THREE.AnimationClip.parse(rawClip);
    parsed.name = move;
    clips[move] = lockHipsXZToFrameZero(parsed);
  }

  baseModel.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(baseModel);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  return {
    baseFbx: baseModel,
    clips,
    rawBox,
    rawHeight: Math.max(1e-3, rawSize.y),
    source: 'glb',
  };
}

/**
 * Automatic FBX fallback loader if optimized GLB/JSON files are unavailable.
 */
async function loadCharacterBundle(loader, prefix, moves, onStep) {
  const baseUrl = `./assets/chars/${prefix}/${prefix}_fighting_idle.fbx`;
  const baseFbx = await loadFbx(loader, baseUrl);
  baseFbx.updateMatrixWorld(true);

  const clips = {};
  if (baseFbx.animations && baseFbx.animations.length > 0) {
    const idleClip = baseFbx.animations[0].clone();
    idleClip.name = 'fighting_idle';
    clips.fighting_idle = lockHipsXZToFrameZero(idleClip);
  }
  if (onStep) onStep();

  const remaining = moves.filter((m) => m !== 'fighting_idle');
  const CONCURRENCY = 4;
  for (let i = 0; i < remaining.length; i += CONCURRENCY) {
    const batch = remaining.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (move) => {
        const url = `./assets/chars/${prefix}/${prefix}_${move}.fbx`;
        try {
          const clipFbx = await loadFbx(loader, url);
          if (clipFbx.animations && clipFbx.animations.length > 0) {
            const clip = clipFbx.animations[0].clone();
            clip.name = move;
            clips[move] = lockHipsXZToFrameZero(clip);
          } else {
            console.warn(`[characterLoader] No animation clip found in ${url}`);
          }
          disposeFbxObject(clipFbx);
        } catch (err) {
          console.warn(`[characterLoader] Failed to load clip ${url}:`, err);
        } finally {
          if (onStep) onStep();
        }
      })
    );
  }

  baseFbx.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(baseFbx);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);

  return {
    baseFbx,
    clips,
    rawBox,
    rawHeight: Math.max(1e-3, rawSize.y),
    source: 'fbx',
  };
}

/**
 * Find standard Mixamo bones on a character hierarchy without ever renaming bones.
 */
function findCharacterBones(root) {
  const byName = new Map();
  root.traverse((obj) => {
    if (obj.isBone || obj.name) {
      if (!byName.has(obj.name)) byName.set(obj.name, obj);
    }
  });

  const bones = {};
  for (const [key, candidates] of Object.entries(BONE_LOOKUP)) {
    let found = null;
    for (const c of candidates) {
      if (byName.has(c)) {
        found = byName.get(c);
        break;
      }
    }
    if (!found) {
      const lowerKey = candidates[candidates.length - 1].toLowerCase();
      for (const [name, obj] of byName.entries()) {
        if (obj.isBone && name.toLowerCase().includes(lowerKey)) {
          found = obj;
          break;
        }
      }
    }
    bones[key] = found;
  }
  return bones;
}

/**
 * Reset FBX diffuse multiplier (#cccccc) to pure white before cel-shading so embedded 4K
 * base-color textures remain bright and vivid in daytime sunlight.
 */
function preparePreservedMaterials(root) {
  root.traverse((child) => {
    if (!child.isMesh) return;
    child.frustumCulled = false;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      if (!mat) continue;
      if (mat.color) mat.color.setHex(0xffffff);
      if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
    }
  });
}

/**
 * Non-destructive glowing golden-orange Blazing Gauntlet aura + Sunrise Finale eye overlay
 * attached directly to ASHA's anatomical right forearm/hand and head bones.
 * Note: ASHA's raw Tripo mesh faces -Z, so we rotate her inner model by Math.PI;
 * her sculpted anatomical right gauntlet arm is on Mixamo's +X chain (leftForeArm/leftHand).
 */
function attachAshaGear(bones) {
  const attachments = {
    gauntletMaterials: [],
    gauntletMeshes: [],
    sunriseEyesGroup: null,
    setGauntletPower(power = 1.0) {
      const intensity = THREE.MathUtils.clamp(power, 0.55, 1.45);
      for (const m of this.gauntletMaterials) {
        if (m.userData.baseColor) {
          m.color.copy(m.userData.baseColor).multiplyScalar(intensity);
        }
        if (m.userData.baseOpacity !== undefined) {
          m.opacity = Math.min(0.75, m.userData.baseOpacity * (0.8 + intensity * 0.15));
        }
      }
    },
    setSunriseEyes(active) {
      if (this.sunriseEyesGroup) {
        this.sunriseEyesGroup.visible = Boolean(active);
      }
    },
  };

  const gauntletForeArm = bones.leftForeArm || bones.rightForeArm;
  const gauntletHand = bones.leftHand || bones.rightHand;

  // Sleek golden-orange emissive aura shell around anatomical right forearm (cm bone space)
  if (gauntletForeArm) {
    const auraMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.55, 0.85, 0.14),
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    auraMat.userData.baseColor = new THREE.Color(1.55, 0.85, 0.14);
    auraMat.userData.baseOpacity = 0.36;
    auraMat.userData.skipCel = true;

    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.85, 1.18, 0.28),
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    coreMat.userData.baseColor = new THREE.Color(1.85, 1.18, 0.28);
    coreMat.userData.baseOpacity = 0.32;
    coreMat.userData.skipCel = true;

    // Tapered glowing sleeve hugging the sculpted gauntlet
    const sleeveGeom = new THREE.CylinderGeometry(5.3, 4.6, 18.5, 14, 1, true);
    const sleeveMesh = new THREE.Mesh(sleeveGeom, auraMat);
    sleeveMesh.name = 'asha_gauntlet_sleeve';
    sleeveMesh.position.set(0, 10.2, 0);
    sleeveMesh.userData.skipCel = true;
    gauntletForeArm.add(sleeveMesh);

    // Crisp golden energy band near wrist
    const cuffGeom = new THREE.TorusGeometry(5.5, 0.65, 8, 18);
    const cuffMesh = new THREE.Mesh(cuffGeom, coreMat);
    cuffMesh.name = 'asha_gauntlet_cuff';
    cuffMesh.rotation.x = Math.PI * 0.5;
    cuffMesh.position.set(0, 15.2, 0);
    cuffMesh.userData.skipCel = true;
    gauntletForeArm.add(cuffMesh);

    attachments.gauntletMaterials.push(auraMat, coreMat);
    attachments.gauntletMeshes.push(sleeveMesh, cuffMesh);
  }

  // Sleek blazing fist aura shell on anatomical right hand (never bulbous or white-washed)
  if (gauntletHand) {
    const fistMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.55, 0.85, 0.14),
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    fistMat.userData.baseColor = new THREE.Color(1.55, 0.85, 0.14);
    fistMat.userData.baseOpacity = 0.38;
    fistMat.userData.skipCel = true;

    const fistGeom = new THREE.SphereGeometry(4.6, 14, 12);
    fistGeom.scale(0.90, 1.18, 0.86);
    const fistMesh = new THREE.Mesh(fistGeom, fistMat);
    fistMesh.name = 'asha_gauntlet_fist';
    fistMesh.position.set(0, 5.4, 0);
    fistMesh.userData.skipCel = true;
    gauntletHand.add(fistMesh);

    attachments.gauntletMaterials.push(fistMat);
    attachments.gauntletMeshes.push(fistMesh);
  }

  // Optional glowing yellow eye overlay on Head bone (raw mesh faces -Z), toggled during Sunrise Finale!
  if (bones.head) {
    const eyeGroup = new THREE.Group();
    eyeGroup.name = 'asha_sunrise_eyes';
    eyeGroup.visible = false;
    eyeGroup.userData.skipCel = true;

    const eyeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.4, 2.0, 0.35),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    eyeMat.userData.skipCel = true;

    const eyeGeom = new THREE.SphereGeometry(1.4, 10, 8);
    eyeGeom.scale(1.3, 0.68, 0.45);

    const leftEye = new THREE.Mesh(eyeGeom, eyeMat);
    leftEye.position.set(3.2, 11.4, -10.4);
    leftEye.userData.skipCel = true;

    const rightEye = new THREE.Mesh(eyeGeom, eyeMat);
    rightEye.position.set(-3.2, 11.4, -10.4);
    rightEye.userData.skipCel = true;

    eyeGroup.add(leftEye, rightEye);
    bones.head.add(eyeGroup);
    attachments.sunriseEyesGroup = eyeGroup;
  }

  return attachments;
}

/**
 * Non-destructive neon-green chest reactor & sleek arm energy accents parented to VEX's
 * Spine2 and arm bones so they glow crisply without white-washing his 4K dark armor or fur mane.
 */
function attachVexGear(bones) {
  const glowMaterials = [];

  const coreGreen = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.45, 1.45, 0.16),
    side: THREE.DoubleSide,
  });
  coreGreen.userData.baseColor = new THREE.Color(0.45, 1.45, 0.16);
  coreGreen.userData.skipCel = true;

  const haloGreen = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.20, 1.05, 0.10),
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  haloGreen.userData.baseColor = new THREE.Color(0.20, 1.05, 0.10);
  haloGreen.userData.skipCel = true;

  const knuckleGreen = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.22, 1.05, 0.12),
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  knuckleGreen.userData.baseColor = new THREE.Color(0.22, 1.05, 0.12);
  knuckleGreen.userData.skipCel = true;

  glowMaterials.push(coreGreen, haloGreen, knuckleGreen);

  // Crisp circular chest reactor + compact jagged energy fins on Spine2 front chest (-Z in raw Tripo mesh)
  if (bones.spine2) {
    const reactor = new THREE.Group();
    reactor.name = 'vex_chest_reactor';
    reactor.position.set(0, 4.5, -20.2);
    reactor.rotation.y = Math.PI;
    reactor.userData.skipCel = true;

    const disc = new THREE.Mesh(new THREE.CircleGeometry(8.2, 20), coreGreen);
    disc.userData.skipCel = true;
    reactor.add(disc);

    const outerRing = new THREE.Mesh(new THREE.RingGeometry(8.6, 11.4, 16), haloGreen);
    outerRing.position.z = 0.3;
    outerRing.userData.skipCel = true;
    reactor.add(outerRing);

    const spikeGeom = new THREE.ConeGeometry(1.8, 5.4, 4);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const spike = new THREE.Mesh(spikeGeom, haloGreen);
      spike.position.set(Math.cos(ang) * 10.8, Math.sin(ang) * 10.8, 0.35);
      spike.rotation.z = ang - Math.PI * 0.5;
      spike.userData.skipCel = true;
      reactor.add(spike);
    }

    bones.spine2.add(reactor);
  }

  // Sleek neon-green forearm bracer bands & subtle knuckle accents
  for (const armKey of ['leftForeArm', 'rightForeArm']) {
    const bone = bones[armKey];
    if (!bone) continue;
    const band1 = new THREE.Mesh(new THREE.TorusGeometry(8.8, 0.65, 8, 16), coreGreen);
    band1.rotation.x = Math.PI * 0.5;
    band1.position.set(0, 12.5, 0);
    band1.userData.skipCel = true;
    bone.add(band1);

    const band2 = new THREE.Mesh(new THREE.TorusGeometry(8.2, 0.6, 8, 16), haloGreen);
    band2.rotation.x = Math.PI * 0.5;
    band2.position.set(0, 22.0, 0);
    band2.userData.skipCel = true;
    bone.add(band2);
  }

  for (const handKey of ['leftHand', 'rightHand']) {
    const bone = bones[handKey];
    if (!bone) continue;
    const knuckle = new THREE.Mesh(new THREE.SphereGeometry(3.6, 10, 8), knuckleGreen);
    knuckle.position.set(0, 7.2, 0);
    knuckle.userData.skipCel = true;
    bone.add(knuckle);
  }

  return {
    glowMaterials,
    setVexGlowIntensity(mult = 1.0) {
      const m = THREE.MathUtils.clamp(mult, 0.6, 1.5);
      for (const mat of glowMaterials) {
        mat.color.copy(mat.userData.baseColor).multiplyScalar(m);
      }
    },
  };
}

/**
 * Paint clean cel-shaded street-thug vertex colors onto a cloned geometry (never touching
 * ASHA's original geometry or textures!) so the 3 bulky thugs read unmistakably as heavy
 * rooftop thugs in dark vests, red/white undershirts, and dark grey pants.
 */
function paintThugVertexColors(geometry, variant = 0) {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const pos = geometry.getAttribute('position');
  const minY = box.min.y;
  const height = Math.max(1e-3, box.max.y - box.min.y);
  const halfW = Math.max(1e-3, Math.max(Math.abs(box.min.x), Math.abs(box.max.x)));

  const palettes = [
    // Thug 0 (Blade Thug): Vibrant red/maroon vest + light warm undershirt + medium slate-brown trousers
    {
      skin: new THREE.Color(0xf4c19a),
      hair: new THREE.Color(0x4a3b34),
      vest: new THREE.Color(0xb8363e),
      shirt: new THREE.Color(0xf0d6ba),
      pants: new THREE.Color(0x5e5a64),
      boots: new THREE.Color(0x433b38),
      wrap: new THREE.Color(0x826d5c),
      tankTop: false,
    },
    // Thug 1 (Pipe Thug): Crisp white tank top + exposed warm arms + dark grey trousers
    {
      skin: new THREE.Color(0xedb68e),
      hair: new THREE.Color(0x5b4434),
      vest: new THREE.Color(0xf5f1e6),
      shirt: new THREE.Color(0xf8f5ee),
      pants: new THREE.Color(0x4d5464),
      boots: new THREE.Color(0x3a3e48),
      wrap: new THREE.Color(0xc94949),
      tankTop: true,
    },
    // Thug 2 (Brawler): Bright grey/olive jacket + light shirt + warm brown-grey pants
    {
      skin: new THREE.Color(0xeab086),
      hair: new THREE.Color(0x463c38),
      vest: new THREE.Color(0x748266),
      shirt: new THREE.Color(0xe6dfd2),
      pants: new THREE.Color(0x686058),
      boots: new THREE.Color(0x423a35),
      wrap: new THREE.Color(0xf4ecdc),
      tankTop: false,
    },
  ];

  const p = palettes[variant % palettes.length];
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = (y - minY) / height;
    const ax = Math.abs(x) / halfW;

    let col;
    if (ny >= 0.83) {
      // Head: cap/hair on crown & back, warm sunlit skin on face
      if (ny >= 0.915 || z < -2.4) col = p.hair;
      else col = p.skin;
    } else if (ny >= 0.54) {
      // Upper body & arms
      if (ax > 0.27) {
        if (p.tankTop) {
          // Pipe thug wears a sleeveless white tank top -> full visible warm arms + wrist wraps
          col = (ax > 0.62 && ax < 0.72) ? p.wrap : p.skin;
        } else {
          // Upper sleeve matches jacket/shirt, forearm skin, wrist wrap
          if (ax < 0.43) col = variant === 2 ? p.vest : p.shirt;
          else if (ax > 0.62 && ax < 0.72) col = p.wrap;
          else col = p.skin;
        }
      } else {
        // Torso: open vest/jacket revealing undershirt, or clean white tank top
        if (ax < 0.11 && Math.abs(z) > 1.2 && ny < 0.80) col = p.shirt;
        else if (ny >= 0.77 && ax < 0.14) col = p.skin;
        else col = p.vest;
      }
    } else if (ny >= 0.115) {
      // Trousers + belt line
      if (ny > 0.515) col = p.boots;
      else col = p.pants;
    } else {
      col = p.boots;
    }

    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Helper to create a cel-shaded accessory mesh with crisp outline.
 */
function makeCelPart(geom, colorHex, outlineThickness = 0.006, outlineColor = 0x3a2a30) {
  const mat = createCelMaterial(null, {
    preserveTextures: false,
    color: colorHex,
    steps: 3,
    rimIntensity: 0.22,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.skipCel = true;
  const outline = createOutlineMesh(mesh, outlineThickness, outlineColor);
  if (outline) mesh.add(outline);
  return mesh;
}

/**
 * Attach bulky thug silhouette gear (beanie/shades, distinct variant vest/tank shoulders) and
 * variant-specific weapon to right hand bone:
 *   variant 0 = stylized broad sword (red/maroon vest)
 *   variant 1 = heavy metal pipe (white tank top)
 *   variant 2 = bare-handed brawler (grey/olive jacket + taped fists)
 */
function attachThugGear(bones, variant = 0) {
  const weaponTypes = ['sword', 'pipe', 'barehanded'];
  const weaponType = weaponTypes[variant % weaponTypes.length];

  // Headgear: variant-colored cap/beanie + shades (brighter so head never reads as black blob)
  if (bones.head) {
    const capColors = [0x6e2b32, 0x4c566a, 0x56614e];
    const cap = makeCelPart(
      new THREE.SphereGeometry(11.6, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      capColors[variant % capColors.length],
      0.0055,
      0x3a2a30
    );
    cap.scale.set(1.02, 0.92, 1.08);
    cap.position.set(0, 14.5, -0.5);
    bones.head.add(cap);

    const visor = makeCelPart(new THREE.BoxGeometry(14.5, 3.2, 4.0), 0x32394a, 0.0045, 0x3a2a30);
    visor.position.set(0, 11.2, 9.6);
    bones.head.add(visor);
  }

  // Broad muscular upper torso matching each variant's distinct daytime outfit
  if (bones.spine2) {
    const torsoColors = [0xb0353d, 0xf2eee3, 0x707e63];
    const collar = makeCelPart(
      new THREE.CylinderGeometry(16.5, 19.5, 16.0, 12),
      torsoColors[variant % torsoColors.length],
      0.006,
      0x3a2a30
    );
    collar.scale.set(1.22, 1.0, 0.72);
    collar.position.set(0, 4.5, 0.5);
    bones.spine2.add(collar);
  }

  // Right-hand weapon (in Mixamo RightHand local space, +X points forward out of the thumb side!)
  if (bones.rightHand) {
    if (weaponType === 'sword') {
      const sword = new THREE.Group();
      sword.name = 'thug_broad_sword';
      sword.position.set(0, 6.5, 1.8);

      // Wrapped handle
      const handle = makeCelPart(new THREE.CylinderGeometry(1.8, 2.0, 18, 8), 0x3b2820, 0.006);
      handle.rotation.z = Math.PI * 0.5;
      handle.position.set(-2, 0, 0);
      sword.add(handle);

      // Pommel
      const pommel = makeCelPart(new THREE.SphereGeometry(2.8, 8, 8), 0xc79b42, 0.006);
      pommel.position.set(-12, 0, 0);
      sword.add(pommel);

      // Crossguard
      const guard = makeCelPart(new THREE.BoxGeometry(3.2, 15.5, 4.2), 0xd4a446, 0.006);
      guard.position.set(8.5, 0, 0);
      sword.add(guard);

      // Broad stylized steel blade
      const blade = makeCelPart(new THREE.BoxGeometry(66, 7.6, 1.8), 0xd5dde8, 0.007);
      blade.position.set(42.5, 0, 0);
      sword.add(blade);

      // Tapered tip
      const tip = makeCelPart(new THREE.ConeGeometry(4.4, 14, 4), 0xe6eef8, 0.007);
      tip.rotation.z = -Math.PI * 0.5;
      tip.scale.set(1.0, 1.0, 0.35);
      tip.position.set(82, 0, 0);
      sword.add(tip);

      bones.rightHand.add(sword);
    } else if (weaponType === 'pipe') {
      const pipe = new THREE.Group();
      pipe.name = 'thug_metal_pipe';
      pipe.position.set(0, 6.5, 1.8);

      // Main heavy steel pipe
      const shaft = makeCelPart(new THREE.CylinderGeometry(2.8, 2.8, 84, 10), 0x7e8a99, 0.007);
      shaft.rotation.z = Math.PI * 0.5;
      shaft.position.set(30, 0, 0);
      pipe.add(shaft);

      // Grip tape wrap
      const grip = makeCelPart(new THREE.CylinderGeometry(3.2, 3.2, 18, 10), 0x262930, 0.006);
      grip.rotation.z = Math.PI * 0.5;
      grip.position.set(-1, 0, 0);
      pipe.add(grip);

      // Flanged elbow coupler at striking end
      const flange = makeCelPart(new THREE.CylinderGeometry(4.4, 4.4, 8, 10), 0x525b66, 0.007);
      flange.rotation.z = Math.PI * 0.5;
      flange.position.set(70, 0, 0);
      pipe.add(flange);

      const elbow = makeCelPart(new THREE.CylinderGeometry(3.3, 3.3, 14, 10), 0x677280, 0.007);
      elbow.position.set(73, 6.5, 0);
      pipe.add(elbow);

      bones.rightHand.add(pipe);
    } else {
      // Bare-handed brawler: heavy white knuckle tape wraps on both hands
      const rWrap = makeCelPart(new THREE.BoxGeometry(9.5, 10.5, 7.5), 0xe8e0d0, 0.006);
      rWrap.position.set(0, 6.5, 0);
      bones.rightHand.add(rWrap);
      if (bones.leftHand) {
        const lWrap = makeCelPart(new THREE.BoxGeometry(9.5, 10.5, 7.5), 0xe8e0d0, 0.006);
        lWrap.position.set(0, 6.5, 0);
        bones.leftHand.add(lWrap);
      }
    }
  }

  return { weaponType };
}

/**
 * Fallback procedural stylized placeholder if Mixamo FBXs fail to load (never attempts rigging).
 */
function createFallbackCharacter(role, targetHeight, colorHex) {
  console.warn(`[characterLoader] Using stylized fallback character for ${role}`);
  const wrapper = new THREE.Group();
  wrapper.name = `fallback_${role}`;

  const modelRoot = new THREE.Group();
  const bodyH = targetHeight * 0.44;
  const legH = targetHeight * 0.40;
  const headR = targetHeight * 0.11;

  const body = makeCelPart(new THREE.CapsuleGeometry(targetHeight * 0.14, bodyH * 0.5, 6, 12), colorHex);
  body.position.y = legH + bodyH * 0.5;
  modelRoot.add(body);

  const head = makeCelPart(new THREE.SphereGeometry(headR, 12, 10), 0xf0c8a8);
  head.position.y = legH + bodyH + headR * 0.85;
  modelRoot.add(head);

  const rHand = new THREE.Object3D();
  rHand.position.set(-targetHeight * 0.25, legH + bodyH * 0.65, targetHeight * 0.22);
  modelRoot.add(rHand);
  const lHand = new THREE.Object3D();
  lHand.position.set(targetHeight * 0.25, legH + bodyH * 0.65, targetHeight * 0.22);
  modelRoot.add(lHand);
  const rFoot = new THREE.Object3D();
  rFoot.position.set(-targetHeight * 0.12, 0.15, targetHeight * 0.15);
  modelRoot.add(rFoot);
  const lFoot = new THREE.Object3D();
  lFoot.position.set(targetHeight * 0.12, 0.15, targetHeight * 0.15);
  modelRoot.add(lFoot);

  wrapper.add(modelRoot);

  return {
    role,
    root: wrapper,
    modelRoot,
    clips: {},
    bones: {
      hips: body,
      spine2: body,
      head,
      rightHand: rHand,
      leftHand: lHand,
      rightFoot: rFoot,
      leftFoot: lFoot,
    },
    height: targetHeight,
    attachments: {
      setGauntletPower() {},
      setSunriseEyes() {},
      setVexGlowIntensity() {},
    },
    isFallback: true,
  };
}

/**
 * Load ASHA and VEX Mixamo rigged & animated character assets.
 * Primary path: compact `<char>_model.glb` (2K WebP textures, untouched Mixamo skeleton)
 * + `<char>_clips.json` (parsed via THREE.AnimationClip.parse).
 * Automatic fallback: original Mixamo FBXs via FBXLoader if GLB loading fails.
 */
export async function loadCharacterAssets(onProgressOrTracker) {
  const isTracker = !!(onProgressOrTracker && typeof onProgressOrTracker.update === 'function');
  const tracker = isTracker ? onProgressOrTracker : null;
  const onProgress = !isTracker && typeof onProgressOrTracker === 'function' ? onProgressOrTracker : null;

  const gltfLoader = new GLTFLoader();
  const fbxLoader = new FBXLoader();
  const totalSteps = ASHA_MOVES.length + VEX_MOVES.length;
  let completedSteps = 0;

  const bumpProgress = (label) => {
    completedSteps++;
    if (onProgress) {
      onProgress(Math.min(1, completedSteps / totalSteps), label);
    }
  };

  async function loadWithFallback(prefix, moves) {
    try {
      const bundle = await loadCharacterGlbBundle(gltfLoader, prefix, moves, tracker);
      if (onProgress) {
        completedSteps += moves.length;
        onProgress(Math.min(1, completedSteps / totalSteps), `Loaded ${prefix.toUpperCase()}!`);
      }
      return bundle;
    } catch (glbErr) {
      console.warn(`[characterLoader] GLB load failed for ${prefix}, falling back to FBXLoader:`, glbErr);
      try {
        return await loadCharacterBundle(fbxLoader, prefix, moves, () =>
          bumpProgress(`Loading ${prefix.toUpperCase()} FBX fallback...`)
        );
      } catch (fbxErr) {
        console.warn(`[characterLoader] FBX fallback also failed for ${prefix}:`, fbxErr);
        return null;
      }
    }
  }

  const [ashaBundle, vexBundle] = await Promise.all([
    loadWithFallback('asha', ASHA_MOVES),
    loadWithFallback('vex', VEX_MOVES),
  ]);

  // Optional static GLB fallback reference (never re-rigged)
  const tryStaticGlbFallback = async (role, targetHeight, colorHex) => {
    try {
      const gltfLoader = new GLTFLoader();
      const glbUrl = role === 'vex' ? './assets/vex_static.glb' : './assets/asha_static.glb';
      await gltfLoader.loadAsync(glbUrl);
    } catch {
      // Expected if no static GLB exists; fall back to stylized placeholder
    }
    return createFallbackCharacter(role, targetHeight, colorHex);
  };

  /**
   * Create ASHA instance (~1.75m tall, 4K embedded textures preserved + cel-shading +
   * Blazing Gauntlet glow + toggleable Sunrise Finale glowing eyes).
   */
  function createAshaInstance() {
    if (!ashaBundle) {
      return createFallbackCharacter('asha', 1.75, 0xff6b8b);
    }

    const cloned = SkeletonUtils.clone(ashaBundle.baseFbx);
    preparePreservedMaterials(cloned);

    // Apply Genshin/ZZZ cel-shading while preserving 4K diffuse + subtle normal map
    applyCelShading(cloned, {
      preserveTextures: true,
      steps: 3,
      normalScale: 0.35,
      outline: true,
      outlineThickness: 0.008,
      outlineColor: 0x1a1e2e,
      rimColor: 0xfff0d4,
      rimIntensity: 0.26,
      castShadow: true,
      receiveShadow: true,
    });

    // Ground feet cleanly at y=0, orient face forward (+Z wrapper space; raw Tripo mesh faces -Z),
    // and scale once on wrapper to 1.75m
    const targetHeight = 1.75;
    const scaleFactor = targetHeight / ashaBundle.rawHeight; // ~0.01
    cloned.position.set(0, -ashaBundle.rawBox.min.y, 0);
    cloned.rotation.y = Math.PI;

    const wrapper = new THREE.Group();
    wrapper.name = 'fighter_asha';
    const scaleGroup = new THREE.Group();
    scaleGroup.name = 'asha_scale_root';
    scaleGroup.scale.setScalar(scaleFactor);
    scaleGroup.add(cloned);
    wrapper.add(scaleGroup);

    const bones = findCharacterBones(cloned);
    const attachments = attachAshaGear(bones);

    return {
      role: 'asha',
      root: wrapper,
      modelRoot: cloned,
      clips: ashaBundle.clips,
      bones,
      height: targetHeight,
      attachments,
      isFallback: false,
    };
  }

  /**
   * Create a bulky rooftop Thug instance cloned from ASHA's Mixamo skeleton so it plays
   * ASHA's exact 14 animation clips with distinct bulky proportions, street-thug outfit
   * materials (ASHA's textures untouched!), and hand weapon (0=sword, 1=metal pipe, 2=bare-handed).
   */
  function createThugInstance(variant = 0) {
    const heights = [1.98, 2.04, 1.96];
    const targetHeight = heights[variant % heights.length];

    if (!ashaBundle) {
      return createFallbackCharacter('thug', targetHeight, 0x3b4254);
    }

    const cloned = SkeletonUtils.clone(ashaBundle.baseFbx);

    // Replace cloned mesh's geometry/material with painted street-thug cel material
    // (ASHA's original geometry and 4K texture remain 100% untouched!)
    const skinnedMeshes = [];
    cloned.traverse((child) => {
      if (child.isSkinnedMesh && !child.userData?.isOutline) {
        skinnedMeshes.push(child);
      }
    });

    for (const child of skinnedMeshes) {
      child.frustumCulled = false;

      const thugGeom = child.geometry.clone();
      paintThugVertexColors(thugGeom, variant);
      child.geometry = thugGeom;

      const thugMat = createCelMaterial(null, {
        preserveTextures: false,
        color: 0xffffff,
        steps: 3,
        rimColor: 0xdbeeff,
        rimIntensity: 0.2,
      });
      thugMat.vertexColors = true;
      thugMat.needsUpdate = true;

      child.material = thugMat;
      child.castShadow = true;
      child.receiveShadow = true;

      const outline = createOutlineMesh(child, 0.006, 0x3a2a30);
      if (outline) child.add(outline);
    }

    // Bulky & tall non-uniform scale on wrapper (taller + significantly broader X/Z)
    const scaleY = targetHeight / ashaBundle.rawHeight;
    const widthMult = variant === 1 ? 1.28 : 1.23;
    const depthMult = variant === 1 ? 1.24 : 1.20;
    cloned.position.set(0, -ashaBundle.rawBox.min.y, 0);

    const wrapper = new THREE.Group();
    wrapper.name = `fighter_thug_${variant}`;
    const scaleGroup = new THREE.Group();
    scaleGroup.name = `thug_${variant}_scale_root`;
    scaleGroup.scale.set(scaleY * widthMult, scaleY, scaleY * depthMult);
    scaleGroup.add(cloned);
    wrapper.add(scaleGroup);

    const bones = findCharacterBones(cloned);
    const attachments = attachThugGear(bones, variant);

    return {
      role: 'thug',
      variant,
      root: wrapper,
      modelRoot: cloned,
      clips: ashaBundle.clips, // Thugs use ASHA's rigged skeleton -> ASHA's clips only!
      bones,
      height: targetHeight,
      attachments,
      isFallback: false,
    };
  }

  /**
   * Create massive VEX Boss instance (~3.2m tall, ~1.83x ASHA, 4K embedded textures
   * preserved + cel-shading + glowing neon-green chest reactor & arm accents).
   * Strictly plays ONLY VEX's 15 clips (34 bones with thumbs).
   */
  function createVexInstance() {
    const targetHeight = 3.20;
    if (!vexBundle) {
      return createFallbackCharacter('vex', targetHeight, 0x2b362b);
    }

    const cloned = SkeletonUtils.clone(vexBundle.baseFbx);
    preparePreservedMaterials(cloned);

    applyCelShading(cloned, {
      preserveTextures: true,
      steps: 3,
      normalScale: 0.35,
      outline: true,
      outlineThickness: 0.011,
      outlineColor: 0x12181c,
      rimColor: 0x8dff7a,
      rimIntensity: 0.28,
      castShadow: true,
      receiveShadow: true,
    });

    const scaleFactor = targetHeight / vexBundle.rawHeight; // ~0.0183
    cloned.position.set(0, -vexBundle.rawBox.min.y, 0);
    cloned.rotation.y = Math.PI;

    const wrapper = new THREE.Group();
    wrapper.name = 'fighter_vex';
    const scaleGroup = new THREE.Group();
    scaleGroup.name = 'vex_scale_root';
    scaleGroup.scale.setScalar(scaleFactor);
    scaleGroup.add(cloned);
    wrapper.add(scaleGroup);

    const bones = findCharacterBones(cloned);
    const attachments = attachVexGear(bones);

    return {
      role: 'vex',
      root: wrapper,
      modelRoot: cloned,
      clips: vexBundle.clips, // Strictly VEX's own 15 clips!
      bones,
      height: targetHeight,
      attachments,
      isFallback: false,
    };
  }

  return {
    createAshaInstance,
    createThugInstance,
    createVexInstance,
    tryStaticGlbFallback,
    ashaClips: ashaBundle ? ashaBundle.clips : {},
    vexClips: vexBundle ? vexBundle.clips : {},
  };
}
