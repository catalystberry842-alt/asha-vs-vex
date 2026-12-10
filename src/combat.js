import * as THREE from 'three';
import { updateThugAI, updateVexAI, resetAIState } from './ai.js';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();

export class CombatSystem {
  constructor(config = {}) {
    this.player = config.player || null;
    this.thugs = config.thugs || [];
    this.vex = config.vex || null;

    this.world = config.world || null;
    this.vfx = config.vfx || null;
    this.audio = config.audio || null;
    this.hud = config.hud || null;
    this.camera = config.camera || null;
    this.post = config.post || null;

    // Encounter progression: 'street' | 'thugs' | 'vex_intro' | 'vex_boss' | 'victory' | 'defeat'
    this.phase = 'street';
    this.phaseTimer = 0;
    this.rooftopClearedDelay = 0;
    this.sunriseActive = false;

    // Hit-stop freeze frames
    this.hitStopTimer = 0;

    // Combo counter & decay
    this.comboCount = 0;
    this.comboTimer = 0;
    this.comboMaxTime = 4.2;

    // 3 blue special charge pips (0..300, 100 per pip)
    this.specialCharge = 50; // Start at half a pip so player builds Sunrise Finale in combat!
    this.maxSpecialCharge = 300;

    // Freeflow magnetism & air-juggle tracking
    this.lockedTarget = null;
    this.lastLaunchedTarget = null;
    this.launchFollowTimer = 0;
    this.lastLightTapTime = -10;
    this.elapsedTime = 0;

    // Run statistics
    this.stats = {
      time: 0,
      maxCombo: 0,
      parries: 0,
      launchers: 0,
      diveSlams: 0,
      thugsDefeated: 0,
      score: 0,
    };

    // Callbacks for main.js (victory / defeat hooks)
    this.onVictory = config.onVictory || null;
    this.onDefeat = config.onDefeat || null;
  }

  setSystems(systems = {}) {
    if (systems.world !== undefined) this.world = systems.world;
    if (systems.vfx !== undefined) this.vfx = systems.vfx;
    if (systems.audio !== undefined) this.audio = systems.audio;
    if (systems.hud !== undefined) this.hud = systems.hud;
    if (systems.camera !== undefined) this.camera = systems.camera;
    if (systems.post !== undefined) this.post = systems.post;
    if (systems.player !== undefined) this.player = systems.player;
    if (systems.thugs !== undefined) this.thugs = systems.thugs;
    if (systems.vex !== undefined) this.vex = systems.vex;
  }

  get specialPips() {
    return Math.floor(this.specialCharge / 100);
  }

  canUseSpecial() {
    return this.specialCharge >= 100 && !this.sunriseActive && this.player && this.player.isAlive;
  }

  isHitStopped() {
    return this.hitStopTimer > 0;
  }

  addSpecialCharge(amount) {
    const prevPips = this.specialPips;
    this.specialCharge = Math.min(this.maxSpecialCharge, Math.max(0, this.specialCharge + amount));
    if (this.specialPips > prevPips && this.specialPips >= 1) {
      this.hud?.showBanner?.('F — SUNRISE FINALE READY!', 2.2);
    }
  }

  addHitStop(sec) {
    this.hitStopTimer = Math.max(this.hitStopTimer, sec);
  }

  registerPlayerComboHit(points = 100) {
    this.comboCount++;
    this.comboTimer = this.comboMaxTime;
    if (this.comboCount > this.stats.maxCombo) {
      this.stats.maxCombo = this.comboCount;
    }
    this.stats.score += points + this.comboCount * 15;
    this.audio?.playComboTick?.(this.comboCount);
  }

  getActiveEnemies() {
    const list = [];
    if (this.phase === 'thugs' || this.phase === 'street') {
      for (const t of this.thugs) {
        if (t && t.visible && t.isAlive) list.push(t);
      }
    }
    if ((this.phase === 'vex_boss' || this.phase === 'vex_intro') && this.vex && this.vex.visible && this.vex.isAlive) {
      list.push(this.vex);
    }
    return list;
  }

  getAllVisibleEnemies() {
    const list = [];
    for (const t of this.thugs) {
      if (t && t.visible) list.push(t);
    }
    if (this.vex && this.vex.visible) list.push(this.vex);
    return list;
  }

  /**
   * Soft Batman Arkham / Sifu freeflow target magnetism:
   * picks best alive enemy in range weighted by input direction alignment and proximity.
   */
  findBestTarget(origin, preferDir = null, maxDist = 8.5) {
    const enemies = this.getActiveEnemies();
    if (enemies.length === 0) return null;

    // Prefer a freshly launched airborne enemy for seamless air combos!
    if (this.lastLaunchedTarget && this.lastLaunchedTarget.isAlive && !this.lastLaunchedTarget.grounded && this.launchFollowTimer > 0) {
      if (origin.distanceTo(this.lastLaunchedTarget.position) <= maxDist + 2.5) {
        return this.lastLaunchedTarget;
      }
    }

    let best = null;
    let bestScore = -Infinity;

    for (const e of enemies) {
      _v1.subVectors(e.position, origin);
      _v1.y = 0;
      const dist = _v1.length();
      if (dist > maxDist) continue;

      let score = (maxDist - dist) * 1.4;
      if (preferDir && preferDir.lengthSq() > 0.01 && dist > 0.05) {
        _v1.divideScalar(dist);
        const dot = _v1.x * preferDir.x + _v1.z * preferDir.z;
        score += dot * 5.0;
      }
      if (e === this.lockedTarget) score += 1.2;
      if (!e.grounded) score += 2.2;

      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }

    return best;
  }

  /**
   * Compute facing direction + extra magnetic lunge boost toward nearest target so
   * ASHA glides crisply between enemies during freeflow combat.
   */
  getMagnetismForAttack(preferDir) {
    const target = this.findBestTarget(this.player.position, preferDir, 7.5);
    if (!target) {
      return { target: null, dir: preferDir && preferDir.lengthSq() > 0.01 ? preferDir : null, boost: 0 };
    }
    this.lockedTarget = target;
    _dir.subVectors(target.position, this.player.position);
    _dir.y = 0;
    const dist = _dir.length();
    if (dist > 0.05) _dir.divideScalar(dist);

    const idealDist = this.player.radius + target.radius + 0.55;
    let boost = 0;
    if (dist > idealDist && dist < 5.5) {
      boost = Math.min(7.5, (dist - idealDist) * 2.6);
    }
    return { target, dir: _dir.clone(), boost };
  }

  /**
   * Reset entire encounter cleanly to the start of the Street Zone without reloading assets.
   */
  resetEncounter() {
    resetAIState();
    this.phase = 'street';
    this.phaseTimer = 0;
    this.rooftopClearedDelay = 0;
    this.sunriseActive = false;
    this.hitStopTimer = 0;
    this.comboCount = 0;
    this.comboTimer = 0;
    this.specialCharge = 50;
    this.lockedTarget = null;
    this.lastLaunchedTarget = null;
    this.launchFollowTimer = 0;
    this.elapsedTime = 0;
    this.stats = {
      time: 0,
      maxCombo: 0,
      parries: 0,
      launchers: 0,
      diveSlams: 0,
      thugsDefeated: 0,
      score: 0,
    };

    const layout = this.world?.layout || {};
    const startPos = layout.streetStart
      ? layout.streetStart.clone()
      : new THREE.Vector3(0, 0, -24);
    const startDir = layout.streetDirection || new THREE.Vector3(0, 0, 1);
    const startYaw = Math.atan2(startDir.x, startDir.z);

    if (this.player) {
      const gy = this.world?.getGroundHeight?.(startPos.x, startPos.z) ?? startPos.y;
      startPos.y = gy;
      this.player.reset(startPos, startYaw);
      this.player.setVisible(true);
    }

    // Place the 3 bulky thugs on the Rooftop Arena waiting for ASHA
    const defaultThugSpawns = [
      new THREE.Vector3(-4.2, 0, 18),
      new THREE.Vector3(4.2, 0, 19.5),
      new THREE.Vector3(0, 0, 22),
    ];
    const spawns = layout.thugSpawns && layout.thugSpawns.length >= 3 ? layout.thugSpawns : defaultThugSpawns;

    for (let i = 0; i < this.thugs.length; i++) {
      const thug = this.thugs[i];
      const sp = spawns[i % spawns.length].clone();
      sp.y = this.world?.getGroundHeight?.(sp.x, sp.z) ?? sp.y;
      thug.reset(sp, startYaw + Math.PI);
      thug.setVisible(true);
    }

    // Hide VEX until all 3 thugs are defeated!
    if (this.vex) {
      const vsp = layout.vexSpawn ? layout.vexSpawn.clone() : new THREE.Vector3(0, 0, 24);
      vsp.y = this.world?.getGroundHeight?.(vsp.x, vsp.z) ?? vsp.y;
      this.vex.reset(vsp, startYaw + Math.PI);
      this.vex.setVisible(false);
    }

    this.post?.setSpeedLines?.(0, 0xffffff);
    this.post?.setSpecialGrade?.(0);
    this.audio?.setBgmMode?.('street');
    this.hud?.showBanner?.('PROCEED TO ROOFTOP →', 3.0);
  }

  /**
   * Process desktop PC / Gamepad player actions every frame.
   */
  handlePlayerInput(input, dt) {
    const p = this.player;
    if (!p || !p.isAlive || this.sunriseActive) return;
    if (this.phase === 'vex_intro' || this.phase === 'victory' || this.phase === 'defeat') {
      p.applyMovement(null, false, dt);
      return;
    }

    const moveWorld = input.moveWorld || _v2.set(0, 0, 0);

    // 1. Special: F -> Sunrise Finale!
    if (input.special) {
      if (this.canUseSpecial()) {
        this.triggerSunriseFinale(false);
        return;
      } else {
        this.hud?.showBanner?.('BUILD 1 BLUE PIP FOR SUNRISE FINALE', 1.4);
      }
    }

    // 2. Block / Timed Parry (Q hold)
    p.setBlock(Boolean(input.block));
    if (input.block && p.blocking) {
      // Face nearest attacker while guarding
      const threat = this.findBestTarget(p.position, null, 7.0);
      if (threat) p.facePoint(threat.position, false);
    }

    // 3. Dodge Dash (Ctrl / C)
    if (input.dodge) {
      const dodgeDir = moveWorld.lengthSq() > 0.04 ? moveWorld : p.getForward();
      if (p.startDodge(dodgeDir)) {
        this.audio?.playWhoosh?.();
        // Check for perfect dodge bonus (dodging right as an enemy swings nearby!)
        for (const e of this.getActiveEnemies()) {
          if (e.isAttacking && e.position.distanceTo(p.position) < 4.5) {
            this.addSpecialCharge(22);
            this.hud?.showBanner?.('PERFECT DODGE!', 1.0);
            break;
          }
        }
        return;
      }
    }

    // 4. Jump (Space) — auto-leaps up to a launched enemy for air juggle!
    if (input.jump) {
      if (this.lastLaunchedTarget && this.lastLaunchedTarget.isAlive && !this.lastLaunchedTarget.grounded && this.launchFollowTimer > 0) {
        const tgt = this.lastLaunchedTarget;
        _dir.subVectors(tgt.position, p.position);
        const horiz = new THREE.Vector3(_dir.x, 0, _dir.z);
        const dist = horiz.length();
        if (dist > 0.1) horiz.multiplyScalar(Math.min(10.0, dist * 2.4) / dist);
        p.facePoint(tgt.position, true);
        if (p.startJump(10.8, horiz)) {
          this.audio?.playWhoosh?.();
          this.hud?.showBanner?.('AIR COMBO!', 1.2);
          return;
        }
      } else if (p.startJump()) {
        this.audio?.playWhoosh?.();
      }
    }

    // 5. Heavy Attack / Dive Slam (E)
    if (input.heavyAttack) {
      if (!p.grounded) {
        // Jump + E -> DIVE SLAM!
        const { dir } = this.getMagnetismForAttack(moveWorld);
        if (p.startAttack('dive_slam', dir, 0)) {
          this.audio?.playWhoosh?.();
          return;
        }
      } else {
        // Ground E -> Blazing Gauntlet heavy hook_punch!
        const { dir, boost } = this.getMagnetismForAttack(moveWorld);
        if (p.startAttack('hook_punch', dir, boost)) {
          this.audio?.playWhoosh?.();
          return;
        }
      }
    }

    // 6. Kick / Launcher Kick (RMB)
    if (input.kick) {
      if (!p.grounded) {
        const { dir, boost } = this.getMagnetismForAttack(moveWorld);
        if (p.startAttack('flying_kick', dir, boost)) {
          this.audio?.playWhoosh?.();
          return;
        }
      } else {
        const { dir, boost } = this.getMagnetismForAttack(moveWorld);
        // Dodge -> RMB, Sprint + RMB, or Combo -> RMB triggers LAUNCHER KICK!
        const isLauncher =
          p.justDodgedTimer > 0 ||
          input.sprint ||
          p.currentMove === 'cross_punch' ||
          p.currentMove === 'punch_combo';
        const moveName = isLauncher ? 'launcher_kick' : 'mma_kick';
        if (p.startAttack(moveName, dir, boost)) {
          this.audio?.playWhoosh?.();
          return;
        }
      }
    }

    // 7. Light Attack / 3-Hit Combo / Air Juggle (LMB)
    if (input.lightAttack) {
      if (!p.grounded) {
        const { dir, boost } = this.getMagnetismForAttack(moveWorld);
        if (p.startAttack('flying_kick', dir, boost)) {
          this.audio?.playWhoosh?.();
          return;
        }
      } else if (this.lastLaunchedTarget && this.lastLaunchedTarget.isAlive && !this.lastLaunchedTarget.grounded && this.launchFollowTimer > 0 && this.player.position.distanceTo(this.lastLaunchedTarget.position) < 6.0) {
        // Pressing LMB right after launching a thug leaps ASHA up into a flaming air kick!
        const tgt = this.lastLaunchedTarget;
        _dir.subVectors(tgt.position, p.position);
        const horiz = new THREE.Vector3(_dir.x, 0, _dir.z);
        const dist = horiz.length();
        if (dist > 0.1) horiz.multiplyScalar(Math.min(10.0, dist * 2.5) / dist);
        p.facePoint(tgt.position, true);
        p.startJump(10.6, horiz);
        p.startAttack('flying_kick', horiz, 1.0);
        this.audio?.playWhoosh?.();
        this.hud?.showBanner?.('AIR COMBO!', 1.2);
        return;
      } else {
        const { dir, boost } = this.getMagnetismForAttack(moveWorld);
        const rapidTap = (this.elapsedTime - this.lastLightTapTime) < 0.55;
        const moveName = (p.currentMove === 'cross_punch' || rapidTap) ? 'punch_combo' : 'cross_punch';
        if (p.startAttack(moveName, dir, boost)) {
          this.lastLightTapTime = this.elapsedTime;
          this.audio?.playWhoosh?.();
          return;
        }
      }
    }

    // 8. Taunt (T)
    if (input.taunt) {
      p.startTaunt();
    }

    // 9. Target Focus Toggle (Tab)
    if (input.recenter) {
      const enemies = this.getActiveEnemies();
      if (enemies.length > 0) {
        const idx = enemies.indexOf(this.lockedTarget);
        this.lockedTarget = enemies[(idx + 1) % enemies.length];
      }
    }

    // 10. Locomotion
    p.applyMovement(moveWorld, Boolean(input.sprint), dt);
  }

  /**
   * Main simulation tick called every frame. Returns `true` if hit-stop froze simulation.
   */
  update(dt) {
    this.elapsedTime += dt;
    if (this.phase !== 'victory' && this.phase !== 'defeat') {
      this.stats.time += dt;
    }

    // Combo decay
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.comboTimer = 0;
        this.comboCount = 0;
      }
    }

    if (this.launchFollowTimer > 0) {
      this.launchFollowTimer = Math.max(0, this.launchFollowTimer - dt);
    }

    // Hit-stop freeze frames: pause fighter motion & animation while keeping hit-jitter alive!
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this._updateHitJitterOnly(dt);
      return true;
    }

    // Pulse ASHA's Blazing Gauntlet aura dynamically with attacks & special charge
    if (this.player && this.player.attachments.setGauntletPower) {
      const baseGlow = 0.95 + (this.specialCharge / this.maxSpecialCharge) * 0.55;
      const attackBoost =
        this.player.currentMove === 'hook_punch' || this.player.currentMove === 'dive_slam' || this.sunriseActive
          ? 1.15
          : this.player.isAttacking
            ? 0.45
            : 0;
      const pulse = Math.sin(this.elapsedTime * 7.5) * 0.12;
      this.player.attachments.setGauntletPower(baseGlow + attackBoost + pulse);
    }

    // Update AI for active encounter phase
    if (!this.sunriseActive && this.player && this.player.isAlive) {
      if (this.phase === 'thugs') {
        updateThugAI(this.thugs, this.player, this, dt, this.world);
      } else if (this.phase === 'vex_boss' && this.vex) {
        updateVexAI(this.vex, this.player, this, dt, this.world, this.vfx, this.audio);
      }
    }

    // Update fighter animation & movement physics
    if (this.player) {
      this.player.update(dt, this.world, true);
      this._consumeFighterEvents(this.player);
    }

    for (const thug of this.thugs) {
      if (thug && thug.visible) {
        thug.update(dt, this.world, true);
        this._consumeFighterEvents(thug);
      }
    }

    if (this.vex && this.vex.visible) {
      this.vex.update(dt, this.world, true);
      this._consumeFighterEvents(this.vex);
    }

    // Prevent fighters from overlapping each other
    this._resolveFighterSeparation();

    // Resolve bone-tracked hitboxes for player vs enemies & enemies vs player
    if (!this.sunriseActive && this.phase !== 'vex_intro' && this.phase !== 'victory' && this.phase !== 'defeat') {
      this._resolveAllHitboxes();
    }

    // Encounter progression checks
    this._updateEncounterProgression(dt);

    return false;
  }

  _updateHitJitterOnly(dt) {
    const all = [this.player, ...this.thugs, this.vex];
    for (const f of all) {
      if (!f || !f.visible || f.hitJitterTimer <= 0) continue;
      f.hitJitterTimer = Math.max(0, f.hitJitterTimer - dt);
      const amp = (f.hitJitterTimer / 0.16) * 0.08;
      f.root.position.set(
        f.position.x + (Math.random() - 0.5) * amp,
        f.position.y,
        f.position.z + (Math.random() - 0.5) * amp
      );
    }
  }

  _consumeFighterEvents(fighter) {
    for (const ev of fighter.pendingEvents) {
      if (ev.type === 'step') {
        if (fighter === this.player) this.audio?.playStep?.();
      } else if (ev.type === 'dodge_afterimage') {
        this.vfx?.spawnDodgeAfterimage?.(fighter);
      } else if (ev.type === 'swing_vfx') {
        this._spawnSwingVfx(fighter, ev.move, ev.hit, ev.bonePos);
      } else if (ev.type === 'dive_slam_impact') {
        this._resolveDiveSlamImpact(fighter, ev.pos);
      } else if (ev.type === 'roar' && fighter.role === 'vex') {
        this.audio?.playVexRoar?.();
        this.vfx?.spawnVexAura?.(fighter.position, 1.5);
        this.camera?.addShake?.(0.75);
        this.world?.triggerShockwave?.(fighter.position, 18, 9.0);
      }
    }
  }

  _spawnSwingVfx(fighter, move, hit, bonePos) {
    if (fighter.team === 'player') {
      if (move === 'hook_punch') {
        const gauntletPos = fighter.role === 'asha' ? fighter.getBoneWorldPosition('leftHand') : bonePos;
        this.vfx?.spawnGauntletBurst?.(gauntletPos);
        this.vfx?.spawnFireArc?.(gauntletPos, fighter.yaw, hit.fireRadius || 2.0, 'horizontal');
      } else if (move === 'launcher_kick') {
        this.vfx?.spawnFireArc?.(bonePos, fighter.yaw, hit.fireRadius || 1.9, 'launcher');
      } else if (move === 'flying_kick') {
        this.vfx?.spawnFireArc?.(bonePos, fighter.yaw, hit.fireRadius || 1.8, 'aerial');
      } else if (move === 'hurricane_kick') {
        this.vfx?.spawnFireArc?.(bonePos, fighter.yaw, hit.fireRadius || 2.6, 'hurricane');
      } else if (move === 'mma_kick') {
        this.vfx?.spawnFireArc?.(bonePos, fighter.yaw, hit.fireRadius || 1.75, 'ring');
      } else {
        this.vfx?.spawnFireArc?.(bonePos, fighter.yaw, hit.fireRadius || 1.4, 'slash');
      }
    } else if (fighter.role === 'vex' && move === 'hook_punch') {
      // Massive VEX heavy slam spawns neon-green spikes along the ground + knocks nearby props!
      const fwd = fighter.getForward();
      const slamPos = fighter.position.clone().addScaledVector(fwd, 2.2);
      slamPos.y = this.world?.getGroundHeight?.(slamPos.x, slamPos.z) ?? fighter.position.y;
      this.vfx?.spawnVexGreenSpikes?.(slamPos, fwd);
      this.vfx?.spawnVexLandingDust?.(slamPos);
      this.world?.triggerShockwave?.(slamPos, 24, 7.5);
      this.audio?.playSlam?.();
      this.camera?.addShake?.(0.68);
    }
  }

  _resolveDiveSlamImpact(attacker, pos) {
    this.stats.diveSlams++;
    this.vfx?.spawnDiveSlamCrater?.(pos);
    this.world?.shatterRoofAt?.(pos);
    this.world?.triggerShockwave?.(pos, 28, 8.5);
    this.audio?.playSlam?.();
    this.audio?.playShatter?.();
    this.camera?.addShake?.(1.0);
    this.post?.setHitChromatic?.(0.65);
    this.addHitStop(0.14);

    // Heavy AoE damage & bounce to all enemies within 5.2m!
    const targets = attacker.team === 'player' ? this.getActiveEnemies() : [this.player];
    for (const tgt of targets) {
      if (!tgt || !tgt.isAlive) continue;
      _v1.subVectors(tgt.position, pos);
      _v1.y = 0;
      const dist = _v1.length();
      if (dist <= 5.2 + tgt.radius) {
        if (dist > 0.05) _v1.divideScalar(dist);
        else _v1.set(0, 0, 1);

        const res = tgt.receiveHit({
          attacker,
          damage: 38,
          knockbackDir: _v1,
          knockback: 10.5,
          liftY: 6.2,
          heavy: true,
          unblockable: true,
        });
        if (res.outcome === 'hit' || res.outcome === 'ko' || res.outcome === 'armored') {
          this.vfx?.spawnStarburst?.(tgt.getBoneWorldPosition('spine2'), 1.65, 0xffaa22);
          if (attacker.team === 'player') {
            this.registerPlayerComboHit(250);
            this.addSpecialCharge(35);
            if (res.outcome === 'ko' && tgt.role === 'thug') this.stats.thugsDefeated++;
          }
        }
      }
    }
  }

  _resolveFighterSeparation() {
    const active = [];
    if (this.player && this.player.isAlive) active.push(this.player);
    for (const t of this.thugs) {
      if (t && t.visible && t.isAlive) active.push(t);
    }
    if (this.vex && this.vex.visible && this.vex.isAlive) active.push(this.vex);

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i];
        const b = active[j];
        // Don't separate horizontally if one is high in the air above the other
        if (Math.abs(a.position.y - b.position.y) > 1.4) continue;

        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const distSq = dx * dx + dz * dz;
        const minDist = a.radius + b.radius;
        if (distSq > 1e-5 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const overlap = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          const aWeight = a.role === 'vex' ? 0.15 : 0.5;
          const bWeight = b.role === 'vex' ? 0.15 : 0.5;
          a.position.x -= nx * overlap * aWeight * 2;
          a.position.z -= nz * overlap * aWeight * 2;
          b.position.x += nx * overlap * bWeight * 2;
          b.position.z += nz * overlap * bWeight * 2;
        }
      }
    }
  }

  _resolveAllHitboxes() {
    const enemies = this.getActiveEnemies();

    // 1. Player attacks -> Enemies (and nearby props/crates!)
    if (this.player && this.player.isAlive && this.player.isAttacking) {
      const boxes = this.player.getActiveHitboxes();
      for (const hb of boxes) {
        // Knock/break nearby crates & barrels on player strikes!
        if (!hb.alreadyHit.has('__props__')) {
          hb.alreadyHit.add('__props__');
          this.world?.triggerShockwave?.(hb.bonePos, hb.heavy ? 14 : 6.5, hb.radius + 1.4);
        }

        for (const enemy of enemies) {
          if (!enemy.isAlive || hb.alreadyHit.has(enemy.id)) continue;
          if (this._checkHitboxVsFighter(hb, enemy)) {
            hb.alreadyHit.add(enemy.id);
            this._applyHit(this.player, enemy, hb);
          }
        }
      }
    }

    // 2. Enemy attacks -> Player
    if (this.player && this.player.isAlive) {
      for (const enemy of enemies) {
        if (!enemy.isAlive || !enemy.isAttacking) continue;
        const boxes = enemy.getActiveHitboxes();
        for (const hb of boxes) {
          if (hb.alreadyHit.has(this.player.id)) continue;
          if (this._checkHitboxVsFighter(hb, this.player)) {
            hb.alreadyHit.add(this.player.id);
            this._applyHit(enemy, this.player, hb);
          }
        }
      }
    }
  }

  _checkHitboxVsFighter(hb, defender) {
    // Check distance from active bone hitbox sphere to defender torso cylinder
    const dx = defender.position.x - hb.bonePos.x;
    const dz = defender.position.z - hb.bonePos.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > hb.radius + defender.radius + 0.35) return false;

    const minY = defender.position.y - 0.25;
    const maxY = defender.position.y + defender.height + 0.35;
    return hb.bonePos.y >= minY - hb.radius * 0.5 && hb.bonePos.y <= maxY + hb.radius * 0.5;
  }

  _applyHit(attacker, defender, hb) {
    _dir.subVectors(defender.position, attacker.position);
    _dir.y = 0;
    if (_dir.lengthSq() > 1e-4) _dir.normalize();
    else attacker.getForward(_dir);

    const hitPoint = hb.bonePos.clone().lerp(defender.getBoneWorldPosition('spine2'), 0.45);

    const res = defender.receiveHit({
      attacker,
      damage: hb.damage,
      knockbackDir: _dir,
      knockback: hb.knockback,
      liftY: hb.liftY,
      heavy: hb.heavy,
      launcher: hb.launcher,
      airJuggle: hb.airJuggle,
      unblockable: attacker.role === 'vex' && hb.move === 'hook_punch',
    });

    if (res.outcome === 'parried') {
      // PARRY! Freeze VFX + counter stagger + big special charge!
      this.stats.parries++;
      attacker.applyParryStagger(1.2);
      this.vfx?.spawnParryFlash?.(hitPoint);
      this.audio?.playParry?.();
      this.addHitStop(0.14);
      this.camera?.addShake?.(0.55);
      this.post?.setHitChromatic?.(0.55);
      if (defender.team === 'player') {
        this.addSpecialCharge(55);
        this.registerPlayerComboHit(200);
        this.hud?.showBanner?.('PARRY!', 1.1);
      }
      return;
    }

    if (res.outcome === 'blocked') {
      this.vfx?.spawnStarburst?.(hitPoint, 0.75, 0x70d8ff);
      this.audio?.playBlock?.();
      this.addHitStop(0.035);
      this.camera?.addShake?.(0.15);
      return;
    }

    if (res.outcome === 'dodged' || res.outcome === 'ignored') {
      return;
    }

    // Solid hit landed!
    const isPlayerHit = attacker.team === 'player';
    const flashColor = isPlayerHit
      ? (hb.heavy ? 0xffbb22 : 0xffee77)
      : (attacker.role === 'vex' ? 0x55ff33 : 0xff4433);

    this.vfx?.spawnStarburst?.(hitPoint, hb.heavy ? 1.45 : 0.95, flashColor);
    if (hb.gauntlet) {
      this.vfx?.spawnGauntletBurst?.(hitPoint);
    }

    if (hb.move === 'mma_kick' || hb.move === 'launcher_kick' || hb.move === 'flying_kick' || hb.move === 'hurricane_kick') {
      this.audio?.playKick?.();
    } else {
      this.audio?.playPunch?.(hb.heavy);
    }

    this.addHitStop(hb.finisher ? 0.14 : hb.hitstop);
    this.camera?.addShake?.(hb.shake);
    if (hb.heavy) {
      this.post?.setHitChromatic?.(0.45);
    }

    if (isPlayerHit) {
      this.registerPlayerComboHit(hb.heavy ? 160 : 90);
      this.addSpecialCharge(hb.heavy ? 32 : 18);

      if (hb.launcher && res.outcome !== 'ko' && defender.role !== 'vex') {
        this.stats.launchers++;
        this.lastLaunchedTarget = defender;
        this.launchFollowTimer = 1.45;
        this.hud?.showBanner?.('LAUNCHER! SPACE / CLICK TO AIR JUGGLE!', 1.5);
      } else if (hb.airJuggle && !attacker.grounded) {
        // Keep ASHA aloft right next to the juggled enemy!
        attacker.velY = Math.max(attacker.velY, 4.4);
        attacker.airStallTimer = 0.34;
        this.lastLaunchedTarget = defender;
        this.launchFollowTimer = 1.2;
      }

      if (res.outcome === 'ko' && defender.role === 'thug') {
        this.stats.thugsDefeated++;
        this.addSpecialCharge(40);
      }
    } else if (res.outcome === 'ko' && defender === this.player) {
      this._triggerDefeat();
    }
  }

  _updateEncounterProgression(dt) {
    this.phaseTimer += dt;
    const layout = this.world?.layout || {};

    if (this.phase === 'street' && this.player && this.player.isAlive) {
      const triggerPos = layout.rooftopTriggerPos || layout.rooftopCenter;
      if (triggerPos) {
        const distToTrigger = Math.hypot(
          this.player.position.x - triggerPos.x,
          this.player.position.z - triggerPos.z
        );
        const rooftopRadius = layout.rooftopRadius || 12;
        const distToCenter = layout.rooftopCenter
          ? Math.hypot(
              this.player.position.x - layout.rooftopCenter.x,
              this.player.position.z - layout.rooftopCenter.z
            )
          : distToTrigger;

        if (distToTrigger < 5.5 || distToCenter < rooftopRadius + 1.5) {
          this.startRooftopFight();
        }
      }
    } else if (this.phase === 'thugs') {
      const aliveThugs = this.thugs.filter((t) => t && t.isAlive).length;
      if (aliveThugs === 0) {
        this.rooftopClearedDelay += dt;
        if (this.rooftopClearedDelay >= 0.9) {
          this.triggerVexIntro();
        }
      }
    } else if (this.phase === 'vex_boss') {
      if (this.vex && this.vex.isKO) {
        this._triggerVictory();
      }
    }
  }

  /**
   * Transition cleanly into the Rooftop Thugs ambush encounter.
   */
  startRooftopFight() {
    if (this.phase === 'thugs' || this.phase === 'vex_intro' || this.phase === 'vex_boss') return;
    this.phase = 'thugs';
    this.phaseTimer = 0;
    this.rooftopClearedDelay = 0;
    for (const t of this.thugs) {
      if (t) t.setVisible(true);
    }
    this.audio?.setBgmMode?.('combat');
    this.hud?.showBanner?.('ROOFTOP AMBUSH — DEFEAT THE THUGS!', 2.6);
  }

  /**
   * Teleport ASHA directly onto the Rooftop Arena facing the 3 thugs (helpful for quick testing / verification).
   */
  teleportToRooftop() {
    const layout = this.world?.layout || {};
    const center = layout.rooftopCenter || new THREE.Vector3(0, 0, -20);
    const dir = layout.streetDirection || new THREE.Vector3(0, 0, -1);
    const pos = center.clone().addScaledVector(dir, -7.0); // ~7m before rooftop center, right in the action!
    pos.y = this.world?.getGroundHeight?.(pos.x, pos.z) ?? center.y;
    if (this.player) {
      this.player.setPosition(pos.x, pos.y, pos.z);
      this.player.facePoint(center, true);
    }
    this.startRooftopFight();
  }

  /**
   * Trigger the massive VEX arrival cinematic & start the boss battle!
   */
  triggerVexIntro() {
    if (!this.vex || this.phase === 'vex_intro') return;
    this.phase = 'vex_intro';
    this.phaseTimer = 0;

    // Hide any remaining thugs if jumped straight to VEX intro via debug helper
    for (const t of this.thugs) {
      if (t && t.isAlive) {
        t.hp = 0;
        t.state = 'ko';
        t.setVisible(false);
      }
    }

    const layout = this.world?.layout || {};
    const center = layout.rooftopCenter || new THREE.Vector3(0, 0, -20);
    const dir = layout.streetDirection || new THREE.Vector3(0, 0, -1);
    const vexPos = layout.vexSpawn
      ? layout.vexSpawn.clone()
      : center.clone().addScaledVector(dir, 6.0);
    vexPos.y = this.world?.getGroundHeight?.(vexPos.x, vexPos.z) ?? center.y;

    // Ensure ASHA is positioned cleanly on the rooftop facing VEX
    if (this.player) {
      const distToCenter = Math.hypot(this.player.position.x - center.x, this.player.position.z - center.z);
      if (distToCenter > (layout.rooftopRadius || 16) - 2) {
        const ashaSpot = center.clone().addScaledVector(dir, -4.5);
        ashaSpot.y = this.world?.getGroundHeight?.(ashaSpot.x, ashaSpot.z) ?? center.y;
        this.player.setPosition(ashaSpot.x, ashaSpot.y, ashaSpot.z);
      }
      this.player.facePoint(vexPos, true);
    }

    this.vex.reset(vexPos, 0);
    this.vex.setVisible(true);
    this.vex.facePoint(this.player.position, true);

    this.audio?.setBgmMode?.('boss');

    const finishIntro = () => {
      if (this.phase !== 'vex_intro') return;
      this.phase = 'vex_boss';
      this.phaseTimer = 0;
      this.vex.facePoint(this.player.position, true);
      this.hud?.showBanner?.('BOSS FIGHT: VEX', 2.4);
    };

    if (this.camera && typeof this.camera.playVexArrival === 'function') {
      this.camera.playVexArrival(this.player, this.vex, finishIntro);
    } else {
      this.vex.startRoar(2.2);
      finishIntro();
    }
  }

  /**
   * Unleash ASHA's SUNRISE FINALE special (glowing yellow eyes cut-in + giant swirling Fire Dragon!).
   */
  triggerSunriseFinale(forceFree = false) {
    if (!this.player || !this.player.isAlive || this.sunriseActive) return false;
    if (!forceFree && this.specialCharge < 100) return false;

    const pipsSpent = forceFree ? Math.max(1, this.specialPips) : Math.max(1, Math.min(3, this.specialPips));
    if (!forceFree) {
      this.specialCharge = Math.max(0, this.specialCharge - 100);
    }

    this.sunriseActive = true;
    const target = this.findBestTarget(this.player.position, null, 28) || this.vex || this.thugs[0] || null;
    if (target) {
      this.player.facePoint(target.position, true);
    }

    // Activate ASHA's glowing yellow eyes & hurricane kick spin!
    this.player.attachments.setSunriseEyes?.(true);
    this.player.invulnTimer = 4.0;
    this.player.startAttack('hurricane_kick', target ? _dir.subVectors(target.position, this.player.position).setY(0).normalize() : null, 0);
    this.audio?.playFireDragon?.();

    const applyDragonImpact = () => {
      const impactOrigin = target ? target.position.clone() : this.player.position.clone().addScaledVector(this.player.getForward(), 5);
      this.world?.triggerShockwave?.(impactOrigin, 36, 14.0);
      this.camera?.addShake?.(1.3);
      this.post?.setHitChromatic?.(0.85);
      this.addHitStop(0.14);

      const damage = 135 + (pipsSpent - 1) * 40;
      const enemies = this.getActiveEnemies();
      for (const e of enemies) {
        if (!e || !e.isAlive) continue;
        if (e.position.distanceTo(impactOrigin) <= 15.0) {
          _dir.subVectors(e.position, this.player.position).setY(0);
          if (_dir.lengthSq() > 1e-4) _dir.normalize();
          else _dir.set(0, 0, -1);

          const res = e.receiveHit({
            attacker: this.player,
            damage,
            knockbackDir: _dir,
            knockback: 14.0,
            liftY: 7.5,
            heavy: true,
            unblockable: true,
            pierceInvuln: true,
          });
          this.vfx?.spawnStarburst?.(e.getBoneWorldPosition('spine2'), 2.2, 0xffcc22);
          this.registerPlayerComboHit(500);
          if (res.outcome === 'ko' && e.role === 'thug') {
            this.stats.thugsDefeated++;
          }
        }
      }
    };

    const finishFinale = () => {
      this.sunriseActive = false;
      this.player.attachments.setSunriseEyes?.(false);
    };

    if (this.camera && typeof this.camera.playSunriseFinale === 'function') {
      this.camera.playSunriseFinale(this.player, target, applyDragonImpact, finishFinale);
    } else {
      const tPos = target ? target.position.clone() : this.player.position.clone().addScaledVector(this.player.getForward(), 6);
      this.vfx?.spawnSunriseDragon?.(this.player.position.clone(), tPos, 1.8);
      applyDragonImpact();
      finishFinale();
    }

    return true;
  }

  /**
   * Deterministic helper to demonstrate/trigger a Dive Slam immediately.
   */
  triggerDiveSlam() {
    if (!this.player || !this.player.isAlive) return;
    if (this.phase === 'street') this.teleportToRooftop();
    const p = this.player;
    p.grounded = false;
    p.position.y = (this.world?.getGroundHeight?.(p.position.x, p.position.z) ?? 0) + 4.2;
    p.state = 'jump';
    p.startAttack('dive_slam', p.getForward(), 0);
  }

  /**
   * Deterministic helper to demonstrate/trigger an Air Launch + Juggle immediately.
   */
  triggerAirJuggle() {
    if (!this.player || !this.player.isAlive) return;
    if (this.phase === 'street') this.teleportToRooftop();
    const tgt = this.findBestTarget(this.player.position, null, 24) || this.thugs[0];
    if (!tgt) return;

    const dir = this.world?.layout?.streetDirection || new THREE.Vector3(0, 0, -1);
    const groundY = this.world?.getGroundHeight?.(tgt.position.x, tgt.position.z) ?? tgt.position.y;
    tgt.setPosition(tgt.position.x, groundY + 3.6, tgt.position.z);
    tgt.grounded = false;
    tgt.launched = true;
    tgt.velY = 4.8;
    tgt.airJuggleTimer = 2.4;
    tgt.state = 'hit';
    tgt.playClip('hit_reaction', 0.08, 1.4, true);

    const ashaPos = tgt.position.clone().addScaledVector(dir, -1.65);
    this.player.setPosition(ashaPos.x, groundY + 3.0, ashaPos.z);
    this.player.grounded = false;
    this.player.facePoint(tgt.position, true);
    this.player.state = 'jump';
    this.player.velY = 4.0;
    this.lastLaunchedTarget = tgt;
    this.launchFollowTimer = 1.5;
    this.player.startAttack('flying_kick', dir.clone(), 1.0);
    this.vfx?.spawnFireArc?.(this.player.getBoneWorldPosition('rightFoot'), this.player.yaw, 2.0, 'ring');
  }

  _triggerVictory() {
    if (this.phase === 'victory') return;
    this.phase = 'victory';
    this.phaseTimer = 0;
    this.post?.setSpeedLines?.(0, 0xffffff);
    this.player?.startTaunt();
    this.audio?.setBgmMode?.('victory');
    if (this.onVictory) this.onVictory(this.stats);
    else this.hud?.showVictory?.(this.stats, () => this.resetEncounter());
  }

  _triggerDefeat() {
    if (this.phase === 'defeat') return;
    this.phase = 'defeat';
    this.phaseTimer = 0;
    this.post?.setSpeedLines?.(0, 0xffffff);
    this.audio?.setBgmMode?.('street');
    if (this.onDefeat) this.onDefeat();
    else this.hud?.showDefeat?.(() => this.resetEncounter());
  }

  /**
   * Build the HUD state snapshot consumed by HUD.update(state, camera).
   */
  getHudState() {
    const p = this.player;
    const enemies = this.getActiveEnemies().filter((e) => e.role === 'thug');
    const bossActive = (this.phase === 'vex_boss' || this.phase === 'vex_intro') && this.vex && this.vex.visible;

    let objective = 'PROCEED TO ROOFTOP →';
    if (this.phase === 'thugs') objective = `DEFEAT THUGS (${enemies.length} LEFT)`;
    else if (this.phase === 'vex_intro' || this.phase === 'vex_boss') objective = 'DEFEAT VEX';
    else if (this.phase === 'victory') objective = 'VICTORY!';

    const minimap = this.world?.getMinimapData?.() || null;
    const layout = this.world?.layout || null;

    return {
      phase: this.phase,
      hp: p ? p.hp : 0,
      maxHp: p ? p.maxHp : 150,
      specialCharge: this.specialCharge,
      maxSpecialCharge: this.maxSpecialCharge,
      specialPips: this.specialPips,
      specialReady: this.canUseSpecial(),
      combo: this.comboCount,
      comboCount: this.comboCount,
      comboTimer: this.comboTimer,
      comboTimerRatio: this.comboMaxTime > 0 ? this.comboTimer / this.comboMaxTime : 0,
      comboMaxTime: this.comboMaxTime,
      comboLabel: this.comboCount >= 12 ? 'BLAZING!' : this.comboCount >= 6 ? 'FREEFLOW!' : 'HIT',
      player: p,
      playerPos: p ? p.position : new THREE.Vector3(),
      playerYaw: p ? p.yaw : 0,
      enemies,
      bossActive,
      bossVisible: bossActive,
      boss: bossActive ? this.vex : null,
      vex: bossActive ? this.vex : null,
      bossHp: bossActive ? this.vex.hp : 0,
      bossMaxHp: bossActive ? this.vex.maxHp : 520,
      cinematicActive: Boolean(this.camera?.isCinematicActive?.() || this.sunriseActive),
      muted: Boolean(this.audio?.isMuted?.()),
      cameraYaw: this.camera?.getYaw?.() ?? Math.PI,
      objective,
      objectivePos: this.phase === 'street' ? layout?.rooftopCenter || null : null,
      minimap,
      minimapData: minimap,
      layout,
      stats: { ...this.stats },
    };
  }
}
