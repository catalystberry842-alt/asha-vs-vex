import * as THREE from 'three';

const LOOP_CLIPS = new Set(['fighting_idle', 'running']);

export const ATTACK_MOVES = {
  cross_punch: {
    clip: 'cross_punch',
    timeScale: 1.35,
    duration: 0.72,
    cancelWindow: [0.32, 0.68],
    lungeSpeed: 5.0,
    superArmor: null,
    hits: [
      {
        start: 0.16,
        end: 0.40,
        bone: 'rightHand',
        radius: 0.92,
        damage: 11,
        knockback: 2.8,
        liftY: 0,
        hitstop: 0.045,
        shake: 0.18,
        heavy: false,
        fireStyle: 'slash',
        fireRadius: 1.25,
      },
    ],
  },
  punch_combo: {
    clip: 'punch_combo',
    timeScale: 1.30,
    duration: 1.18,
    cancelWindow: [0.46, 0.72], // 40–60% cancel window
    lungeSpeed: 5.5,
    superArmor: null,
    hits: [
      {
        start: 0.14,
        end: 0.32,
        bone: 'leftHand',
        radius: 0.95,
        damage: 9,
        knockback: 2.0,
        liftY: 0,
        hitstop: 0.045,
        shake: 0.16,
        heavy: false,
        fireStyle: 'slash',
        fireRadius: 1.3,
      },
      {
        start: 0.42,
        end: 0.62,
        bone: 'rightHand',
        radius: 0.98,
        damage: 11,
        knockback: 2.5,
        liftY: 0,
        hitstop: 0.045,
        shake: 0.22,
        heavy: false,
        fireStyle: 'slash',
        fireRadius: 1.45,
      },
      {
        start: 0.74,
        end: 0.98,
        bone: 'rightHand',
        radius: 1.12,
        damage: 18,
        knockback: 7.2,
        liftY: 2.4,
        hitstop: 0.095,
        shake: 0.45,
        heavy: true,
        finisher: true,
        fireStyle: 'arc',
        fireRadius: 1.85,
      },
    ],
  },
  hook_punch: {
    clip: 'hook_punch',
    timeScale: 1.25,
    duration: 0.94,
    cancelWindow: [0.66, 0.90],
    lungeSpeed: 6.2,
    superArmor: [0.10, 0.68], // Super-armour during windup + active heavy strike!
    hits: [
      {
        start: 0.30,
        end: 0.58,
        bone: 'rightHand',
        radius: 1.28,
        damage: 26,
        knockback: 9.2,
        liftY: 3.2,
        hitstop: 0.095,
        shake: 0.62,
        heavy: true,
        gauntlet: true,
        fireStyle: 'gauntlet',
        fireRadius: 2.1,
      },
    ],
  },
  mma_kick: {
    clip: 'mma_kick',
    timeScale: 1.30,
    duration: 0.78,
    cancelWindow: [0.45, 0.74],
    lungeSpeed: 5.4,
    superArmor: null,
    hits: [
      {
        start: 0.22,
        end: 0.50,
        bone: 'rightFoot',
        radius: 1.15,
        damage: 16,
        knockback: 5.5,
        liftY: 1.8,
        hitstop: 0.055,
        shake: 0.30,
        heavy: false,
        fireStyle: 'ring',
        fireRadius: 1.65,
      },
    ],
  },
  launcher_kick: {
    clip: 'mma_kick',
    timeScale: 1.40,
    duration: 0.74,
    cancelWindow: [0.38, 0.70],
    lungeSpeed: 6.8,
    superArmor: null,
    hits: [
      {
        start: 0.18,
        end: 0.46,
        bone: 'rightFoot',
        radius: 1.25,
        damage: 18,
        knockback: 2.2,
        liftY: 11.4, // Sends thug soaring high into the air!
        hitstop: 0.095,
        shake: 0.45,
        heavy: true,
        launcher: true,
        fireStyle: 'launcher',
        fireRadius: 1.9,
      },
    ],
  },
  flying_kick: {
    clip: 'flying_kick',
    timeScale: 1.35,
    duration: 0.62,
    cancelWindow: [0.34, 0.58],
    lungeSpeed: 7.5,
    superArmor: null,
    airborneMove: true,
    hits: [
      {
        start: 0.12,
        end: 0.48,
        bone: 'rightFoot',
        radius: 1.25,
        damage: 17,
        knockback: 3.4,
        liftY: 5.8, // Keeps juggled enemy suspended high!
        hitstop: 0.065,
        shake: 0.38,
        heavy: true,
        airJuggle: true,
        fireStyle: 'ring',
        fireRadius: 1.75,
      },
    ],
  },
  dive_slam: {
    clip: 'flying_kick',
    timeScale: 1.15,
    duration: 1.6, // Ends on ground impact!
    cancelWindow: null,
    lungeSpeed: 5.5,
    superArmor: [0.0, 1.6],
    airborneMove: true,
    diveSlam: true,
    hits: [
      {
        start: 0.08,
        end: 1.5,
        bone: 'rightFoot',
        radius: 1.35,
        damage: 22,
        knockback: 4.0,
        liftY: -12.0,
        hitstop: 0.06,
        shake: 0.35,
        heavy: true,
        fireStyle: 'ring',
        fireRadius: 1.8,
      },
    ],
  },
  hurricane_kick: {
    clip: 'hurricane_kick',
    timeScale: 1.25,
    duration: 1.15,
    cancelWindow: null,
    lungeSpeed: 4.0,
    superArmor: [0.0, 1.15],
    hits: [
      {
        start: 0.16,
        end: 0.44,
        bone: 'rightFoot',
        radius: 1.85,
        damage: 16,
        knockback: 4.5,
        liftY: 3.5,
        hitstop: 0.055,
        shake: 0.35,
        heavy: true,
        fireStyle: 'ring',
        fireRadius: 2.4,
      },
      {
        start: 0.50,
        end: 0.85,
        bone: 'leftFoot',
        radius: 2.05,
        damage: 24,
        knockback: 8.5,
        liftY: 4.5,
        hitstop: 0.11,
        shake: 0.58,
        heavy: true,
        finisher: true,
        fireStyle: 'ring',
        fireRadius: 2.8,
      },
    ],
  },
};

const _tmpVec = new THREE.Vector3();
const _tmpBonePos = new THREE.Vector3();

function shortestAngleDelta(from, to) {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

export class Fighter {
  constructor(instanceData, options = {}) {
    this.id = options.id || instanceData.role || 'fighter';
    this.name = options.name || this.id.toUpperCase();
    this.role = instanceData.role || options.role || 'asha'; // 'asha' | 'thug' | 'vex'
    this.team = options.team || (this.role === 'asha' ? 'player' : 'enemy');
    this.variant = instanceData.variant ?? options.variant ?? 0;

    this.root = instanceData.root;
    this.group = this.root; // Alias used by cinematics.js & vfx.js
    this.modelRoot = instanceData.modelRoot;
    this.clips = instanceData.clips || {};
    this.bones = instanceData.bones || {};
    this.attachments = instanceData.attachments || {};
    this.height = instanceData.height || (this.role === 'vex' ? 3.2 : 1.75);
    this.isFallback = Boolean(instanceData.isFallback);
    this.phase = 1; // Boss phase indicator synced by AI for HUD

    // Cache outline child meshes once for zero-allocation distance culling (> 25 m on thugs)
    this._outlineMeshes = [];
    this._outlinesVisible = true;
    if (this.root) {
      this.root.traverse((obj) => {
        if (obj.userData && obj.userData.isOutline) {
          this._outlineMeshes.push(obj);
        }
      });
    }

    // Dimensions & movement tuning
    this.radius = options.radius ?? (this.role === 'vex' ? 1.05 : this.role === 'thug' ? 0.62 : 0.45);
    this.reachScale = options.reachScale ?? (this.role === 'vex' ? 1.55 : this.role === 'thug' ? 1.12 : 1.0);
    this.damageScale = options.damageScale ?? (this.role === 'vex' ? 1.35 : this.role === 'thug' ? 0.62 : 1.0);
    this.walkSpeed = options.walkSpeed ?? (this.role === 'vex' ? 3.4 : this.role === 'thug' ? 3.1 : 3.8);
    this.runSpeed = options.runSpeed ?? (this.role === 'vex' ? 6.2 : this.role === 'thug' ? 5.2 : 7.0);
    this.sprintSpeed = options.sprintSpeed ?? (this.role === 'asha' ? 10.6 : 8.5);
    this.jumpSpeed = options.jumpSpeed ?? 9.6;

    // Health
    this.maxHp = options.maxHp ?? (this.role === 'vex' ? 520 : this.role === 'thug' ? 115 : 150);
    this.hp = this.maxHp;

    // AnimationMixer bound to modelRoot (so Mixamo bone tracks target directly)
    this.mixer = new THREE.AnimationMixer(this.modelRoot);
    this.actions = {};
    for (const [name, clip] of Object.entries(this.clips)) {
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (LOOP_CLIPS.has(name)) {
        action.setLoop(THREE.LoopRepeat, Infinity);
      } else {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions[name] = action;
    }

    // Transform & physics state
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.velY = 0;
    this.yaw = 0; // 0 = facing +Z (Mixamo default)
    this.targetYaw = 0;
    this.grounded = true;
    this.groundY = 0;

    // Action & combat state machine
    this.state = 'idle'; // idle | move | jump | dodge | attack | block | hit | ko | taunt | roar | rush
    this.currentAnim = null;
    this.stateTimer = 0;
    this.currentMove = null;
    this.moveSpec = null;
    this.hitSets = []; // Per-hit-window Set of target IDs already struck
    this.vfxEmittedHits = new Set();

    // Defensive / movement flags
    this.blocking = false;
    this.blockHoldTimer = 0;
    this.blockTimeSincePress = 999; // Used for 0.22s timed PARRY window!
    this.invulnTimer = 0;
    this.dodgeDir = new THREE.Vector3(0, 0, 1);
    this.dodgeAfterimageAccum = 0;
    this.justDodgedTimer = 0; // Enables Dodge -> RMB Launcher Kick!
    this.sprintLean = 0;

    // Stagger, air-juggle, & hit-jitter state
    this.hitStunDuration = 0.42;
    this.launched = false;
    this.airJuggleTimer = 0;
    this.airStallTimer = 0;
    this.airAttacksUsed = 0;
    this.diveSlamActive = false;
    this.diveSlamJustLanded = false;
    this.hitJitterTimer = 0;
    this.hitJitterOffset = new THREE.Vector3();

    // Telegraph & AI hooks
    this.telegraphTimer = 0;
    this.telegraphType = null; // 'normal' | 'heavy' | 'unblockable'
    this.active = true;
    this.visible = true;
    this.stepTimer = 0;
    this.fallbackBobTime = 0;

    // Events emitted on update for combat/VFX/audio consumption
    this.pendingEvents = [];

    this.playClip('fighting_idle', 0, 1.0);
  }

  get isAlive() {
    return this.hp > 0 && this.state !== 'ko';
  }

  setOutlinesVisible(visible) {
    const v = Boolean(visible);
    if (this._outlinesVisible === v) return;
    this._outlinesVisible = v;
    for (let i = 0; i < this._outlineMeshes.length; i++) {
      this._outlineMeshes[i].visible = v;
    }
  }

  get alive() {
    return this.isAlive;
  }

  setGlowingEyes(active) {
    this.attachments?.setSunriseEyes?.(Boolean(active));
  }

  get isKO() {
    return this.state === 'ko' || this.hp <= 0;
  }

  get isAttacking() {
    return this.state === 'attack';
  }

  get isDodging() {
    return this.state === 'dodge';
  }

  get isInvulnerable() {
    return this.invulnTimer > 0 || this.state === 'ko';
  }

  get hasSuperArmor() {
    if (this.state === 'roar' || this.state === 'rush') return true;
    if (this.state === 'attack' && this.moveSpec && this.moveSpec.superArmor) {
      const [s, e] = this.moveSpec.superArmor;
      return this.stateTimer >= s && this.stateTimer <= e;
    }
    return false;
  }

  setVisible(vis) {
    this.visible = Boolean(vis);
    this.root.visible = this.visible;
  }

  setPosition(x, y, z) {
    this.position.set(x, y, z);
    this.root.position.copy(this.position);
  }

  setYaw(yaw, immediate = false) {
    this.targetYaw = yaw;
    if (immediate) {
      this.yaw = yaw;
      this.root.rotation.y = yaw;
    }
  }

  facePoint(point, immediate = false) {
    const dx = point.x - this.position.x;
    const dz = point.z - this.position.z;
    if (dx * dx + dz * dz > 1e-4) {
      this.setYaw(Math.atan2(dx, dz), immediate);
    }
  }

  getForward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  getBoneWorldPosition(boneKey, out = new THREE.Vector3()) {
    const bone = this.bones[boneKey];
    if (bone) {
      this.root.updateMatrixWorld(true);
      return bone.getWorldPosition(out);
    }
    // Clean fallback relative to character center
    out.copy(this.position);
    if (boneKey === 'head') out.y += this.height * 0.9;
    else if (boneKey === 'rightFoot' || boneKey === 'leftFoot') out.y += this.height * 0.25;
    else out.y += this.height * 0.62;
    return out;
  }

  getHeadWorldPosition(out = new THREE.Vector3()) {
    if (this.bones.head) {
      this.getBoneWorldPosition('head', out);
      out.y += this.role === 'vex' ? 0.58 : 0.34;
      return out;
    }
    return out.set(this.position.x, this.position.y + this.height + 0.22, this.position.z);
  }

  /**
   * Smoothly crossfade to a named Mixamo clip in 0.10–0.15s (never pops).
   * Accepts either (name, fadeSec, timeScale, forceRestart) or (name, { fade, timeScale, force }).
   */
  playClip(name, fadeSec = 0.12, timeScale = 1.0, forceRestart = false) {
    if (fadeSec && typeof fadeSec === 'object') {
      const opts = fadeSec;
      fadeSec = opts.fade ?? opts.fadeSec ?? 0.12;
      timeScale = opts.timeScale ?? 1.0;
      forceRestart = Boolean(opts.force ?? opts.forceRestart);
    }
    const next = this.actions[name];
    if (!next) return;

    const prev = this.currentAnim ? this.actions[this.currentAnim] : null;
    if (prev === next && LOOP_CLIPS.has(name) && !forceRestart) {
      next.paused = false;
      next.timeScale = timeScale;
      return;
    }

    next.reset();
    next.enabled = true;
    next.paused = false;
    next.setEffectiveWeight(1);
    next.timeScale = timeScale;
    next.play();

    if (prev && prev !== next) {
      if (fadeSec > 0) {
        prev.crossFadeTo(next, fadeSec, false);
      } else {
        prev.stop();
      }
    }
    this.currentAnim = name;
  }

  canMove() {
    return this.state === 'idle' || this.state === 'move' || this.state === 'jump';
  }

  canStartAttack(moveName) {
    if (this.isKO || this.state === 'hit' || this.state === 'roar' || this.state === 'rush') return false;
    if (this.state === 'idle' || this.state === 'move' || this.state === 'block' || this.state === 'taunt') {
      return true;
    }
    if (this.state === 'jump') {
      return moveName === 'flying_kick' || moveName === 'dive_slam';
    }
    if (this.state === 'dodge') {
      // Allow responsive dodge-cancel into launcher kick or counter punch!
      return this.stateTimer >= 0.18 && (moveName === 'launcher_kick' || moveName === 'cross_punch' || moveName === 'mma_kick');
    }
    if (this.state === 'attack' && this.moveSpec) {
      if (moveName === 'dive_slam' && !this.grounded && this.currentMove !== 'dive_slam') return true;
      if (moveName === 'hurricane_kick' && this.currentMove !== 'hurricane_kick') return true;
      if (this.moveSpec.cancelWindow) {
        const [cStart, cEnd] = this.moveSpec.cancelWindow;
        if (this.stateTimer >= cStart && this.stateTimer <= cEnd) {
          // Allow chaining cross_punch -> punch_combo, or combos -> launcher/heavy/flying_kick
          if (this.currentMove === 'cross_punch' && (moveName === 'punch_combo' || moveName === 'mma_kick' || moveName === 'launcher_kick' || moveName === 'hook_punch')) {
            return true;
          }
          if (this.currentMove === 'punch_combo' && (moveName === 'launcher_kick' || moveName === 'hook_punch' || moveName === 'mma_kick')) {
            return true;
          }
          if (this.currentMove === 'flying_kick' && !this.grounded && this.airAttacksUsed < 3 && (moveName === 'flying_kick' || moveName === 'dive_slam')) {
            return true;
          }
        }
      }
    }
    return false;
  }

  startAttack(moveName, targetDir = null, lungeBoost = 0) {
    const spec = ATTACK_MOVES[moveName];
    if (!spec) return false;
    if (!this.canStartAttack(moveName)) return false;

    this.state = 'attack';
    this.currentMove = moveName;
    this.moveSpec = spec;
    this.stateTimer = 0;
    this.blocking = false;
    this.hitSets = spec.hits.map(() => new Set());
    this.vfxEmittedHits.clear();
    this.diveSlamActive = Boolean(spec.diveSlam);
    this.diveSlamJustLanded = false;

    if (targetDir && targetDir.lengthSq() > 1e-4) {
      this.setYaw(Math.atan2(targetDir.x, targetDir.z), false);
    }

    const fwd = this.getForward(_tmpVec);
    if (moveName === 'dive_slam') {
      this.velY = -22.5;
      this.velocity.x = fwd.x * 5.0;
      this.velocity.z = fwd.z * 5.0;
      this.airStallTimer = 0;
    } else if (moveName === 'flying_kick') {
      this.airAttacksUsed++;
      this.airStallTimer = 0.34;
      this.velY = Math.max(this.velY, 2.8);
      const speed = spec.lungeSpeed + lungeBoost;
      this.velocity.x = fwd.x * speed;
      this.velocity.z = fwd.z * speed;
    } else {
      const speed = spec.lungeSpeed + lungeBoost;
      this.velocity.x = fwd.x * speed;
      this.velocity.z = fwd.z * speed;
    }

    if (moveName === 'hurricane_kick') {
      this.invulnTimer = Math.max(this.invulnTimer, spec.duration);
    }

    this.playClip(spec.clip, 0.10, spec.timeScale, true);
    this.pendingEvents.push({ type: 'attack_start', move: moveName });
    return true;
  }

  startJump(boostVelY = null, horizontalLeap = null) {
    if (this.isKO || this.state === 'hit' || this.state === 'roar' || this.state === 'rush') return false;
    if (!this.grounded && !boostVelY) return false;

    this.grounded = false;
    this.velY = boostVelY !== null ? boostVelY : this.jumpSpeed;
    this.state = 'jump';
    this.stateTimer = 0;
    this.currentMove = null;
    this.moveSpec = null;
    this.blocking = false;
    this.airAttacksUsed = 0;
    this.diveSlamActive = false;

    if (horizontalLeap) {
      this.velocity.x = horizontalLeap.x;
      this.velocity.z = horizontalLeap.z;
    }

    this.playClip('jump', 0.10, 1.15, true);
    this.pendingEvents.push({ type: 'jump' });
    return true;
  }

  startDodge(dirVec) {
    if (this.isKO || this.state === 'hit' || this.state === 'roar' || this.state === 'rush') return false;
    if (this.state === 'dodge' && this.stateTimer < 0.28) return false;

    const dir = dirVec && dirVec.lengthSq() > 1e-4 ? dirVec.clone().normalize() : this.getForward();
    this.dodgeDir.copy(dir);
    this.setYaw(Math.atan2(dir.x, dir.z), false);

    this.state = 'dodge';
    this.stateTimer = 0;
    this.currentMove = null;
    this.moveSpec = null;
    this.blocking = false;
    this.invulnTimer = 0.34; // Generous i-frames for Arkham/Sifu dodge feel!
    this.dodgeAfterimageAccum = 0;
    this.justDodgedTimer = 0.65;

    const dashSpeed = this.role === 'vex' ? 12.0 : 14.5;
    this.velocity.x = dir.x * dashSpeed;
    this.velocity.z = dir.z * dashSpeed;

    this.playClip('dodging', 0.08, 2.35, true);
    this.pendingEvents.push({ type: 'dodge', dir: dir.clone() });
    return true;
  }

  setBlock(active) {
    if (this.isKO || this.state === 'hit' || this.state === 'roar' || this.state === 'rush' || !this.grounded) {
      this.blocking = false;
      return;
    }

    if (active) {
      // Allow guard-cancel out of recovery or idle/move
      if (this.state === 'attack' && this.moveSpec && this.moveSpec.cancelWindow) {
        if (this.stateTimer < this.moveSpec.cancelWindow[0]) return;
      } else if (this.state === 'attack' || this.state === 'dodge') {
        return;
      }

      if (!this.blocking) {
        this.blocking = true;
        this.blockTimeSincePress = 0;
        this.blockHoldTimer = 0;
        this.state = 'block';
        this.stateTimer = 0;
        this.currentMove = null;
        this.moveSpec = null;
        this.playClip('center_block', 0.10, 1.8, true);
      }
    } else if (this.blocking) {
      this.blocking = false;
      if (this.state === 'block') {
        this.state = 'idle';
        this.stateTimer = 0;
        const blockAct = this.actions.center_block;
        if (blockAct) blockAct.paused = false;
        this.playClip('fighting_idle', 0.12, 1.0);
      }
    }
  }

  startTaunt() {
    if (this.isKO || !this.grounded) return false;
    if (this.state !== 'idle' && this.state !== 'move') return false;
    this.state = 'taunt';
    this.stateTimer = 0;
    this.blocking = false;
    this.velocity.set(0, 0, 0);
    this.playClip('taunt', 0.12, 1.0, true);
    return true;
  }

  startRoar(duration = 2.4) {
    if (this.isKO || !this.actions.mutant_roaring) return false;
    this.state = 'roar';
    this.stateTimer = 0;
    this.roarDuration = duration;
    this.blocking = false;
    this.currentMove = null;
    this.moveSpec = null;
    this.invulnTimer = Math.max(this.invulnTimer, duration * 0.7);
    this.velocity.set(0, 0, 0);
    this.playClip('mutant_roaring', 0.14, 1.35, true);
    this.pendingEvents.push({ type: 'roar' });
    return true;
  }

  /**
   * Apply locomotion intent in world space (dirVec magnitude 0..1, sprint bool).
   */
  applyMovement(dirVec, isSprinting, dt) {
    const mag = dirVec ? Math.min(1, dirVec.length()) : 0;

    if (this.state === 'idle' || this.state === 'move') {
      if (mag > 0.08) {
        const nx = dirVec.x / dirVec.length();
        const nz = dirVec.z / dirVec.length();
        const speed = isSprinting
          ? this.sprintSpeed
          : mag < 0.55
            ? this.walkSpeed
            : this.runSpeed;

        this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, nx * speed, Math.min(1, dt * 14));
        this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, nz * speed, Math.min(1, dt * 14));
        this.setYaw(Math.atan2(nx, nz), false);

        const animSpeed = isSprinting ? 1.4 : mag < 0.55 ? 0.7 : 1.0;
        this.state = 'move';
        this.playClip('running', 0.12, animSpeed);

        const targetLean = isSprinting ? 0.16 : 0.03;
        this.sprintLean = THREE.MathUtils.lerp(this.sprintLean, targetLean, Math.min(1, dt * 10));

        // Footstep rhythm
        this.stepTimer -= dt * animSpeed;
        if (this.stepTimer <= 0) {
          this.stepTimer = 0.32;
          this.pendingEvents.push({ type: 'step', sprinting: isSprinting });
        }
      } else {
        this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, 0, Math.min(1, dt * 14));
        this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, 0, Math.min(1, dt * 14));
        this.sprintLean = THREE.MathUtils.lerp(this.sprintLean, 0, Math.min(1, dt * 10));
        if (this.state === 'move') {
          this.state = 'idle';
          this.playClip('fighting_idle', 0.14, 1.0);
        }
      }
    } else if (this.state === 'jump' && mag > 0.08) {
      // Responsive air steering
      const nx = dirVec.x / dirVec.length();
      const nz = dirVec.z / dirVec.length();
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, nx * this.runSpeed * 0.85, Math.min(1, dt * 5));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, nz * this.runSpeed * 0.85, Math.min(1, dt * 5));
      this.setYaw(Math.atan2(nx, nz), false);
    } else {
      this.sprintLean = THREE.MathUtils.lerp(this.sprintLean, 0, Math.min(1, dt * 10));
    }
  }

  /**
   * Returns all currently active bone-tracked hitboxes for the current attack frame.
   */
  getActiveHitboxes() {
    if (this.state !== 'attack' || !this.moveSpec) return [];
    const active = [];
    const hits = this.moveSpec.hits;

    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (this.stateTimer >= h.start && this.stateTimer <= h.end) {
        const bonePos = this.getBoneWorldPosition(h.bone, _tmpBonePos).clone();
        active.push({
          hitIndex: i,
          move: this.currentMove,
          bonePos,
          radius: h.radius * this.reachScale,
          damage: Math.round(h.damage * this.damageScale),
          knockback: h.knockback,
          liftY: h.liftY || 0,
          hitstop: h.hitstop,
          shake: h.shake,
          heavy: Boolean(h.heavy),
          finisher: Boolean(h.finisher),
          launcher: Boolean(h.launcher),
          gauntlet: Boolean(h.gauntlet),
          airJuggle: Boolean(h.airJuggle),
          fireStyle: h.fireStyle,
          fireRadius: h.fireRadius,
          alreadyHit: this.hitSets[i],
        });
      }
    }
    return active;
  }

  /**
   * Receive an incoming hit. Handles i-frames, 0.22s timed PARRY, normal block,
   * super-armour, air launch/juggle, hit_reaction stagger, and knocked_down KO.
   */
  receiveHit({
    attacker,
    damage = 10,
    knockbackDir = new THREE.Vector3(0, 0, 1),
    knockback = 3.0,
    liftY = 0,
    heavy = false,
    launcher = false,
    airJuggle = false,
    unblockable = false,
    pierceInvuln = false,
  }) {
    if (this.isKO) return { outcome: 'ignored', damage: 0 };
    if (this.invulnTimer > 0 && !pierceInvuln) return { outcome: 'dodged', damage: 0 };

    // Timed block within 0.22s = PARRY!
    if (this.blocking && this.state === 'block' && !unblockable && this.blockTimeSincePress <= 0.22) {
      this.hitJitterTimer = 0.08;
      if (attacker) this.facePoint(attacker.position, true);
      return { outcome: 'parried', damage: 0 };
    }

    // Normal block: stays in center_block with small pushback & shake
    if (this.blocking && this.state === 'block' && !unblockable) {
      const chip = Math.max(1, Math.round(damage * 0.15));
      this.hp = Math.max(1, this.hp - chip);
      this.velocity.x += knockbackDir.x * knockback * 0.4;
      this.velocity.z += knockbackDir.z * knockback * 0.4;
      this.hitJitterTimer = 0.12;
      if (attacker) this.facePoint(attacker.position, false);
      return { outcome: 'blocked', damage: chip };
    }

    // Apply damage
    const finalDmg = Math.max(1, Math.round(damage));
    this.hp = Math.max(0, this.hp - finalDmg);
    this.hitJitterTimer = heavy ? 0.16 : 0.10;
    this.telegraphTimer = 0;
    this.telegraphType = null;

    // KO!
    if (this.hp <= 0) {
      this.state = 'ko';
      this.stateTimer = 0;
      this.blocking = false;
      this.currentMove = null;
      this.moveSpec = null;
      this.launched = false;
      this.diveSlamActive = false;
      this.velocity.x = knockbackDir.x * Math.max(5.5, knockback);
      this.velocity.z = knockbackDir.z * Math.max(5.5, knockback);
      if (liftY > 0 || !this.grounded) {
        this.velY = Math.max(this.velY, Math.min(7.5, liftY * 0.65));
        this.grounded = false;
      }
      this.playClip('knocked_down', 0.10, 1.05, true);
      return { outcome: 'ko', damage: finalDmg };
    }

    // Super-armour absorbs stagger (still takes damage & jitter!)
    if (this.hasSuperArmor && !launcher) {
      this.velocity.x += knockbackDir.x * knockback * 0.2;
      this.velocity.z += knockbackDir.z * knockback * 0.2;
      return { outcome: 'armored', damage: finalDmg };
    }

    // Interrupt into hit_reaction (and launch into air if launcher / air-juggle!)
    this.state = 'hit';
    this.stateTimer = 0;
    this.blocking = false;
    this.currentMove = null;
    this.moveSpec = null;
    this.diveSlamActive = false;
    this.hitStunDuration = heavy ? 0.54 : 0.38;

    const resist = this.role === 'vex' ? 0.35 : 1.0;
    this.velocity.x = knockbackDir.x * knockback * resist;
    this.velocity.z = knockbackDir.z * knockback * resist;

    if (launcher && this.role !== 'vex') {
      this.grounded = false;
      this.velY = liftY;
      this.launched = true;
      this.airJuggleTimer = 2.4;
      this.hitStunDuration = 1.6;
    } else if (airJuggle && !this.grounded && this.role !== 'vex') {
      this.velY = Math.max(this.velY, liftY);
      this.launched = true;
      this.airJuggleTimer = 1.6;
      this.hitStunDuration = 1.2;
    } else if (liftY > 0.5 && this.role !== 'vex') {
      this.grounded = false;
      this.velY = Math.max(this.velY, liftY * resist);
    }

    if (attacker) this.facePoint(attacker.position, true);
    this.playClip('hit_reaction', 0.08, 1.55, true);
    return { outcome: 'hit', damage: finalDmg };
  }

  /**
   * Long counter-stagger when parried by ASHA!
   */
  applyParryStagger(duration = 1.15) {
    if (this.isKO) return;
    this.state = 'hit';
    this.stateTimer = 0;
    this.blocking = false;
    this.currentMove = null;
    this.moveSpec = null;
    this.telegraphTimer = 0;
    this.telegraphType = null;
    this.hitStunDuration = duration;
    this.hitJitterTimer = 0.18;
    const back = this.getForward(_tmpVec).multiplyScalar(-4.5);
    this.velocity.x = back.x;
    this.velocity.z = back.z;
    this.playClip('hit_reaction', 0.08, 1.15, true);
  }

  /**
   * Advance timers, animation mixer, gravity/juggle physics, and ground/world collision.
   */
  update(dt, world, allowAnimUpdate = true) {
    this.pendingEvents.length = 0;
    this.diveSlamJustLanded = false;

    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    if (this.justDodgedTimer > 0) this.justDodgedTimer = Math.max(0, this.justDodgedTimer - dt);
    if (this.telegraphTimer > 0) this.telegraphTimer = Math.max(0, this.telegraphTimer - dt);
    if (this.airStallTimer > 0) this.airStallTimer = Math.max(0, this.airStallTimer - dt);
    if (this.airJuggleTimer > 0) this.airJuggleTimer = Math.max(0, this.airJuggleTimer - dt);

    // Hit-jitter visual vibration (runs even during hit-stop if called separately!)
    if (this.hitJitterTimer > 0) {
      this.hitJitterTimer = Math.max(0, this.hitJitterTimer - dt);
      const amp = (this.hitJitterTimer / 0.16) * 0.075;
      this.hitJitterOffset.set((Math.random() - 0.5) * amp, 0, (Math.random() - 0.5) * amp);
    } else {
      this.hitJitterOffset.set(0, 0, 0);
    }

    if (this.blocking) {
      this.blockTimeSincePress += dt;
      this.blockHoldTimer += dt;
      // Hold guard pose cleanly once center_block reaches raised guard (~0.28s into clip)
      const blockAct = this.actions.center_block;
      if (blockAct && blockAct.time >= 0.30 && !blockAct.paused) {
        blockAct.paused = true;
      }
    }

    this.stateTimer += dt;

    // State transitions & friction
    if (this.state === 'dodge') {
      this.dodgeAfterimageAccum += dt;
      if (this.dodgeAfterimageAccum >= 0.065) {
        this.dodgeAfterimageAccum = 0;
        this.pendingEvents.push({ type: 'dodge_afterimage' });
      }
      const drag = Math.exp(-5.5 * dt);
      this.velocity.x *= drag;
      this.velocity.z *= drag;
      if (this.stateTimer >= 0.36) {
        this.state = this.grounded ? 'idle' : 'jump';
        this.stateTimer = 0;
        this.playClip(this.grounded ? 'fighting_idle' : 'jump', 0.12, 1.0);
      }
    } else if (this.state === 'attack' && this.moveSpec) {
      if (!this.diveSlamActive) {
        const drag = Math.exp(-7.2 * dt);
        this.velocity.x *= drag;
        this.velocity.z *= drag;
      }
      // Emit VFX cue once per attack hit window start
      for (let i = 0; i < this.moveSpec.hits.length; i++) {
        const h = this.moveSpec.hits[i];
        if (!this.vfxEmittedHits.has(i) && this.stateTimer >= h.start) {
          this.vfxEmittedHits.add(i);
          this.pendingEvents.push({
            type: 'swing_vfx',
            move: this.currentMove,
            hit: h,
            bonePos: this.getBoneWorldPosition(h.bone, new THREE.Vector3()),
          });
        }
      }
      if (!this.diveSlamActive && this.stateTimer >= this.moveSpec.duration) {
        this.currentMove = null;
        this.moveSpec = null;
        this.state = this.grounded ? 'idle' : 'jump';
        this.stateTimer = 0;
        this.playClip(this.grounded ? 'fighting_idle' : 'jump', 0.12, 1.0);
      }
    } else if (this.state === 'hit') {
      const drag = Math.exp(-6.0 * dt);
      this.velocity.x *= drag;
      this.velocity.z *= drag;
      if (this.grounded && this.stateTimer >= this.hitStunDuration) {
        this.launched = false;
        this.state = 'idle';
        this.stateTimer = 0;
        this.playClip('fighting_idle', 0.12, 1.0);
      }
    } else if (this.state === 'taunt') {
      if (this.stateTimer >= 1.45) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.playClip('fighting_idle', 0.14, 1.0);
      }
    } else if (this.state === 'roar') {
      if (this.stateTimer >= (this.roarDuration || 2.4)) {
        this.state = 'idle';
        this.stateTimer = 0;
        this.playClip('fighting_idle', 0.15, 1.0);
      }
    } else if (this.state === 'block') {
      const drag = Math.exp(-10.0 * dt);
      this.velocity.x *= drag;
      this.velocity.z *= drag;
    } else if (this.state === 'ko') {
      const drag = Math.exp(-5.0 * dt);
      this.velocity.x *= drag;
      this.velocity.z *= drag;
    }

    // Horizontal position integration
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // World boundary / obstacle constraint
    if (world && typeof world.constrainPosition === 'function') {
      world.constrainPosition(this.position, this.radius);
    }

    // Ground height & vertical gravity / air-juggle suspension
    const targetGround = world && typeof world.getGroundHeight === 'function'
      ? world.getGroundHeight(this.position.x, this.position.z)
      : 0;
    this.groundY = targetGround;

    if (!this.grounded || this.position.y > targetGround + 0.04) {
      let gravity = 25.0;
      if (this.airStallTimer > 0) {
        gravity = 4.5; // Crisp anime mid-air attack hang time!
      } else if (this.launched && this.velY < 2.0 && this.airJuggleTimer > 0) {
        gravity = 11.5; // Slower descent for launched thugs so ASHA can air-juggle cleanly!
      } else if (this.diveSlamActive) {
        gravity = 45.0;
      }

      this.velY -= gravity * dt;
      this.position.y += this.velY * dt;

      if (this.position.y <= targetGround) {
        this.position.y = targetGround;
        const impactVel = Math.abs(this.velY);
        this.velY = 0;
        this.grounded = true;
        this.launched = false;
        this.airAttacksUsed = 0;

        if (this.diveSlamActive) {
          this.diveSlamActive = false;
          this.diveSlamJustLanded = true;
          this.currentMove = null;
          this.moveSpec = null;
          this.velocity.set(0, 0, 0);
          this.state = 'idle';
          this.stateTimer = 0;
          this.playClip('fighting_idle', 0.12, 1.0);
          this.pendingEvents.push({ type: 'dive_slam_impact', pos: this.position.clone() });
        } else if (this.state === 'jump') {
          this.state = 'idle';
          this.stateTimer = 0;
          this.playClip('fighting_idle', 0.12, 1.0);
          if (impactVel > 4.0) {
            this.pendingEvents.push({ type: 'land', impactVel });
          }
        }
      }
    } else {
      this.position.y = targetGround;
      this.velY = 0;
      this.grounded = true;
    }

    // Smooth yaw turn
    const dyaw = shortestAngleDelta(this.yaw, this.targetYaw);
    this.yaw += dyaw * Math.min(1, dt * 16);

    // Sync Three.js wrapper Group
    this.root.position.set(
      this.position.x + this.hitJitterOffset.x,
      this.position.y,
      this.position.z + this.hitJitterOffset.z
    );
    this.root.rotation.y = this.yaw;
    this.root.rotation.x = this.diveSlamActive ? 0.42 : this.sprintLean;

    // Subtle pulsing on ASHA gauntlet or fallback procedural bob
    if (this.isFallback) {
      this.fallbackBobTime += dt * (this.state === 'move' ? 10 : 3);
      this.modelRoot.position.y = Math.sin(this.fallbackBobTime) * 0.04;
    }

    if (allowAnimUpdate) {
      this.mixer.update(dt);
    }
  }

  /**
   * Reset fighter cleanly for full restart without reloading assets.
   */
  reset(pos, yaw = 0) {
    this.hp = this.maxHp;
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.velY = 0;
    this.grounded = true;
    this.groundY = pos.y;
    this.setYaw(yaw, true);

    this.state = 'idle';
    this.stateTimer = 0;
    this.currentMove = null;
    this.moveSpec = null;
    this.hitSets = [];
    this.vfxEmittedHits.clear();
    this.blocking = false;
    this.blockHoldTimer = 0;
    this.blockTimeSincePress = 999;
    this.invulnTimer = 0;
    this.justDodgedTimer = 0;
    this.launched = false;
    this.airJuggleTimer = 0;
    this.airStallTimer = 0;
    this.airAttacksUsed = 0;
    this.diveSlamActive = false;
    this.diveSlamJustLanded = false;
    this.hitJitterTimer = 0;
    this.telegraphTimer = 0;
    this.telegraphType = null;
    this.sprintLean = 0;
    this.pendingEvents.length = 0;

    if (this.attachments.setSunriseEyes) this.attachments.setSunriseEyes(false);
    if (this.attachments.setGauntletPower) this.attachments.setGauntletPower(1.0);
    if (this.attachments.setVexGlowIntensity) this.attachments.setVexGlowIntensity(1.0);

    const blockAct = this.actions.center_block;
    if (blockAct) blockAct.paused = false;

    this.playClip('fighting_idle', 0.05, 1.0, true);
    this.root.position.copy(this.position);
    this.root.rotation.set(0, this.yaw, 0);
  }
}
