/**
 * VEX AI controller running on the fixed 60 Hz simulation tick.
 * - Approach to 1.3 m
 * - Attack weighted random: jab 40%, kick 30%, combo 15%, special 15%
 * - Block 25% of the time when player attacks
 * - Retreat 0.6 s after a combo
 * - 0.35 s reaction delay
 */
export class VexAI {
  constructor() {
    this.reactionTimer = 0.35;
    this.retreatTimer = 0;
    this.blockTimer = 0;
    this.attackCooldown = 0.25;
    this.lastPlayerAttacking = false;
    this.currentIntent = 'idle';
    this.eventLog = [];
    this.seen = { approach: 0, attack: 0, block: 0, retreat: 0 };
  }

  reset() {
    this.reactionTimer = 0.35;
    this.retreatTimer = 0;
    this.blockTimer = 0;
    this.attackCooldown = 0.3;
    this.lastPlayerAttacking = false;
    this.currentIntent = 'idle';
  }

  clearLog() {
    this.eventLog.length = 0;
    this.seen.approach = 0;
    this.seen.attack = 0;
    this.seen.block = 0;
    this.seen.retreat = 0;
  }

  _log(type, detail, t) {
    if (this.seen[type] !== undefined) this.seen[type]++;
    if (this.eventLog.length < 240) {
      this.eventLog.push({ t: +t.toFixed(2), type, detail });
    }
  }

  /**
   * Returns { moveX: -1..1, action: null | 'jab'|'kick'|'combo'|'special', block: bool }
   */
  update(dt, elapsed, vex, asha) {
    const out = { moveX: 0, action: null, block: false };
    if (vex.state === 'ko' || asha.state === 'ko') return out;

    const dx = asha.pos.x - vex.pos.x;
    const dist = Math.abs(dx);
    const dirToAsha = dx >= 0 ? 1 : -1;

    if (this.attackCooldown > 0) this.attackCooldown -= dt;

    // 1. Detect player attack start -> 25% chance to block (with reaction window)
    const playerAtk = asha.isAttacking();
    if (playerAtk && !this.lastPlayerAttacking && dist < 2.9 && vex.canAct()) {
      if (Math.random() < 0.25) {
        this.blockTimer = 0.48;
        this._log('block', `dist=${dist.toFixed(2)}`, elapsed);
      }
    }
    this.lastPlayerAttacking = playerAtk;

    if (this.blockTimer > 0) {
      this.blockTimer -= dt;
      out.block = true;
      this.currentIntent = 'block';
      return out;
    }

    // Busy animating an attack or hit stun (do not consume post-combo retreat timer yet!)
    if (!vex.canAct()) return out;

    // 2. Retreat for 0.6 s after finishing a combo
    if (this.retreatTimer > 0) {
      this.retreatTimer -= dt;
      out.moveX = -dirToAsha;
      if (this.currentIntent !== 'retreat') {
        this.currentIntent = 'retreat';
        this._log('retreat', `dist=${dist.toFixed(2)}`, elapsed);
      }
      return out;
    }

    // 3. Approach until within 1.3 m
    if (dist > 1.3) {
      out.moveX = dirToAsha;
      this.reactionTimer = Math.max(0.12, this.reactionTimer - dt * 0.5);
      if (this.currentIntent !== 'approach') {
        this.currentIntent = 'approach';
        this._log('approach', `dist=${dist.toFixed(2)}`, elapsed);
      }
      return out;
    }

    // 4. Within striking range: wait 0.35 s reaction delay, then pick weighted attack
    if (this.reactionTimer > 0) {
      this.reactionTimer -= dt;
      return out;
    }
    if (this.attackCooldown > 0) return out;

    const r = Math.random();
    let move;
    if (r < 0.40) move = 'jab';
    else if (r < 0.70) move = 'kick';
    else if (r < 0.85) move = 'combo';
    else move = 'special';

    out.action = move;
    this.currentIntent = 'attack';
    this.reactionTimer = 0.35;
    this.attackCooldown = move === 'special' ? 0.55 : move === 'combo' ? 0.45 : 0.18;
    if (move === 'combo') {
      // Trigger 0.6s retreat right after combo completes
      this.retreatTimer = 0.6;
    }
    this._log('attack', move, elapsed);
    return out;
  }
}
