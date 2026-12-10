import * as THREE from 'three';

/**
 * Third-Person Action Camera & Anime Cinematics Controller for UNDERBRIDGE: ASHA vs VEX.
 * - Smooth desktop mouse-look orbit + spring follow
 * - Automatic combat pull-back on rooftop, sprint FOV kick (58 -> 68 deg), air-juggle framing
 * - Trauma-based screen shake & ground collision clamp
 * - Storyboard-accurate VEX Arrival & Sunrise Finale (Eye Cut-In + Fire Dragon) cinematics
 */

function getEntityPos(entity, out = new THREE.Vector3()) {
  if (!entity) return out.set(0, 0, 0);
  if (entity.isVector3) return out.copy(entity);
  if (entity.group && entity.group.position) return out.copy(entity.group.position);
  if (entity.mesh && entity.mesh.position) return out.copy(entity.mesh.position);
  if (entity.position) return out.set(entity.position.x || 0, entity.position.y || 0, entity.position.z || 0);
  return out.set(0, 0, 0);
}

function setEntityPosY(entity, y) {
  if (!entity) return;
  if (entity.group && entity.group.position) entity.group.position.y = y;
  else if (entity.mesh && entity.mesh.position) entity.mesh.position.y = y;
  else if (entity.position) entity.position.y = y;
}

function getEntityYaw(entity) {
  if (!entity) return 0;
  if (typeof entity.yaw === 'number') return entity.yaw;
  if (typeof entity.facingYaw === 'number') return entity.facingYaw;
  if (entity.group && entity.group.rotation) return entity.group.rotation.y;
  if (entity.rotation) return entity.rotation.y || 0;
  return 0;
}

function triggerFighterClip(fighter, clipName) {
  if (!fighter) return;
  if (typeof fighter.playClip === 'function') fighter.playClip(clipName, { force: true });
  else if (typeof fighter.play === 'function') fighter.play(clipName, true);
  else if (typeof fighter.playAction === 'function') fighter.playAction(clipName);
  else if (typeof fighter.setState === 'function') fighter.setState(clipName);
}

function shortestAngleDiff(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class CameraAndCinematics {
  constructor(camera, vfx = null, hud = null, post = null, audio = null) {
    this.camera = camera;
    this.vfx = vfx;
    this.hud = hud;
    this.post = post;
    this.audio = audio;

    // Gameplay orbit state (yaw = direction camera looks from behind player; Math.PI faces -Z North)
    this.yaw = Math.PI;
    this.pitch = 0.22;
    this.minPitch = -0.26;
    this.maxPitch = 0.88;
    this.sensitivityX = 0.0026;
    this.sensitivityY = 0.0022;

    // Distances & FOV
    this.baseDistance = 4.4;
    this.combatDistance = 6.6;
    this.currentDistance = 4.4;
    this.baseFov = 58;
    this.sprintFov = 68;
    this.currentFov = 58;
    this.currentRoll = 0;

    // Smoothed camera vectors
    this.currentPos = new THREE.Vector3(0, 2.5, -5);
    this.currentLookAt = new THREE.Vector3(0, 1.3, 0);
    this._initialized = false;

    // Trauma-based screen shake
    this.trauma = 0;
    this.shakeTime = 0;
    this._shakeOffset = new THREE.Vector3();

    // Active cinematic state
    this.cinematic = null;

    // Reusable scratch vectors
    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._vC = new THREE.Vector3();
    this._vD = new THREE.Vector3();
    this._vE = new THREE.Vector3();
    this._desiredPos = new THREE.Vector3();
    this._desiredLook = new THREE.Vector3();
  }

  /**
   * Mouse-look / right-stick orbit delta.
   */
  addLookDelta(dx, dy) {
    if (this.cinematic) return;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.yaw -= dx * this.sensitivityX;
    this.pitch = THREE.MathUtils.clamp(
      this.pitch + dy * this.sensitivityY,
      this.minPitch,
      this.maxPitch
    );
  }

  /**
   * Trauma-based screen shake (0..1+). Stacks smoothly and decays quadratically.
   */
  addShake(amount = 0.35) {
    this.trauma = Math.min(1.0, this.trauma + Math.max(0, amount));
  }

  getYaw() {
    return this.yaw;
  }

  getForwardYaw() {
    return this.yaw;
  }

  setYaw(yaw) {
    if (Number.isFinite(yaw)) this.yaw = yaw;
  }

  recenter(player) {
    if (!player) return;
    const facing = getEntityYaw(player);
    this.yaw = facing;
    this.pitch = 0.24;
  }

  reset(player) {
    this.cancelCinematic();
    this.trauma = 0;
    this.currentFov = this.baseFov;
    this.currentRoll = 0;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    if (player) {
      this.yaw = getEntityYaw(player);
      this.pitch = 0.22;
      const p = getEntityPos(player, this._vA);
      this.currentPos.set(
        p.x - Math.sin(this.yaw) * this.baseDistance,
        p.y + 2.0,
        p.z - Math.cos(this.yaw) * this.baseDistance
      );
      this.currentLookAt.set(p.x, p.y + 1.4, p.z);
      this._initialized = true;
    } else {
      this._initialized = false;
    }
  }

  isCinematicActive() {
    return this.cinematic !== null;
  }

  cancelCinematic() {
    if (!this.cinematic) return;
    const cin = this.cinematic;
    this.cinematic = null;
    this.hud?.showVexTitle?.(false);
    this.hud?.showSunriseEyeCutIn?.(false);
    this.hud?.showSunriseTitle?.(false);
    this.post?.setSpecialGrade?.(0);
    this.post?.setSpeedLines?.(0, 0xffffff);
    this.post?.setBloomStrength?.(0.28);
    if (cin.asha?.setGlowingEyes) cin.asha.setGlowingEyes(false);
  }

  /**
   * Cinematic 1: VEX Arrival (Row 4 Frames 21–24)
   * 1. Low-angle shot facing ASHA while VEX drops from the sky behind her in a cel dust cloud into heavy crouch.
   * 2. VEX rises & plays `mutant_roaring` with exploding neon-green aura.
   * 3. Slams jagged brush-font "VEX" title card (black text, white outline, ink smear).
   * 4. Smoothly snaps back to gameplay camera with neon-green screen-edge speed lines!
   */
  playVexArrival(asha, vex, onComplete) {
    this.cancelCinematic();

    const ashaPos = getEntityPos(asha, new THREE.Vector3());
    const vexGroundPos = getEntityPos(vex, new THREE.Vector3());
    // Compute clean horizontal axis from ASHA to VEX
    const axis = vexGroundPos.clone().sub(ashaPos).setY(0);
    if (axis.lengthSq() < 0.25) axis.set(0, 0, -1);
    axis.normalize();
    const right = new THREE.Vector3(-axis.z, 0, axis.x);

    // Ensure VEX starts visible high in the air for the dramatic sky drop
    if (vex?.group) vex.group.visible = true;
    const dropStartY = vexGroundPos.y + 16.5;
    setEntityPosY(vex, dropStartY);

    // Face VEX toward ASHA
    const vexToAshaYaw = Math.atan2(-axis.x, -axis.z);
    if (vex && typeof vex.yaw === 'number') vex.yaw = vexToAshaYaw;
    if (vex?.group) vex.group.rotation.y = vexToAshaYaw;

    this.cinematic = {
      type: 'vex_arrival',
      t: 0,
      duration: 4.55,
      asha,
      vex,
      ashaPos,
      vexGroundPos,
      axis,
      right,
      dropStartY,
      landed: false,
      roared: false,
      titleShown: false,
      titleHidden: false,
      onComplete,
    };
  }

  /**
   * Cinematic 2: SUNRISE FINALE (Row 5 Frames 28–30)
   * 1. Tight anime close-up cut-in of ASHA's glowing yellow eyes + "SUNRISE FINALE" jagged brush banner.
   * 2. Dramatic wide arena shot as giant swirling Fire Dragon coils over rooftop and slams target -> onImpact().
   * 3. Heavy shake + warm golden impact flash + return cleanly to gameplay camera!
   */
  playSunriseFinale(asha, target, onImpact, onComplete) {
    this.cancelCinematic();

    const ashaPos = getEntityPos(asha, new THREE.Vector3());
    let targetPos;
    if (target) {
      targetPos = getEntityPos(target, new THREE.Vector3());
    } else {
      const fYaw = getEntityYaw(asha);
      targetPos = ashaPos.clone().add(new THREE.Vector3(Math.sin(fYaw) * 8, 0, Math.cos(fYaw) * 8));
    }

    const axis = targetPos.clone().sub(ashaPos).setY(0);
    if (axis.lengthSq() < 0.25) {
      const fYaw = getEntityYaw(asha);
      axis.set(Math.sin(fYaw), 0, Math.cos(fYaw));
    }
    axis.normalize();
    const right = new THREE.Vector3(-axis.z, 0, axis.x);

    // Activate glowing eyes on ASHA model if supported
    if (asha?.setGlowingEyes) asha.setGlowingEyes(true);
    triggerFighterClip(asha, 'hurricane_kick');

    // Immediate anime eye cut-in + SUNRISE FINALE title + blazing sound
    this.hud?.showSunriseEyeCutIn?.(true);
    this.hud?.showSunriseTitle?.(true);
    this.post?.setSpecialGrade?.(0.65);
    this.post?.setSpeedLines?.(0.55, 0xffd24c);
    this.post?.setBloomStrength?.(0.36);
    this.audio?.playFireDragon?.();
    this.addShake(0.35);

    this.cinematic = {
      type: 'sunrise_finale',
      t: 0,
      duration: 3.95,
      asha,
      target,
      ashaPos,
      targetPos,
      axis,
      right,
      dragonSpawned: false,
      impacted: false,
      onImpact,
      onComplete,
    };
  }

  _updateVexArrival(dt, world) {
    const c = this.cinematic;
    c.t += dt;
    const t = c.t;

    // Keep live ground positions updated if needed
    const vexBase = c.vexGroundPos;
    const ashaPos = getEntityPos(c.asha, this._vA);

    // Phase 1 (0.0 -> 0.65s): VEX plunges from sky into heavy crouch behind ASHA
    if (t < 0.65) {
      const p = t / 0.65;
      const fallY = THREE.MathUtils.lerp(c.dropStartY, vexBase.y, p * p * p);
      setEntityPosY(c.vex, fallY);

      // Dramatic low-angle shot looking past ASHA up toward plummeting VEX
      this._desiredPos
        .copy(ashaPos)
        .addScaledVector(c.axis, -3.6)
        .addScaledVector(c.right, 2.2)
        .add(new THREE.Vector3(0, 1.05, 0));
      this._desiredLook
        .copy(vexBase)
        .add(new THREE.Vector3(0, THREE.MathUtils.lerp(5.8, 1.6, p * p), 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 10));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 12));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 54, dt * 8);
    } else if (t < 1.35) {
      // SLAM LANDING at t = 0.65s (Frame 21–22!)
      setEntityPosY(c.vex, vexBase.y);
      if (!c.landed) {
        c.landed = true;
        this.vfx?.spawnVexLandingDust?.(vexBase);
        this.audio?.playSlam?.();
        this.addShake(0.75);
        this.post?.setHitChromatic?.(0.35);
        triggerFighterClip(c.vex, 'knocked_down'); // crouch / impact brace pose briefly
      }

      // Low-angle heroic push-in on crouching massive VEX (Frame 22!)
      const p = (t - 0.65) / 0.7;
      const dist = THREE.MathUtils.lerp(6.4, 4.9, p);
      this._desiredPos
        .copy(vexBase)
        .addScaledVector(c.axis, -dist)
        .addScaledVector(c.right, 0.75 * (1 - p))
        .add(new THREE.Vector3(0, 1.15, 0));
      this._desiredLook.copy(vexBase).add(new THREE.Vector3(0, 1.55, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 9));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 10));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 50, dt * 7);
    } else if (t < 3.85) {
      // Phase 2 & 3 (1.35 -> 3.85s): VEX rises, plays mutant_roaring + crisp neon-green aura + "VEX" title card! (Frames 23–24)
      setEntityPosY(c.vex, vexBase.y);
      if (!c.roared) {
        c.roared = true;
        triggerFighterClip(c.vex, 'mutant_roaring');
        this.audio?.playVexRoar?.();
        this.vfx?.spawnVexAura?.(vexBase, 1.35);
        this.post?.setBloomStrength?.(0.38);
        this.post?.setSpeedLines?.(0.28, 0x3be820);
        this.addShake(0.48);
      }

      if (!c.titleShown && t >= 1.75) {
        c.titleShown = true;
        this.hud?.showVexTitle?.(true);
        this.vfx?.spawnVexAura?.(vexBase, 1.5);
        this.addShake(0.55);
      }

      if (!c.titleAuraRefreshed && t >= 2.45) {
        c.titleAuraRefreshed = true;
        this.vfx?.spawnVexAura?.(vexBase, 1.55);
      }

      // Subtle intense dramatic push-orbit framing VEX's roaring torso & neon-green chest core
      const p = (t - 1.35) / 2.5;
      const orbitAng = (p - 0.5) * 0.28;
      const dist = THREE.MathUtils.lerp(5.4, 4.9, p);
      const offsetDir = c.axis.clone().negate().applyAxisAngle(new THREE.Vector3(0, 1, 0), orbitAng);
      this._desiredPos
        .copy(vexBase)
        .addScaledVector(offsetDir, dist)
        .add(new THREE.Vector3(0, 1.4 + p * 0.3, 0));
      this._desiredLook.copy(vexBase).add(new THREE.Vector3(0, 2.05, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 7));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 9));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 48, dt * 5);
    } else {
      // Phase 4 (3.85 -> 4.55s): Dismiss title card, pulse neon-green speed lines, snap back behind ASHA facing VEX
      if (!c.titleHidden) {
        c.titleHidden = true;
        this.hud?.showVexTitle?.(false);
        this.post?.setSpeedLines?.(0.65, 0x3be820);
        this.post?.setBloomStrength?.(0.32);
      }

      // Align gameplay yaw so ASHA faces VEX cleanly when control resumes
      const combatYaw = Math.atan2(c.axis.x, c.axis.z);
      this.yaw = combatYaw;
      this.pitch = 0.24;

      this._desiredPos
        .copy(ashaPos)
        .addScaledVector(c.axis, -this.combatDistance)
        .add(new THREE.Vector3(0, 2.6, 0));
      this._desiredLook.copy(ashaPos).lerp(vexBase, 0.35).add(new THREE.Vector3(0, 1.5, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 8));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 10));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, this.baseFov, dt * 8);
    }

    this._clampGround(this.currentPos, world);
    this._applyCameraPose(dt);

    if (t >= c.duration) {
      this.cinematic = null;
      this.hud?.showVexTitle?.(false);
      this.post?.setSpeedLines?.(0, 0x4dff2a);
      this.post?.setBloomStrength?.(0.28);
      c.onComplete?.();
    }
  }

  _updateSunriseFinale(dt, world) {
    const c = this.cinematic;
    c.t += dt;
    const t = c.t;

    const ashaPos = getEntityPos(c.asha, this._vA);
    const targetPos = c.target ? getEntityPos(c.target, this._vB) : c.targetPos;

    if (t < 1.05) {
      // Phase 1 (0.0 -> 1.05s): Tight anime eye cut-in overlay + dramatic 3D close-up on ASHA powering up
      const p = t / 1.05;
      this._desiredPos
        .copy(ashaPos)
        .addScaledVector(c.axis, 2.25 - p * 0.35)
        .addScaledVector(c.right, 0.55)
        .add(new THREE.Vector3(0, 1.48, 0));
      this._desiredLook.copy(ashaPos).add(new THREE.Vector3(0, 1.42, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 14));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 14));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 42, dt * 10);
    } else if (t < 3.35) {
      // Phase 2 & 3 (1.05 -> 3.35s): Dramatic wide arena shot showing VEX + HUGE swirling Fire Dragon overhead! (Frames 29–30)
      if (!c.dragonSpawned) {
        c.dragonSpawned = true;
        this.hud?.showSunriseEyeCutIn?.(false);
        this.post?.setSpeedLines?.(0.32, 0xffaa20);
        this.post?.setBloomStrength?.(0.34);
        this.vfx?.spawnSunriseDragon?.(ashaPos, targetPos, 2.25);

        // Snap directly to heroic wide rooftop angle framing VEX & sky coil cleanly
        const mid = ashaPos.clone().lerp(targetPos, 0.62);
        this.currentPos
          .copy(mid)
          .addScaledVector(c.axis, -12.5)
          .addScaledVector(c.right, -3.2)
          .add(new THREE.Vector3(0, 3.6, 0));
        this.currentLookAt.copy(targetPos).add(new THREE.Vector3(0, 4.4, 0));
      }

      const p = (t - 1.05) / 2.3;
      const mid = this._vC.copy(ashaPos).lerp(targetPos, 0.62);
      // Sweeping cinematic pan tracking the coiling Fire Dragon overhead into the dive!
      this._desiredPos
        .copy(mid)
        .addScaledVector(c.axis, -13.2 + p * 3.0)
        .addScaledVector(c.right, THREE.MathUtils.lerp(-3.2, 2.6, p))
        .add(new THREE.Vector3(0, THREE.MathUtils.lerp(3.4, 4.6, Math.sin(p * Math.PI)), 0));
      // Look slightly high to showcase the coiling Fire Dragon, then dip down onto VEX at impact!
      const lookY = p < 0.7 ? THREE.MathUtils.lerp(4.8, 5.6, p / 0.7) : THREE.MathUtils.lerp(5.6, 1.8, (p - 0.7) / 0.3);
      this._desiredLook.copy(targetPos).add(new THREE.Vector3(0, lookY, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 5.5));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 7.5));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 64, dt * 6);

      // IMPACT MOMENT (Frame 30!) — matches Fire Dragon impactRatio (~1.05 + 2.25 * 0.78 = 2.80s)
      if (!c.impacted && t >= 2.78) {
        c.impacted = true;
        this.audio?.playSlam?.();
        this.audio?.playShatter?.();
        this.post?.setHitChromatic?.(0.65);
        this.post?.setBloomStrength?.(0.42);
        this.hud?.triggerFlash?.('rgba(255, 224, 110, 0.56)', 0.36);
        this.addShake(0.9);
        c.onImpact?.();
      }
    } else {
      // Phase 4 (3.35 -> 3.95s): Clean return to gameplay camera
      this.hud?.showSunriseTitle?.(false);
      this.post?.setSpecialGrade?.(0);
      this.post?.setSpeedLines?.(0, 0xffd24c);
      this.post?.setBloomStrength?.(0.28);

      const combatYaw = Math.atan2(c.axis.x, c.axis.z);
      this.yaw = combatYaw;
      this._desiredPos
        .copy(ashaPos)
        .addScaledVector(c.axis, -this.combatDistance)
        .add(new THREE.Vector3(0, 2.5, 0));
      this._desiredLook.copy(ashaPos).add(new THREE.Vector3(0, 1.5, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 8));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 9));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, this.baseFov, dt * 8);
    }

    this._clampGround(this.currentPos, world);
    this._applyCameraPose(dt);

    if (t >= c.duration) {
      if (c.asha?.setGlowingEyes) c.asha.setGlowingEyes(false);
      this.cinematic = null;
      this.hud?.showSunriseEyeCutIn?.(false);
      this.hud?.showSunriseTitle?.(false);
      this.post?.setSpecialGrade?.(0);
      this.post?.setSpeedLines?.(0, 0xffffff);
      this.post?.setBloomStrength?.(0.28);
      c.onComplete?.();
    }
  }

  _clampGround(pos, world) {
    let groundY = 0;
    if (world && typeof world.getGroundHeight === 'function') {
      const h = world.getGroundHeight(pos.x, pos.z);
      if (Number.isFinite(h)) groundY = h;
    }
    const minY = groundY + 0.55;
    if (pos.y < minY) pos.y = minY;
  }

  _applyCameraPose(dt) {
    // Update FOV cleanly
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Trauma-based multi-frequency anime impact shake
    this.shakeTime += dt * 42.0;
    this.trauma = Math.max(0, this.trauma - dt * 1.95);
    const shake = this.trauma * this.trauma;

    this._shakeOffset.set(
      (Math.sin(this.shakeTime * 1.3) + Math.cos(this.shakeTime * 2.9) * 0.5) * 0.42 * shake,
      (Math.cos(this.shakeTime * 1.7) + Math.sin(this.shakeTime * 3.1) * 0.5) * 0.38 * shake,
      Math.sin(this.shakeTime * 2.1) * 0.22 * shake
    );

    this.camera.position.copy(this.currentPos).add(this._shakeOffset);
    this.camera.lookAt(this.currentLookAt);

    // Subtle Dutch roll (air-juggle / shake roll)
    const totalRoll = this.currentRoll + Math.sin(this.shakeTime * 2.3) * 0.045 * shake;
    if (Math.abs(totalRoll) > 0.0005) {
      this.camera.rotateZ(totalRoll);
    }
  }

  /**
   * Main per-frame update. Handles active cinematics or smooth third-person action gameplay camera.
   */
  update(dt, player, lockTarget = null, world = null) {
    const safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.05);

    if (this.cinematic) {
      if (this.cinematic.type === 'vex_arrival') {
        this._updateVexArrival(safeDt, world);
      } else if (this.cinematic.type === 'sunrise_finale') {
        this._updateSunriseFinale(safeDt, world);
      }
      return;
    }

    if (!player) return;
    const pPos = getEntityPos(player, this._vA);
    let groundY = 0;
    if (world && typeof world.getGroundHeight === 'function') {
      const h = world.getGroundHeight(pPos.x, pPos.z);
      if (Number.isFinite(h)) groundY = h;
    }

    // Detect combat / rooftop / airborne / sprinting context for dynamic framing
    const hasTarget = !!(lockTarget && lockTarget.alive !== false && (lockTarget.hp === undefined || lockTarget.hp > 0));
    const tPos = hasTarget ? getEntityPos(lockTarget, this._vB) : null;
    const targetDist = hasTarget ? pPos.distanceTo(tPos) : 999;

    const isOnRooftop = !!(
      world?.layout?.rooftopCenter &&
      pPos.distanceTo(world.layout.rooftopCenter) <= (world.layout.rooftopRadius || 22) + 4
    );

    const playerAirHeight = Math.max(0, pPos.y - groundY);
    const targetAirHeight = hasTarget ? Math.max(0, tPos.y - groundY) : 0;
    const maxAirHeight = Math.max(playerAirHeight, targetAirHeight);
    const isAirCombat = maxAirHeight > 1.15;

    const isSprinting = !!(
      player.isSprinting ||
      player.sprinting ||
      (player.speed && player.speed > 7.0)
    );

    // Gentle auto-assist orbit toward locked combat target without fighting player mouse
    if (hasTarget && targetDist > 0.8 && targetDist < 16) {
      const toTargetYaw = Math.atan2(tPos.x - pPos.x, tPos.z - pPos.z);
      const diff = shortestAngleDiff(this.yaw, toTargetYaw);
      // Softly nudge camera toward enemy when far off-angle during active fight
      if (Math.abs(diff) > 0.45) {
        this.yaw += diff * Math.min(1, safeDt * 1.15);
      }
    }

    // Dynamic distance: tighter in Street Alley (Row 1), wider pull-back on Rooftop / Combat (Rows 2–3)
    let desiredDist = this.baseDistance;
    if (isOnRooftop || hasTarget) {
      desiredDist = this.combatDistance;
      if (hasTarget && targetDist < 12) {
        desiredDist = THREE.MathUtils.clamp(5.8 + targetDist * 0.28, 5.8, 8.2);
      }
    }
    if (isAirCombat) {
      desiredDist += Math.min(1.6, maxAirHeight * 0.38);
    }
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, desiredDist, Math.min(1, safeDt * 4.5));

    // Sprint FOV kick (58 -> 68 deg) + air combat punch
    let targetFov = isSprinting ? this.sprintFov : this.baseFov;
    if (isAirCombat) targetFov = Math.max(targetFov, 63);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, safeDt * 6.5));

    // Dynamic Dutch roll during high-flying air juggles
    const desiredRoll = isAirCombat ? Math.sin(this.yaw) * 0.032 : 0;
    this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, desiredRoll, Math.min(1, safeDt * 5.0));

    // Effective pitch dips slightly upward during air launches so skyborne thugs stay framed (Frame 16–18!)
    const effectivePitch = THREE.MathUtils.clamp(
      this.pitch - (isAirCombat ? Math.min(0.24, maxAirHeight * 0.065) : 0),
      -0.34,
      0.85
    );

    // Compute orbital camera offset behind yaw
    const horizDist = Math.cos(effectivePitch) * this.currentDistance;
    const vertDist = Math.sin(effectivePitch) * this.currentDistance;

    // Look target: ASHA's upper torso, softly biased toward locked enemy and lifted during air juggles
    this._desiredLook.set(pPos.x, pPos.y + 1.48, pPos.z);
    if (hasTarget && targetDist < 14) {
      const bias = isAirCombat ? 0.36 : 0.24;
      this._desiredLook.lerp(this._vD.set(tPos.x, tPos.y + 1.35, tPos.z), bias);
    }
    if (isAirCombat) {
      this._desiredLook.y += Math.min(1.2, maxAirHeight * 0.25);
    }

    this._desiredPos.set(
      this._desiredLook.x - Math.sin(this.yaw) * horizDist,
      this._desiredLook.y + vertDist + 0.35,
      this._desiredLook.z - Math.cos(this.yaw) * horizDist
    );

    // Clamp above ground/rooftop cleanly so camera never clips underground
    this._clampGround(this._desiredPos, world);

    if (!this._initialized) {
      this.currentPos.copy(this._desiredPos);
      this.currentLookAt.copy(this._desiredLook);
      this._initialized = true;
    } else {
      const posSpring = 1 - Math.exp(-10.5 * safeDt);
      const lookSpring = 1 - Math.exp(-14.0 * safeDt);
      this.currentPos.lerp(this._desiredPos, posSpring);
      this.currentLookAt.lerp(this._desiredLook, lookSpring);
    }

    this._clampGround(this.currentPos, world);
    this._applyCameraPose(safeDt);
  }
}

export default CameraAndCinematics;
