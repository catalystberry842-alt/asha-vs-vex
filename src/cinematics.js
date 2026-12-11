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
    this.pitch = 0.16;
    this.minPitch = -0.26;
    this.maxPitch = 0.88;
    this.sensitivityX = 0.0026;
    this.sensitivityY = 0.0022;

    // Distances, shoulder offset & FOV (ASHA fills ~42-48% of frame height from behind-and-above)
    this.baseDistance = 3.55;
    this.crowdExtraDistance = 1.2;
    this.bossDistance = 5.6;
    this.combatDistance = 4.75;
    this.shoulderOffset = 0.35;
    this.currentDistance = 3.55;
    this.baseFov = 58;
    this.sprintFov = 68;
    this.currentFov = 58;
    this.currentRoll = 0;

    // Smoothed camera vectors
    this.currentPos = new THREE.Vector3(0.35, 1.85, 26.0);
    this.currentLookAt = new THREE.Vector3(0.22, 1.3, 22.5);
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
    this.pitch = 0.16;
  }

  reset(player) {
    this.cancelCinematic();
    this.trauma = 0;
    this.currentDistance = this.baseDistance;
    this.currentFov = this.baseFov;
    this.currentRoll = 0;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    if (player) {
      this.yaw = getEntityYaw(player);
      this.pitch = 0.16;
      const p = getEntityPos(player, this._vA);
      const rightX = -Math.cos(this.yaw);
      const rightZ = Math.sin(this.yaw);
      this.currentPos.set(
        p.x - Math.sin(this.yaw) * this.baseDistance + rightX * this.shoulderOffset,
        p.y + 1.85,
        p.z - Math.cos(this.yaw) * this.baseDistance + rightZ * this.shoulderOffset
      );
      this.currentLookAt.set(
        p.x + rightX * (this.shoulderOffset * 0.55),
        p.y + 1.30,
        p.z + rightZ * (this.shoulderOffset * 0.55)
      );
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
    this.post?.setBloomStrength?.(0.50);
    this.post?.setCinematicDof?.(false);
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
      duration: 4.85,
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
      titleAuraRefreshed: false,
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
    this.post?.setBloomStrength?.(0.48);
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

    const vexBase = c.vexGroundPos;
    const ashaPos = getEntityPos(c.asha, this._vA);

    // Phase 1 (0.0 -> 0.65s): VEX plunges from sky into heavy crouch behind ASHA
    if (t < 0.65) {
      const p = t / 0.65;
      const fallY = THREE.MathUtils.lerp(c.dropStartY, vexBase.y, p * p * p);
      setEntityPosY(c.vex, fallY);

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
    } else if (t < 1.30) {
      // SLAM LANDING at t = 0.65s (Frame 21–22)
      setEntityPosY(c.vex, vexBase.y);
      if (!c.landed) {
        c.landed = true;
        this.vfx?.spawnVexLandingDust?.(vexBase);
        this.audio?.playSlam?.();
        this.addShake(0.75);
        this.post?.setHitChromatic?.(0.35);
        triggerFighterClip(c.vex, 'knocked_down');
      }

      const p = (t - 0.65) / 0.65;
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
    } else if (t < 2.15) {
      // Phase 2 (1.30 -> 2.15s): Green slam roar + deliberate ~0.55 s unobstructed close-up hold on VEX's face BEFORE "VEX" title card!
      setEntityPosY(c.vex, vexBase.y);
      if (!c.roared) {
        c.roared = true;
        triggerFighterClip(c.vex, 'mutant_roaring');
        this.audio?.playVexRoar?.();
        this.vfx?.spawnShockwave?.(vexBase.x, vexBase.y, vexBase.z, true);
        this.post?.setBloomStrength?.(0.46);
        this.post?.setSpeedLines?.(0.22, 0x3be820);
        this.addShake(0.45);
      }

      // Close three-quarter face & visor hold (~0.55 s steady beat before title card slams in)
      this._desiredPos
        .copy(vexBase)
        .addScaledVector(c.axis, -4.15)
        .addScaledVector(c.right, 0.55)
        .add(new THREE.Vector3(0, 2.02, 0));
      this._desiredLook.copy(vexBase).add(new THREE.Vector3(0, 2.22, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 10));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 11));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 42, dt * 7);
    } else if (t < 4.10) {
      // Phase 3 (2.15 -> 4.10s): Slam jagged brush "VEX" title card with exploding green aura!
      setEntityPosY(c.vex, vexBase.y);
      if (!c.titleShown) {
        c.titleShown = true;
        this.hud?.showVexTitle?.(true);
        this.vfx?.spawnVexAura?.(vexBase, 1.5);
        this.post?.setSpeedLines?.(0.32, 0x3be820);
        this.addShake(0.55);
      }

      if (!c.titleAuraRefreshed && t >= 2.95) {
        c.titleAuraRefreshed = true;
        this.vfx?.spawnVexAura?.(vexBase, 1.55);
      }

      const p = (t - 2.15) / 1.95;
      const orbitAng = (p - 0.5) * 0.24;
      const dist = THREE.MathUtils.lerp(5.2, 5.0, p);
      const offsetDir = c.axis.clone().negate().applyAxisAngle(new THREE.Vector3(0, 1, 0), orbitAng);
      this._desiredPos
        .copy(vexBase)
        .addScaledVector(offsetDir, dist)
        .add(new THREE.Vector3(0, 1.45 + p * 0.25, 0));
      this._desiredLook.copy(vexBase).add(new THREE.Vector3(0, 2.05, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 7.5));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 9));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, 48, dt * 6);
    } else {
      // Phase 4 (4.10 -> 4.85s): Dismiss title card, pulse neon-green speed lines, snap back behind ASHA facing VEX
      if (!c.titleHidden) {
        c.titleHidden = true;
        this.hud?.showVexTitle?.(false);
        this.post?.setSpeedLines?.(0.65, 0x3be820);
        this.post?.setBloomStrength?.(0.42);
      }

      const combatYaw = Math.atan2(c.axis.x, c.axis.z);
      this.yaw = combatYaw;
      this.pitch = 0.16;

      this._desiredPos
        .copy(ashaPos)
        .addScaledVector(c.axis, -this.bossDistance)
        .add(new THREE.Vector3(0, 2.35, 0));
      this._desiredLook.copy(ashaPos).lerp(vexBase, 0.35).add(new THREE.Vector3(0, 1.65, 0));

      this.currentPos.lerp(this._desiredPos, Math.min(1, dt * 8));
      this.currentLookAt.lerp(this._desiredLook, Math.min(1, dt * 10));
      this.currentFov = THREE.MathUtils.lerp(this.currentFov, this.baseFov, dt * 8);
    }

    this._clampGround(this.currentPos, world);
    this._applyCameraPose(dt);

    // Subtle cinematic Depth of Field focused on VEX (disabled automatically on MEDIUM quality)
    const dofFocus = this.camera.position.distanceTo(this.currentLookAt);
    this.post?.setCinematicDof?.(t < 4.10, dofFocus);

    if (t >= c.duration) {
      this.cinematic = null;
      this.hud?.showVexTitle?.(false);
      this.post?.setSpeedLines?.(0, 0x4dff2a);
      this.post?.setBloomStrength?.(0.50);
      this.post?.setCinematicDof?.(false);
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

    const dofFocus = this.camera.position.distanceTo(this.currentLookAt);
    this.post?.setCinematicDof?.(t < 3.35, dofFocus);

    if (t >= c.duration) {
      if (c.asha?.setGlowingEyes) c.asha.setGlowingEyes(false);
      this.cinematic = null;
      this.hud?.showSunriseEyeCutIn?.(false);
      this.hud?.showSunriseTitle?.(false);
      this.post?.setSpecialGrade?.(0);
      this.post?.setSpeedLines?.(0, 0xffffff);
      this.post?.setBloomStrength?.(0.50);
      this.post?.setCinematicDof?.(false);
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
  update(dt, player, lockTarget = null, world = null, enemies = null) {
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

    // Detect combat / crowd / boss / airborne / sprinting context for dynamic framing
    const hasTarget = !!(lockTarget && lockTarget.alive !== false && (lockTarget.hp === undefined || lockTarget.hp > 0));
    const tPos = hasTarget ? getEntityPos(lockTarget, this._vB) : null;
    const targetDist = hasTarget ? pPos.distanceTo(tPos) : 999;
    const isBossFight = !!(hasTarget && (lockTarget.role === 'vex' || (lockTarget.height || 0) >= 2.8));

    // Count nearby active enemies within 6 m on rooftop so we widen +1.2 m only when surrounded by 2+
    let nearbyEnemies = 0;
    if (Array.isArray(enemies)) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.alive === false || e.isAlive === false || (e.hp !== undefined && e.hp <= 0)) continue;
        if (e.visible === false || (e.root && !e.root.visible)) continue;
        const ep = getEntityPos(e, this._vE);
        if (pPos.distanceTo(ep) <= 6.0) nearbyEnemies++;
      }
    }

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
      if (Math.abs(diff) > 0.45) {
        this.yaw += diff * Math.min(1, safeDt * 1.15);
      }
    }

    // Tight third-person follow (3.55 m); widen +1.2 m only when 2+ enemies are within 6 m;
    // in the boss fight pull back cleanly so 3.2 m VEX stays fully in frame!
    let desiredDist = this.baseDistance;
    if (isBossFight) {
      desiredDist = THREE.MathUtils.clamp(5.2 + Math.min(targetDist, 8) * 0.22, 5.2, 6.9);
    } else if (nearbyEnemies >= 2) {
      desiredDist = this.baseDistance + this.crowdExtraDistance; // ~4.75 m
    }
    if (isAirCombat) {
      desiredDist += Math.min(1.5, maxAirHeight * 0.36);
    }
    this.currentDistance = THREE.MathUtils.lerp(this.currentDistance, desiredDist, Math.min(1, safeDt * 4.2));

    // Sprint FOV kick (58 -> 68 deg) + air combat punch
    let targetFov = isSprinting ? this.sprintFov : this.baseFov;
    if (isAirCombat) targetFov = Math.max(targetFov, 63);
    this.currentFov = THREE.MathUtils.lerp(this.currentFov, targetFov, Math.min(1, safeDt * 6.5));

    // Dynamic Dutch roll during high-flying air juggles
    const desiredRoll = isAirCombat ? Math.sin(this.yaw) * 0.032 : 0;
    this.currentRoll = THREE.MathUtils.lerp(this.currentRoll, desiredRoll, Math.min(1, safeDt * 5.0));

    // Effective pitch dips slightly upward during air launches or close boss clash
    const bossPitchAdj = isBossFight ? 0.05 : 0;
    const effectivePitch = THREE.MathUtils.clamp(
      this.pitch - bossPitchAdj - (isAirCombat ? Math.min(0.24, maxAirHeight * 0.065) : 0),
      -0.34,
      0.85
    );

    // Compute orbital camera offset behind yaw + subtle right-shoulder offset (~0.35 m)
    const horizDist = Math.cos(effectivePitch) * this.currentDistance;
    const vertDist = Math.sin(effectivePitch) * this.currentDistance;
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);
    const shoulder = isBossFight ? this.shoulderOffset * 0.6 : this.shoulderOffset;

    // Look at ASHA's chest/upper back (~1.30 m), softly biased toward locked target / tall VEX
    this._desiredLook.set(
      pPos.x + rightX * (shoulder * 0.55),
      pPos.y + 1.30,
      pPos.z + rightZ * (shoulder * 0.55)
    );
    if (hasTarget && targetDist < 15) {
      const bias = isBossFight ? 0.34 : (isAirCombat ? 0.36 : 0.20);
      const targetLookY = isBossFight ? tPos.y + 1.95 : tPos.y + 1.30;
      this._desiredLook.lerp(this._vD.set(tPos.x, targetLookY, tPos.z), bias);
    }
    if (isAirCombat) {
      this._desiredLook.y += Math.min(1.2, maxAirHeight * 0.25);
    }

    // Height stays around 1.75–2.0 m behind ASHA in normal stance
    this._desiredPos.set(
      pPos.x - Math.sin(this.yaw) * horizDist + rightX * shoulder,
      pPos.y + 1.30 + vertDist + (isBossFight ? 0.55 : 0.12),
      pPos.z - Math.cos(this.yaw) * horizDist + rightZ * shoulder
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
