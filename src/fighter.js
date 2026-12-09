import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import {
  weldAndComputeNormals,
  createFighterToonMaterial,
  createOutlineMaterial,
  paintFighterVertices,
} from './toon.js';

export const MOVE_NAMES = [
  'idle', 'walk_fwd', 'walk_back',
  'jab', 'kick', 'combo', 'special',
  'block', 'hit', 'ko',
];

// Measured contact moments (clip seconds) and playback speeds from spec
export const ATTACK_SPECS = {
  jab: {
    speed: 3.0,
    contacts: [0.50],
    damage: [6],
    reach: 1.3,
    hitstop: 0.075,
    shake: 0.05,
    pushback: 0.4,
    heavy: false,
    endAtClipSec: 1.05, // snappy arcade recovery
  },
  kick: {
    speed: 2.4,
    contacts: [0.60],
    damage: [9],
    reach: 1.5,
    hitstop: 0.075,
    shake: 0.05,
    pushback: 0.45,
    heavy: false,
    endAtClipSec: 1.18,
  },
  combo: {
    speed: 2.0,
    contacts: [0.35, 0.75, 1.13],
    damage: [5, 5, 5],
    reach: 1.4,
    hitstop: 0.075,
    finisherHitstop: 0.090,
    shake: 0.05,
    finisherShake: 0.09,
    pushback: 0.25,
    finisherPushback: 0.75,
    heavy: false,
    endAtClipSec: 1.65,
  },
  special: {
    speed: 1.6,
    contacts: [1.23],
    damage: [18], // VEX overrides to 20
    reach: 2.4,
    hitstop: 0.090,
    shake: 0.12,
    pushback: 0.9,
    heavy: true,
    endAtClipSec: 1.85,
  },
};

export const CROSSFADES = {
  idle: 0.12,
  walk_fwd: 0.12,
  walk_back: 0.12,
  jab: 0.05,
  kick: 0.05,
  combo: 0.05,
  special: 0.05,
  block: 0.08,
  hit: 0.04,
  ko: 0.10,
};

function stripRootMotionXZ(clip) {
  for (const tr of clip.tracks) {
    if (tr.name.includes('Hips') && tr.name.endsWith('.position')) {
      const v = tr.values;
      for (let i = 0; i < v.length; i += 3) {
        v[i] = 0;
        v[i + 2] = 0;
      }
    }
  }
  return clip;
}

function deserializeBakedClips(jsonObj) {
  const clips = {};
  for (const move of MOVE_NAMES) {
    const c = jsonObj[move];
    if (!c) continue;
    const tracks = [];
    for (const t of c.tracks) {
      if (t.type === 'quaternion') {
        tracks.push(new THREE.QuaternionKeyframeTrack(t.name, t.times, t.values));
      } else {
        tracks.push(new THREE.VectorKeyframeTrack(t.name, t.times, t.values));
      }
    }
    const clip = new THREE.AnimationClip(move, c.duration, tracks);
    clips[move] = stripRootMotionXZ(clip);
  }
  return clips;
}

async function loadClipsForFighter(who, fbxLoader) {
  // Prefer pre-baked compact JSON for fast (<2s) iPhone 13 loading; fallback to raw FBXLoader
  try {
    const res = await fetch(`./assets/${who}/clips.json`);
    if (res.ok) {
      const data = await res.json();
      const clips = deserializeBakedClips(data);
      if (MOVE_NAMES.every((m) => !!clips[m])) {
        return clips;
      }
    }
  } catch {
    // Fall through to FBXLoader
  }

  const clips = {};
  for (const move of MOVE_NAMES) {
    const fbx = await new Promise((resolve, reject) => {
      fbxLoader.load(`./assets/${who}/${move}.fbx`, resolve, undefined, reject);
    });
    const clip = fbx.animations[0].clone();
    clip.name = move;
    stripRootMotionXZ(clip);
    clips[move] = clip;
    // Dispose clip file's temporary mesh geometry/material
    fbx.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      }
    });
  }
  return clips;
}

export class Fighter {
  constructor(who, scaleHeight, rootGroup, skinnedMesh, outlineMesh, clips) {
    this.who = who; // 'asha' | 'vex'
    this.isVex = who === 'vex';
    this.scaleHeight = scaleHeight;
    this.reachScale = this.isVex ? 0.88 : 1.0;

    this.root = rootGroup;
    this.skinnedMesh = skinnedMesh;
    this.outlineMesh = outlineMesh;
    this.clips = clips;

    this.mixer = new THREE.AnimationMixer(rootGroup);
    this.actions = {};
    for (const move of MOVE_NAMES) {
      const act = this.mixer.clipAction(clips[move]);
      if (move === 'idle' || move === 'walk_fwd' || move === 'walk_back') {
        act.setLoop(THREE.LoopRepeat, Infinity);
      } else {
        act.setLoop(THREE.LoopOnce, 1);
        act.clampWhenFinished = true;
      }
      this.actions[move] = act;
    }

    // Combat & movement state
    this.hp = 100;
    this.maxHp = 100;
    this.facing = this.isVex ? -1 : 1; // +1 faces +X (rot.y = +PI/2), -1 faces -X (rot.y = -PI/2)
    this.state = 'idle'; // idle | walk_fwd | walk_back | jab | kick | combo | special | block | hit | ko
    this.currentAnim = null;
    this.stateTimer = 0;
    this.hitIndex = 0;
    this.blocking = false;
    this.comboHitCount = 0;
    this.koFallen = false;

    // Position synced with physics or arena line
    this.pos = new THREE.Vector3();
    this.velY = 0;
    this.grounded = true;
    this.lastSafe = new THREE.Vector3();

    this.playAnim('idle', 0);
  }

  getClipManifest() {
    const out = {};
    for (const m of MOVE_NAMES) {
      out[m] = +(this.clips[m]?.duration || 0).toFixed(3);
    }
    return out;
  }

  setFacing(dir) {
    this.facing = dir >= 0 ? 1 : -1;
    this.root.rotation.y = this.facing > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
  }

  syncTransform() {
    this.root.position.copy(this.pos);
  }

  playAnim(name, fadeSec = null, speed = 1.0) {
    const next = this.actions[name];
    if (!next) return;
    const dur = fadeSec !== null ? fadeSec : (CROSSFADES[name] ?? 0.1);
    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;

    if (prev === next && (name === 'idle' || name === 'walk_fwd' || name === 'walk_back')) {
      next.timeScale = speed;
      return;
    }

    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.timeScale = speed;
    next.play();

    if (prev && prev !== next) {
      if (dur > 0) prev.crossFadeTo(next, dur, false);
      else prev.stop();
    }
    this.currentAnim = name;
  }

  isAttacking() {
    return this.state === 'jab' || this.state === 'kick' || this.state === 'combo' || this.state === 'special';
  }

  canAct() {
    return this.state === 'idle' || this.state === 'walk_fwd' || this.state === 'walk_back' || this.state === 'block';
  }

  startAttack(move) {
    if (!this.canAct() && !(this.state === 'jab' && move === 'combo')) return false;
    const spec = ATTACK_SPECS[move];
    if (!spec) return false;
    this.state = move;
    this.stateTimer = 0;
    this.hitIndex = 0;
    this.blocking = false;
    this.playAnim(move, CROSSFADES[move], spec.speed);
    return true;
  }

  setBlock(active) {
    if (this.state === 'ko' || this.state === 'hit' || this.isAttacking()) {
      this.blocking = false;
      return;
    }
    if (active) {
      this.blocking = true;
      if (this.state !== 'block') {
        this.state = 'block';
        this.stateTimer = 0;
        this.playAnim('block', CROSSFADES.block, 2.5);
      }
    } else if (this.state === 'block') {
      this.blocking = false;
      this.state = 'idle';
      this.playAnim('idle', CROSSFADES.idle, 1.0);
    }
  }

  takeHit(rawDamage, pushDir, pushDist, isHeavy) {
    if (this.state === 'ko') return { blocked: false, ko: false, dmg: 0 };

    const blocked = this.blocking && this.state === 'block';
    const dmg = blocked ? Math.max(1, Math.round(rawDamage * 0.15)) : rawDamage;
    this.hp = Math.max(0, this.hp - dmg);
    this.pos.x += pushDir * (blocked ? pushDist * 0.45 : pushDist);

    if (this.hp <= 0) {
      this.state = 'ko';
      this.blocking = false;
      this.stateTimer = 0;
      this.koFallen = true;
      this.playAnim('ko', CROSSFADES.ko, 1.0);
      return { blocked, ko: true, dmg };
    }

    if (!blocked) {
      this.state = 'hit';
      this.stateTimer = 0;
      this.playAnim('hit', CROSSFADES.hit, 1.4);
    }
    return { blocked, ko: false, dmg };
  }

  resetForRound(x, facing) {
    this.hp = this.maxHp;
    this.pos.set(x, 0, 0);
    this.velY = 0;
    this.grounded = true;
    this.lastSafe.set(x, 0, 0);
    this.state = 'idle';
    this.blocking = false;
    this.stateTimer = 0;
    this.hitIndex = 0;
    this.comboHitCount = 0;
    this.koFallen = false;
    this.setFacing(facing);
    this.playAnim('idle', 0.05, 1.0);
    this.syncTransform();
  }

  /**
   * Advance combat state timers and return an attack contact event when a strike window triggers.
   */
  updateCombatState(dt) {
    this.stateTimer += dt;
    let contactEvent = null;

    if (this.isAttacking()) {
      const spec = ATTACK_SPECS[this.state];
      const clipTime = this.stateTimer * spec.speed;

      // Check contact moment(s)
      if (this.hitIndex < spec.contacts.length && clipTime >= spec.contacts[this.hitIndex]) {
        const idx = this.hitIndex;
        this.hitIndex++;
        const isFinisher = this.state === 'combo' && idx === spec.contacts.length - 1;
        let dmg = spec.damage[idx];
        if (this.state === 'special' && this.isVex) dmg = 20;

        contactEvent = {
          move: this.state,
          hitNum: idx + 1,
          isFinisher,
          damage: dmg,
          reach: spec.reach * this.reachScale,
          hitstop: isFinisher ? spec.finisherHitstop : spec.hitstop,
          shake: isFinisher ? spec.finisherShake : spec.shake,
          pushback: isFinisher ? spec.finisherPushback : spec.pushback,
          heavy: spec.heavy || isFinisher,
          isSpecial: this.state === 'special',
        };
      }

      const endWallTime = spec.endAtClipSec / spec.speed;
      if (this.stateTimer >= endWallTime) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.playAnim('idle', CROSSFADES.idle, 1.0);
      }
    } else if (this.state === 'hit') {
      // Hit plays only its first 0.6 s at 1.4x (~0.428 s wall time)
      if (this.stateTimer >= 0.6 / 1.4) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.playAnim('idle', CROSSFADES.idle, 1.0);
      }
    }

    return contactEvent;
  }

  updateMixer(dt) {
    this.mixer.update(dt);
  }
}

export async function loadFighter(who, scene, onProgress) {
  const fbxLoader = new FBXLoader();
  const modelFile = who === 'asha' ? 'fighter_rigged.fbx' : 'rival_rigged.fbx';
  const scaleHeight = who === 'asha' ? 1.75 : 1.82;

  const fbx = await new Promise((resolve, reject) => {
    fbxLoader.load(
      `./assets/${modelFile}`,
      resolve,
      (e) => {
        if (onProgress && e.total) onProgress((e.loaded / e.total) * 0.6);
      },
      reject
    );
  });

  fbx.updateMatrixWorld(true);

  let skinnedMesh = null;
  fbx.traverse((o) => {
    if (o.isSkinnedMesh && !skinnedMesh) skinnedMesh = o;
  });
  if (!skinnedMesh) throw new Error(`No SkinnedMesh in ${modelFile}`);

  // 1. Weld vertices by position & compute smooth normals
  const oldGeom = skinnedMesh.geometry;
  const weldedGeom = weldAndComputeNormals(oldGeom);
  skinnedMesh.geometry = weldedGeom;
  oldGeom.dispose();

  // 2. Paint procedural vertex colours + per-vertex HDR emissive using rest-pose world coords + dominant bone
  paintFighterVertices(skinnedMesh, who);

  // 3. Apply Arcane MeshToonMaterial (4-step gradient + aEmissive bloom support)
  if (skinnedMesh.material) {
    if (Array.isArray(skinnedMesh.material)) skinnedMesh.material.forEach((m) => m.dispose());
    else skinnedMesh.material.dispose();
  }
  skinnedMesh.material = createFighterToonMaterial();
  skinnedMesh.castShadow = false;
  skinnedMesh.receiveShadow = false;
  skinnedMesh.frustumCulled = false;

  // 4. Inverted-hull outline SkinnedMesh sharing the exact same geometry & skeleton
  const outlineMat = createOutlineMaterial();
  const outlineMesh = new THREE.SkinnedMesh(weldedGeom, outlineMat);
  outlineMesh.name = `${who}_outline`;
  outlineMesh.position.copy(skinnedMesh.position);
  outlineMesh.quaternion.copy(skinnedMesh.quaternion);
  outlineMesh.scale.copy(skinnedMesh.scale);
  outlineMesh.bind(skinnedMesh.skeleton, skinnedMesh.bindMatrix);
  outlineMesh.frustumCulled = false;
  outlineMesh.castShadow = false;
  outlineMesh.receiveShadow = false;
  skinnedMesh.parent.add(outlineMesh);

  // Wrap in scaled group (1.75m ASHA, 1.82m VEX)
  const wrapper = new THREE.Group();
  wrapper.name = `fighter_${who}`;
  fbx.scale.setScalar(scaleHeight);
  wrapper.add(fbx);
  scene.add(wrapper);

  // 5. Load all 10 clips for this fighter (never mixed between ASHA & VEX)
  const clips = await loadClipsForFighter(who, fbxLoader);
  if (onProgress) onProgress(1.0);

  return new Fighter(who, scaleHeight, wrapper, skinnedMesh, outlineMesh, clips);
}
