import * as THREE from 'three';

const _toPlayer = new THREE.Vector3();
const _move = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _sep = new THREE.Vector3();

// Per-thug AI runtime state keyed by fighter.id
const thugBrains = new Map();

// Arkham-style token pool for rooftop thugs
const tokenState = {
  holders: new Set(),
  globalCooldown: 0.4,
};

// VEX Boss AI state
const vexBrain = {
  phase: 1, // 1: 100-65%, 2: 65-30%, 3: 30-0%
  attackCooldown: 0.85,
  telegraphTimer: 0,
  queuedMove: null,
  rushState: 'none', // 'none' | 'windup' | 'charging'
  rushTimer: 0,
  rushDir: new THREE.Vector3(0, 0, 1),
  rushCooldown: 4.5,
  auraTimer: 0,
  strafeSign: 1,
  strafeTimer: 2.0,
};

export function resetAIState() {
  thugBrains.clear();
  tokenState.holders.clear();
  tokenState.globalCooldown = 0.5;

  vexBrain.phase = 1;
  vexBrain.attackCooldown = 0.9;
  vexBrain.telegraphTimer = 0;
  vexBrain.queuedMove = null;
  vexBrain.rushState = 'none';
  vexBrain.rushTimer = 0;
  vexBrain.rushDir.set(0, 0, 1);
  vexBrain.rushCooldown = 4.2;
  vexBrain.auraTimer = 0;
  vexBrain.strafeSign = 1;
  vexBrain.strafeTimer = 2.0;
}

function getThugBrain(thug) {
  let b = thugBrains.get(thug.id);
  if (!b) {
    b = {
      orbitSign: thug.variant % 2 === 0 ? 1 : -1,
      orbitSwitchTimer: 2.0 + Math.random() * 2.5,
      preferredOrbitDist: 3.9 + (thug.variant % 3) * 0.6,
      attackRange: thug.variant === 2 ? 1.95 : 2.35,
      attackCooldown: 0.6 + thug.variant * 0.4,
      telegraphTimer: 0,
      queuedMove: null,
      blockTimer: 0,
      tauntCooldown: 4.0 + Math.random() * 4.0,
      tokenTimer: 0,
    };
    thugBrains.set(thug.id, b);
  }
  return b;
}

/**
 * Arkham-style coordinated Thug AI:
 * - At most 1–2 thugs hold attack tokens at a time while others circle/taunt/guard.
 * - Clear windup telegraphs before swinging so ASHA can parry or dodge cleanly.
 * - Reacts cleanly to launches, air-juggles, parries, and KO.
 */
export function updateThugAI(thugs, player, combat, dt, world) {
  if (!player || !player.isAlive || !thugs || thugs.length === 0) return;

  const aliveThugs = thugs.filter((t) => t && t.visible && t.isAlive);
  if (aliveThugs.length === 0) return;

  if (tokenState.globalCooldown > 0) {
    tokenState.globalCooldown = Math.max(0, tokenState.globalCooldown - dt);
  }

  // Release tokens from KO'd, stunned, airborne, or expired thugs
  for (const id of Array.from(tokenState.holders)) {
    const holder = aliveThugs.find((t) => t.id === id);
    if (!holder || holder.state === 'hit' || holder.launched || !holder.grounded) {
      tokenState.holders.delete(id);
    }
  }

  // Maximum simultaneous attackers: 1 normally, up to 2 when all 3 thugs are active
  const maxTokens = aliveThugs.length >= 3 ? 2 : 1;

  // Assign an attack token to the closest ready thug if slot open
  if (tokenState.holders.size < maxTokens && tokenState.globalCooldown <= 0) {
    let candidate = null;
    let bestDist = Infinity;
    for (const t of aliveThugs) {
      if (tokenState.holders.has(t.id)) continue;
      if (t.state === 'hit' || t.state === 'ko' || !t.grounded || t.launched) continue;
      const b = getThugBrain(t);
      if (b.attackCooldown > 0) continue;
      const d = t.position.distanceTo(player.position);
      if (d < bestDist) {
        bestDist = d;
        candidate = t;
      }
    }
    if (candidate) {
      tokenState.holders.add(candidate.id);
      const b = getThugBrain(candidate);
      b.tokenTimer = 3.2;
      tokenState.globalCooldown = 0.75;
    }
  }

  for (const thug of aliveThugs) {
    const b = getThugBrain(thug);
    b.attackCooldown = Math.max(0, b.attackCooldown - dt);
    b.tauntCooldown = Math.max(0, b.tauntCooldown - dt);
    b.orbitSwitchTimer -= dt;
    if (b.orbitSwitchTimer <= 0) {
      b.orbitSign *= -1;
      b.orbitSwitchTimer = 2.4 + Math.random() * 2.4;
    }

    // Never override stun, air-juggle, knockdown, or active attacks
    if (!thug.grounded || thug.launched || thug.state === 'hit' || thug.state === 'ko') {
      b.telegraphTimer = 0;
      b.queuedMove = null;
      thug.setBlock(false);
      continue;
    }

    if (thug.isAttacking || thug.state === 'taunt') {
      continue;
    }

    _toPlayer.subVectors(player.position, thug.position);
    _toPlayer.y = 0;
    const dist = _toPlayer.length();
    if (dist > 1e-4) _toPlayer.divideScalar(dist);
    else _toPlayer.set(0, 0, 1);

    // Compute separation from other thugs so they flank cleanly instead of clumping
    _sep.set(0, 0, 0);
    for (const other of aliveThugs) {
      if (other === thug) continue;
      const dx = thug.position.x - other.position.x;
      const dz = thug.position.z - other.position.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > 1e-4 && dSq < 4.8) {
        const d = Math.sqrt(dSq);
        const push = (2.2 - d) / 2.2;
        if (push > 0) {
          _sep.x += (dx / d) * push * 1.4;
          _sep.z += (dz / d) * push * 1.4;
        }
      }
    }

    // Handle active block timer
    if (b.blockTimer > 0) {
      b.blockTimer -= dt;
      thug.facePoint(player.position, false);
      thug.setBlock(true);
      if (b.blockTimer <= 0) {
        thug.setBlock(false);
      }
      continue;
    }

    // Occasional reactive block if player swings right next to a non-telegraphing thug
    if (player.isAttacking && dist < 2.8 && b.telegraphTimer <= 0 && b.attackCooldown <= 0.3 && Math.random() < 0.018) {
      b.blockTimer = 0.65;
      thug.setBlock(true);
      thug.facePoint(player.position, true);
      continue;
    }

    const hasToken = tokenState.holders.has(thug.id);

    // Readable telegraph countdown before swinging!
    if (b.telegraphTimer > 0) {
      b.telegraphTimer -= dt;
      thug.facePoint(player.position, false);
      thug.applyMovement(null, false, dt);
      thug.telegraphTimer = b.telegraphTimer;
      if (b.telegraphTimer <= 0 && b.queuedMove) {
        const move = b.queuedMove;
        b.queuedMove = null;
        thug.telegraphType = null;
        thug.startAttack(move, _toPlayer, dist > b.attackRange * 0.85 ? 2.0 : 0.4);
        b.attackCooldown = move === 'hook_punch' ? 1.8 : 1.25;
        tokenState.holders.delete(thug.id);
        tokenState.globalCooldown = Math.max(tokenState.globalCooldown, 0.55);
      }
      continue;
    }

    if (hasToken) {
      b.tokenTimer -= dt;
      if (b.tokenTimer <= 0) {
        tokenState.holders.delete(thug.id);
        b.attackCooldown = 0.8;
        continue;
      }

      if (dist > b.attackRange) {
        // Sprint/run in toward ASHA
        _move.copy(_toPlayer).addScaledVector(_sep, 0.55);
        if (_move.lengthSq() > 1e-4) _move.normalize();
        thug.applyMovement(_move, dist > 5.5, dt);
      } else {
        // Choose variant-appropriate attack & enter readable windup telegraph!
        const r = Math.random();
        let move = 'cross_punch';
        if (thug.variant === 0) {
          // Sword thug: wide slashes & heavy hook
          move = r < 0.45 ? 'hook_punch' : r < 0.82 ? 'cross_punch' : 'mma_kick';
        } else if (thug.variant === 1) {
          // Heavy Metal Pipe thug: crushing swings & kicks
          move = r < 0.52 ? 'hook_punch' : r < 0.82 ? 'mma_kick' : 'cross_punch';
        } else {
          // Bare-handed brawler: fast jabs, combos, kicks
          move = r < 0.42 ? 'cross_punch' : r < 0.72 ? 'punch_combo' : 'mma_kick';
        }
        b.queuedMove = move;
        b.telegraphTimer = move === 'hook_punch' ? 0.42 : 0.30;
        thug.telegraphTimer = b.telegraphTimer;
        thug.telegraphType = move === 'hook_punch' ? 'heavy' : 'normal';
        thug.facePoint(player.position, false);
        thug.applyMovement(null, false, dt);
      }
    } else {
      // Circling / flanking without attack token
      _tangent.set(-_toPlayer.z * b.orbitSign, 0, _toPlayer.x * b.orbitSign);
      const radialErr = dist - b.preferredOrbitDist;
      _move
        .copy(_tangent)
        .multiplyScalar(0.75)
        .addScaledVector(_toPlayer, THREE.MathUtils.clamp(radialErr * 0.45, -0.7, 0.85))
        .addScaledVector(_sep, 0.9);

      if (_move.lengthSq() > 0.04) {
        _move.normalize().multiplyScalar(0.48); // Walk/prowl speed while circling
        thug.applyMovement(_move, false, dt);
        thug.facePoint(player.position, false);
      } else {
        thug.applyMovement(null, false, dt);
        thug.facePoint(player.position, false);
      }

      // Occasional intimidating taunt from outer ring
      if (b.tauntCooldown <= 0 && dist > 3.6 && dist < 7.5 && Math.random() < 0.008) {
        thug.startTaunt();
        b.tauntCooldown = 7.5 + Math.random() * 4.0;
      }
    }
  }
}

/**
 * Massive VEX Boss AI (3 Phases: 100% -> 65% -> 30% HP):
 * - Phase transitions trigger `mutant_roaring` with exploding neon-green aura & knockback wave!
 * - Heavy `hook_punch` ground slams erupt neon-green spikes & knock nearby props!
 * - High-speed Charging Rush triggers neon-green screen-edge speed lines!
 * - Mixes `cross_punch`, `punch_combo`, `hook_punch`, `hurricane_kick`, and `dodging`.
 */
export function updateVexAI(vex, player, combat, dt, world, vfx, audio) {
  if (!vex || !vex.visible || !vex.isAlive || !player || !player.isAlive) {
    combat?.post?.setSpeedLines?.(0, 0x39ff14);
    return;
  }

  const hpRatio = vex.hp / Math.max(1, vex.maxHp);

  // Check 3-phase transitions: 65% HP -> Phase 2, 30% HP -> Phase 3!
  const desiredPhase = hpRatio <= 0.30 ? 3 : hpRatio <= 0.65 ? 2 : 1;
  vex.phase = vexBrain.phase;
  if (desiredPhase > vexBrain.phase && vex.state !== 'roar') {
    vexBrain.phase = desiredPhase;
    vex.phase = desiredPhase;
    vexBrain.rushState = 'none';
    vexBrain.telegraphTimer = 0;
    vexBrain.queuedMove = null;
    vexBrain.attackCooldown = 0.6;
    combat?.post?.setSpeedLines?.(0, 0x39ff14);

    // Supercharge VEX's neon-green chest reactor & arm glow
    vex.attachments.setVexGlowIntensity?.(desiredPhase === 3 ? 2.1 : 1.55);
    vex.startRoar(2.2);
    vfx?.spawnVexAura?.(vex.position, desiredPhase === 3 ? 2.0 : 1.5);
    vfx?.spawnVexLandingDust?.(vex.position);
    world?.triggerShockwave?.(vex.position, 26, 11.0);
    audio?.playVexRoar?.();
    combat?.hud?.showBanner?.(
      desiredPhase === 3 ? 'VEX UNLEASHED — FINAL PHASE!' : 'VEX ENRAGED — PHASE 2!',
      2.2
    );

    // Knock ASHA back if she is right next to his roar shockwave
    const dPlayer = player.position.distanceTo(vex.position);
    if (dPlayer < 5.5 && !player.isInvulnerable) {
      _toPlayer.subVectors(player.position, vex.position).setY(0).normalize();
      player.receiveHit({
        attacker: vex,
        damage: 8,
        knockbackDir: _toPlayer,
        knockback: 11.5,
        liftY: 3.0,
        heavy: true,
        unblockable: true,
      });
    }
    return;
  }

  // Ambient green aura bursts in Phase 2 & 3
  if (vexBrain.phase >= 2) {
    vexBrain.auraTimer -= dt;
    if (vexBrain.auraTimer <= 0) {
      vexBrain.auraTimer = vexBrain.phase === 3 ? 0.55 : 1.1;
      vfx?.spawnVexAura?.(vex.position, vexBrain.phase === 3 ? 1.25 : 0.8);
    }
  }

  vexBrain.attackCooldown = Math.max(0, vexBrain.attackCooldown - dt);
  vexBrain.rushCooldown = Math.max(0, vexBrain.rushCooldown - dt);
  vexBrain.strafeTimer -= dt;
  if (vexBrain.strafeTimer <= 0) {
    vexBrain.strafeSign *= -1;
    vexBrain.strafeTimer = 1.8 + Math.random() * 1.6;
  }

  // Wait out roar, hit stun, dodge, or active attacks
  if (vex.state === 'roar' || vex.state === 'hit' || vex.state === 'dodge' || vex.isAttacking) {
    if (vexBrain.rushState !== 'charging') {
      combat?.post?.setSpeedLines?.(0, 0x39ff14);
    }
    return;
  }

  _toPlayer.subVectors(player.position, vex.position);
  _toPlayer.y = 0;
  const dist = _toPlayer.length();
  if (dist > 1e-4) _toPlayer.divideScalar(dist);
  else _toPlayer.set(0, 0, 1);

  // HIGH-SPEED CHARGING RUSH (Phase 2 & 3 — triggers green screen-edge speed lines!)
  if (vexBrain.rushState === 'windup') {
    vexBrain.rushTimer -= dt;
    vex.facePoint(player.position, false);
    vex.applyMovement(null, false, dt);
    vexBrain.rushDir.copy(_toPlayer);
    vex.telegraphTimer = vexBrain.rushTimer;
    vex.telegraphType = 'unblockable';

    if (vexBrain.rushTimer <= 0) {
      vexBrain.rushState = 'charging';
      vexBrain.rushTimer = 0.85;
      vex.state = 'rush';
      vex.playClip('running', 0.08, 1.85, true);
      vfx?.spawnVexAura?.(vex.position, 1.4);
      audio?.playVexRoar?.();
      combat?.post?.setSpeedLines?.(0.92, 0x39ff14);
      combat?.camera?.addShake?.(0.35);
    }
    return;
  }

  if (vexBrain.rushState === 'charging') {
    vexBrain.rushTimer -= dt;
    // Slight steering while bull-rushing at high speed!
    vexBrain.rushDir.lerp(_toPlayer, Math.min(1, dt * 2.2)).normalize();
    vex.setYaw(Math.atan2(vexBrain.rushDir.x, vexBrain.rushDir.z), false);
    const chargeSpeed = vexBrain.phase === 3 ? 17.5 : 15.0;
    vex.velocity.x = vexBrain.rushDir.x * chargeSpeed;
    vex.velocity.z = vexBrain.rushDir.z * chargeSpeed;
    combat?.post?.setSpeedLines?.(0.92, 0x39ff14);

    // Impact into ASHA or end rush with devastating ground slam!
    if (dist <= 3.1 || vexBrain.rushTimer <= 0) {
      vexBrain.rushState = 'none';
      vex.state = 'idle';
      vex.telegraphType = null;
      combat?.post?.setSpeedLines?.(0, 0x39ff14);
      vex.startAttack('hook_punch', vexBrain.rushDir, 3.0);
      vexBrain.attackCooldown = vexBrain.phase === 3 ? 0.95 : 1.35;
      vexBrain.rushCooldown = vexBrain.phase === 3 ? 5.2 : 7.0;
    }
    return;
  }

  // Telegraph windup for normal/heavy boss attacks
  if (vexBrain.telegraphTimer > 0) {
    vexBrain.telegraphTimer -= dt;
    vex.facePoint(player.position, false);
    vex.applyMovement(null, false, dt);
    vex.telegraphTimer = vexBrain.telegraphTimer;
    if (vexBrain.telegraphTimer <= 0 && vexBrain.queuedMove) {
      const move = vexBrain.queuedMove;
      vexBrain.queuedMove = null;
      vex.telegraphType = null;
      vex.startAttack(move, _toPlayer, dist > 3.2 ? 3.0 : 1.0);
      const phaseSpeedup = vexBrain.phase === 3 ? 0.72 : vexBrain.phase === 2 ? 0.86 : 1.0;
      vexBrain.attackCooldown = (move === 'hook_punch' || move === 'hurricane_kick' ? 1.45 : 1.0) * phaseSpeedup;
    }
    return;
  }

  // Occasional tactical sidestep dodge if ASHA unleashes heavy attacks in Phase 2/3
  if (vexBrain.phase >= 2 && player.currentMove === 'hook_punch' && dist < 4.0 && Math.random() < 0.025) {
    _tangent.set(-_toPlayer.z * vexBrain.strafeSign, 0, _toPlayer.x * vexBrain.strafeSign);
    vex.startDodge(_tangent);
    return;
  }

  // Trigger High-Speed Charging Rush when at mid/far distance in Phase 2 & 3!
  if (vexBrain.phase >= 2 && vexBrain.rushCooldown <= 0 && dist >= 5.2 && dist <= 18.0) {
    vexBrain.rushState = 'windup';
    vexBrain.rushTimer = 0.55;
    vex.facePoint(player.position, true);
    vfx?.spawnVexAura?.(vex.position, 1.3);
    combat?.hud?.showBanner?.('VEX CHARGING — DODGE!', 1.2);
    return;
  }

  // Approach ASHA until within massive melee reach (~3.2m)
  const meleeRange = 3.25;
  if (dist > meleeRange) {
    const sprintChase = vexBrain.phase >= 2 || dist > 6.5;
    vex.applyMovement(_toPlayer, sprintChase, dt);
    return;
  }

  // Within melee range: wait cooldown while menacingly strafing, then pick move!
  if (vexBrain.attackCooldown > 0) {
    _tangent.set(-_toPlayer.z * vexBrain.strafeSign, 0, _toPlayer.x * vexBrain.strafeSign).multiplyScalar(0.45);
    vex.applyMovement(_tangent, false, dt);
    vex.facePoint(player.position, false);
    return;
  }

  const r = Math.random();
  let move;
  if (vexBrain.phase === 1) {
    if (r < 0.34) move = 'cross_punch';
    else if (r < 0.62) move = 'punch_combo';
    else if (r < 0.88) move = 'hook_punch';
    else move = 'mma_kick';
  } else if (vexBrain.phase === 2) {
    if (r < 0.22) move = 'cross_punch';
    else if (r < 0.48) move = 'punch_combo';
    else if (r < 0.78) move = 'hook_punch';
    else move = 'hurricane_kick';
  } else {
    if (r < 0.18) move = 'cross_punch';
    else if (r < 0.46) move = 'punch_combo';
    else if (r < 0.76) move = 'hook_punch';
    else move = 'hurricane_kick';
  }

  vexBrain.queuedMove = move;
  vexBrain.telegraphTimer = move === 'hook_punch' ? 0.44 : move === 'hurricane_kick' ? 0.36 : 0.24;
  vex.telegraphTimer = vexBrain.telegraphTimer;
  vex.telegraphType = move === 'hook_punch' ? 'unblockable' : 'heavy';
  vex.facePoint(player.position, false);
  vex.applyMovement(null, false, dt);
}
