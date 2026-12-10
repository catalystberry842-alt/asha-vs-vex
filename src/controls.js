/**
 * Desktop PC Keyboard + Mouse (primary) and HTML5 Gamepad API (secondary) input controller.
 * - PointerLock mouse look on canvas click during gameplay, with arrow-key + middle-drag fallback.
 * - 160ms input buffer window for responsive Sifu / Arkham-style combat chaining.
 * - Zero mobile/touch controls.
 */

const BUFFER_WINDOW_MS = 160;
const STICK_DEADZONE = 0.16;
const TRIGGER_THRESHOLD = 0.35;
const MOUSE_LOOK_SCALE = 1.0; // pixel-equivalent deltas consumed by CameraAndCinematics.addLookDelta
const ARROW_TURN_SPEED_PX = 820; // px/s (~2.13 rad/s at 0.0026 rad/px)
const ARROW_PITCH_SPEED_PX = 620; // px/s (~1.36 rad/s at 0.0022 rad/px)
const GAMEPAD_TURN_SPEED_PX = 1080; // px/s (~2.8 rad/s)
const GAMEPAD_PITCH_SPEED_PX = 820; // px/s (~1.8 rad/s)

export class InputController {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.cb = callbacks;

    this.gameplayActive = false;
    this.pointerLocked = false;
    this._programmaticUnlock = false;
    this._lastPauseToggleMs = 0;

    // Keyboard & mouse state
    this.keys = new Set();
    this.mouseButtons = new Set();
    this._middleDragging = false;
    this._lastDragX = 0;
    this._lastDragY = 0;

    // Look accumulators (radians)
    this._lookDX = 0;
    this._lookDY = 0;

    // Block / parry timing
    this._blockHeldKeyboard = false;
    this._blockHeldGamepad = false;
    this._blockPressMs = 0;

    // 160ms timestamped action buffer: { action, time }
    this._buffer = [];

    // Gamepad state
    this.usingGamepad = false;
    this._gpPrevButtons = new Map();
    this._gpMoveX = 0;
    this._gpMoveY = 0;
    this._gpSprint = false;
    this._gpSpecialChordActive = false;

    // Bound listener refs for clean disposal
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onMouseDown = this._handleMouseDown.bind(this);
    this._onMouseUp = this._handleMouseUp.bind(this);
    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onContextMenu = this._handleContextMenu.bind(this);
    this._onPointerLockChange = this._handlePointerLockChange.bind(this);
    this._onPointerLockError = this._handlePointerLockError.bind(this);
    this._onBlur = this._handleBlur.bind(this);

    this._bindEvents();
  }

  _bindEvents() {
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('blur', this._onBlur);

    if (this.canvas) {
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      this.canvas.addEventListener('contextmenu', this._onContextMenu);
    }

    document.addEventListener('pointerlockchange', this._onPointerLockChange);
    document.addEventListener('pointerlockerror', this._onPointerLockError);
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('blur', this._onBlur);

    if (this.canvas) {
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    }

    document.removeEventListener('pointerlockchange', this._onPointerLockChange);
    document.removeEventListener('pointerlockerror', this._onPointerLockError);
  }

  setGameplayActive(active) {
    this.gameplayActive = !!active;
    if (!this.gameplayActive) {
      this.clearBuffer();
      this._middleDragging = false;
      this.releasePointerLock();
    }
  }

  requestPointerLock() {
    if (!this.canvas || !this.canvas.requestPointerLock) return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const res = this.canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {
          // Graceful fallback when PointerLock is unavailable (e.g. automated browsers)
        });
      }
    } catch {
      // Ignore in environments that restrict PointerLock
    }
  }

  releasePointerLock() {
    if (document.pointerLockElement) {
      this._programmaticUnlock = true;
      try {
        document.exitPointerLock();
      } catch {
        // Ignore
      }
    }
  }

  _handlePointerLockChange() {
    const wasLocked = this.pointerLocked;
    this.pointerLocked = document.pointerLockElement === this.canvas;
    this.cb.onPointerLockChange?.(this.pointerLocked);

    if (wasLocked && !this.pointerLocked) {
      if (this._programmaticUnlock) {
        this._programmaticUnlock = false;
        return;
      }
      // Pressing Esc while pointer-locked exits PointerLock in browsers without always
      // dispatching a keydown Escape event — open pause menu reliably.
      if (this.gameplayActive) {
        this._triggerPauseToggle();
      }
    }
  }

  _handlePointerLockError() {
    this.pointerLocked = false;
  }

  _triggerPauseToggle() {
    const now = performance.now();
    if (now - this._lastPauseToggleMs < 140) return;
    this._lastPauseToggleMs = now;
    this.cb.onTogglePause?.();
  }

  _handleBlur() {
    this.keys.clear();
    this.mouseButtons.clear();
    this._blockHeldKeyboard = false;
    this._middleDragging = false;
  }

  _handleContextMenu(e) {
    e.preventDefault();
  }

  _handleKeyDown(e) {
    const code = e.code;
    this.usingGamepad = false;

    // Always prevent Tab focus escape and arrow/space page scrolling while in canvas app
    if (
      code === 'Tab' ||
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      if (this.gameplayActive || code === 'Tab') {
        e.preventDefault();
      }
    }

    if (e.repeat) return;
    this.keys.add(code);
    this.cb.onAnyGesture?.();

    // Global hotkeys
    if (code === 'KeyM') {
      this.cb.onToggleMute?.();
      return;
    }

    if (code === 'Escape' || code === 'KeyP') {
      this._triggerPauseToggle();
      return;
    }

    if (!this.gameplayActive) {
      if (code === 'Enter' || code === 'Space') {
        this.cb.onConfirmMenu?.();
      }
      return;
    }

    // Gameplay bindings
    switch (code) {
      case 'Space':
        this.bufferAction('jump');
        break;
      case 'ControlLeft':
      case 'ControlRight':
      case 'KeyC':
        this.bufferAction('dodge');
        break;
      case 'KeyE':
        this.bufferAction('heavy');
        break;
      case 'KeyQ':
        this._blockHeldKeyboard = true;
        this._blockPressMs = performance.now();
        this.bufferAction('parry');
        break;
      case 'KeyF':
        this.bufferAction('special');
        break;
      case 'KeyT':
        this.bufferAction('taunt');
        break;
      case 'Tab':
        this.cb.onRecenterCamera?.();
        break;
      default:
        break;
    }
  }

  _handleKeyUp(e) {
    const code = e.code;
    this.keys.delete(code);
    if (code === 'KeyQ') {
      this._blockHeldKeyboard = false;
    }
  }

  _handleMouseDown(e) {
    this.usingGamepad = false;
    this.cb.onAnyGesture?.();

    if (!this.gameplayActive) return;

    this.mouseButtons.add(e.button);

    // Middle mouse drag fallback for camera orbit when pointer lock is unavailable
    if (e.button === 1) {
      e.preventDefault();
      this._middleDragging = true;
      this._lastDragX = e.clientX;
      this._lastDragY = e.clientY;
      return;
    }

    // Lock pointer on canvas click during gameplay
    if (!this.pointerLocked) {
      this.requestPointerLock();
    }

    if (e.button === 0) {
      this.bufferAction('light');
    } else if (e.button === 2) {
      e.preventDefault();
      this.bufferAction('kick');
    }
  }

  _handleMouseUp(e) {
    this.mouseButtons.delete(e.button);
    if (e.button === 1) {
      this._middleDragging = false;
    }
  }

  _handleMouseMove(e) {
    if (!this.gameplayActive) return;

    if (this.pointerLocked) {
      // Clamp extreme single-frame browser pointer-lock jump spikes
      const mx = Math.max(-140, Math.min(140, e.movementX || 0));
      const my = Math.max(-140, Math.min(140, e.movementY || 0));
      this._lookDX += mx * MOUSE_LOOK_SCALE;
      this._lookDY += my * MOUSE_LOOK_SCALE;
    } else if (this._middleDragging) {
      const dx = e.clientX - this._lastDragX;
      const dy = e.clientY - this._lastDragY;
      this._lastDragX = e.clientX;
      this._lastDragY = e.clientY;
      this._lookDX += dx * MOUSE_LOOK_SCALE * 1.35;
      this._lookDY += dy * MOUSE_LOOK_SCALE * 1.35;
    }
  }

  // ===========================================================================
  // INPUT BUFFER (160 ms)
  // ===========================================================================
  bufferAction(action) {
    const now = performance.now();
    this._pruneBuffer(now);
    // Keep latest timestamp if same action is already queued so rapid taps stay crisp
    const idx = this._buffer.findIndex((entry) => entry.action === action);
    if (idx !== -1) {
      this._buffer.splice(idx, 1);
    }
    this._buffer.push({ action, time: now });
    if (this._buffer.length > 8) {
      this._buffer.shift();
    }
  }

  _pruneBuffer(now = performance.now()) {
    while (this._buffer.length > 0 && now - this._buffer[0].time > BUFFER_WINDOW_MS) {
      this._buffer.shift();
    }
  }

  peekBufferedAction(allowedActions = null) {
    this._pruneBuffer();
    if (!allowedActions) {
      return this._buffer.length > 0 ? this._buffer[0].action : null;
    }
    for (let i = 0; i < this._buffer.length; i++) {
      if (allowedActions.includes(this._buffer[i].action)) {
        return this._buffer[i].action;
      }
    }
    return null;
  }

  consumeBufferedAction(allowedActions = null) {
    this._pruneBuffer();
    if (!allowedActions) {
      return this._buffer.length > 0 ? this._buffer.shift().action : null;
    }
    for (let i = 0; i < this._buffer.length; i++) {
      if (allowedActions.includes(this._buffer[i].action)) {
        const [entry] = this._buffer.splice(i, 1);
        return entry.action;
      }
    }
    return null;
  }

  clearBuffer() {
    this._buffer.length = 0;
  }

  // ===========================================================================
  // PER-FRAME UPDATE (ARROW FALLBACK + HTML5 GAMEPAD API)
  // ===========================================================================
  update(dt) {
    this._pruneBuffer();

    // Arrow-key camera orbit fallback (works cleanly without PointerLock)
    if (this.gameplayActive) {
      if (this.keys.has('ArrowLeft')) this._lookDX -= ARROW_TURN_SPEED_PX * dt;
      if (this.keys.has('ArrowRight')) this._lookDX += ARROW_TURN_SPEED_PX * dt;
      if (this.keys.has('ArrowUp')) this._lookDY -= ARROW_PITCH_SPEED_PX * dt;
      if (this.keys.has('ArrowDown')) this._lookDY += ARROW_PITCH_SPEED_PX * dt;
    }

    this._pollGamepad(dt);
  }

  _applyDeadzone(val) {
    if (Math.abs(val) < STICK_DEADZONE) return 0;
    const sign = Math.sign(val);
    return sign * ((Math.abs(val) - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  }

  _pollGamepad(dt) {
    if (!navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    let pad = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) {
        pad = pads[i];
        break;
      }
    }
    if (!pad) {
      this._gpMoveX = 0;
      this._gpMoveY = 0;
      this._gpSprint = false;
      this._blockHeldGamepad = false;
      this._gpSpecialChordActive = false;
      return;
    }

    // Left stick movement
    const lx = this._applyDeadzone(pad.axes[0] || 0);
    const ly = this._applyDeadzone(pad.axes[1] || 0);
    this._gpMoveX = lx;
    this._gpMoveY = ly;

    // Right stick camera orbit
    const rx = this._applyDeadzone(pad.axes[2] || 0);
    const ry = this._applyDeadzone(pad.axes[3] || 0);
    if (Math.abs(lx) > 0 || Math.abs(ly) > 0 || Math.abs(rx) > 0 || Math.abs(ry) > 0) {
      this.usingGamepad = true;
    }
    if (this.gameplayActive && (rx !== 0 || ry !== 0)) {
      this._lookDX += rx * GAMEPAD_TURN_SPEED_PX * dt;
      this._lookDY += ry * GAMEPAD_PITCH_SPEED_PX * dt;
    }

    const isPressed = (idx) => {
      const btn = pad.buttons[idx];
      if (!btn) return false;
      return btn.pressed || btn.value > TRIGGER_THRESHOLD;
    };

    const wasPressed = (idx) => this._gpPrevButtons.get(idx) === true;
    const justPressed = (idx) => isPressed(idx) && !wasPressed(idx);

    // Start / Options (9): pause
    if (justPressed(9)) {
      this.usingGamepad = true;
      this.cb.onAnyGesture?.();
      this._triggerPauseToggle();
    }

    if (this.gameplayActive) {
      // Sprint: LB (4) or L3 (10)
      const lb = isPressed(4);
      const rb = isPressed(5);
      const l3 = isPressed(10);
      this._gpSprint = (lb && !rb) || l3;

      // Sunrise Finale chord: RB + LB
      if (lb && rb) {
        if (!this._gpSpecialChordActive) {
          this._gpSpecialChordActive = true;
          this.usingGamepad = true;
          this.bufferAction('special');
        }
      } else {
        this._gpSpecialChordActive = false;
      }

      // Block / Parry: LT / L2 (6)
      const lt = isPressed(6);
      if (lt && !this._blockHeldGamepad) {
        this.usingGamepad = true;
        this._blockPressMs = performance.now();
        this.bufferAction('parry');
      }
      this._blockHeldGamepad = lt;

      if (justPressed(0)) {
        this.usingGamepad = true;
        this.bufferAction('jump');
      }
      if (justPressed(1)) {
        this.usingGamepad = true;
        this.bufferAction('dodge');
      }
      if (justPressed(2)) {
        this.usingGamepad = true;
        this.bufferAction('light');
      }
      if (justPressed(3)) {
        this.usingGamepad = true;
        this.bufferAction('kick');
      }
      if (justPressed(7)) {
        this.usingGamepad = true;
        this.bufferAction('heavy');
      }
      if (justPressed(11)) {
        this.usingGamepad = true;
        this.cb.onRecenterCamera?.();
      }
      if (justPressed(12)) {
        this.usingGamepad = true;
        this.bufferAction('taunt');
      }
    } else if (justPressed(0)) {
      this.usingGamepad = true;
      this.cb.onAnyGesture?.();
      this.cb.onConfirmMenu?.();
    }

    for (let i = 0; i < pad.buttons.length; i++) {
      this._gpPrevButtons.set(i, isPressed(i));
    }
  }

  // ===========================================================================
  // PUBLIC QUERIES
  // ===========================================================================

  /**
   * Returns camera-relative movement intent:
   * - right: -1 (A/Left) to +1 (D/Right)
   * - forward: -1 (S/Back) to +1 (W/Forward)
   * - x: alias for right, y: -forward (stick-style)
   * - magnitude: 0..1
   */
  getMoveVector() {
    let right = this._gpMoveX;
    let forward = -this._gpMoveY;

    if (this.keys.has('KeyD')) right += 1;
    if (this.keys.has('KeyA')) right -= 1;
    if (this.keys.has('KeyW')) forward += 1;
    if (this.keys.has('KeyS')) forward -= 1;

    const len = Math.hypot(right, forward);
    if (len > 1) {
      right /= len;
      forward /= len;
    }

    return {
      right,
      forward,
      x: right,
      y: -forward,
      magnitude: Math.min(1, len),
    };
  }

  isSprinting() {
    return (
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this._gpSprint
    );
  }

  isBlocking() {
    return this._blockHeldKeyboard || this._blockHeldGamepad;
  }

  getBlockPressAgeMs() {
    if (!this.isBlocking()) return Infinity;
    return performance.now() - this._blockPressMs;
  }

  consumeLookDelta() {
    const dx = this._lookDX;
    const dy = this._lookDY;
    this._lookDX = 0;
    this._lookDY = 0;
    return { dx, dy };
  }

  /**
   * Programmatic camera orbit helper (for debug/verification hooks).
   */
  injectLookDelta(dx, dy) {
    this._lookDX += dx;
    this._lookDY += dy;
  }
}
