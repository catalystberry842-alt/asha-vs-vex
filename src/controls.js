/**
 * Multi-touch pointer controls (110 px virtual joystick + JAB/KICK/BLOCK/SPECIAL 64 px buttons,
 * double-tap JAB <= 250 ms -> COMBO) + full desktop keyboard support + haptics + orientation lock.
 */
export class InputController {
  constructor(callbacks) {
    this.cb = callbacks;
    this.keys = new Set();

    // Virtual joystick normalized state (-1..1)
    this.joyX = 0;
    this.joyY = 0;
    this.joyPointerId = null;
    this.joyOriginX = 0;
    this.joyOriginY = 0;
    this.joyMaxR = 42;

    // Combat input state
    this.blockHeldTouch = false;
    this.lastJabTapMs = 0;
    this.queuedActions = [];

    this.joyZone = document.getElementById('joystick-zone');
    this.joyRing = document.getElementById('joystick-ring');
    this.joyKnob = document.getElementById('joystick-knob');

    this._bindKeyboard();
    this._bindTouch();
    this._bindOrientation();
  }

  vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch {
      // Ignore on unsupported browsers
    }
  }

  tryLockLandscape() {
    try {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    } catch {
      // Safari iOS ignores lock silently
    }
  }

  _bindOrientation() {
    const dismiss = document.getElementById('btn-dismiss-portrait');
    const hint = document.getElementById('portrait-hint');
    if (dismiss && hint) {
      dismiss.addEventListener('click', () => {
        hint.classList.add('dismissed');
        this.tryLockLandscape();
      });
    }
    // Block iOS double-tap zoom globally
    let lastTouchEnd = 0;
    document.addEventListener(
      'touchend',
      (e) => {
        const now = performance.now();
        if (now - lastTouchEnd <= 300) {
          if (e.target && e.target.tagName !== 'BUTTON') e.preventDefault();
        }
        lastTouchEnd = now;
      },
      { passive: false }
    );
    document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const code = e.code;
      this.keys.add(code);
      this.cb.onAnyGesture?.();

      if (code === 'KeyJ') this._triggerJabOrCombo();
      else if (code === 'KeyK') this.queuedActions.push('kick');
      else if (code === 'KeyU') this.queuedActions.push('special');
      else if (code === 'KeyI') this.queuedActions.push('combo');
      else if (code === 'Enter') this.cb.onEnterFight?.();
      else if (code === 'KeyM') this.cb.onToggleMute?.();
      else if (code === 'KeyF') this.cb.onToggleStats?.();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  _triggerJabOrCombo() {
    const now = performance.now();
    if (now - this.lastJabTapMs <= 250) {
      this.queuedActions.push('combo');
      this.lastJabTapMs = 0;
    } else {
      this.queuedActions.push('jab');
      this.lastJabTapMs = now;
    }
  }

  _bindTouch() {
    if (this.joyZone) {
      this.joyZone.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.cb.onAnyGesture?.();
        this.tryLockLandscape();
        if (this.joyPointerId !== null) return;
        this.joyPointerId = e.pointerId;
        this.joyZone.setPointerCapture(e.pointerId);
        const rect = this.joyRing.getBoundingClientRect();
        this.joyOriginX = rect.left + rect.width * 0.5;
        this.joyOriginY = rect.top + rect.height * 0.5;
        this._updateJoy(e.clientX, e.clientY);
      });

      this.joyZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        e.preventDefault();
        this._updateJoy(e.clientX, e.clientY);
      });

      const endJoy = (e) => {
        if (e.pointerId !== this.joyPointerId) return;
        this.joyPointerId = null;
        this.joyX = 0;
        this.joyY = 0;
        this.joyKnob.style.transform = 'translate(-50%, -50%)';
      };
      this.joyZone.addEventListener('pointerup', endJoy);
      this.joyZone.addEventListener('pointercancel', endJoy);
    }

    const buttons = document.querySelectorAll('.touch-btn');
    buttons.forEach((btn) => {
      const act = btn.dataset.action;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.cb.onAnyGesture?.();
        this.tryLockLandscape();
        btn.classList.add('pressed');
        btn.setPointerCapture(e.pointerId);
        if (act === 'block') {
          this.blockHeldTouch = true;
        } else if (act === 'jab') {
          this._triggerJabOrCombo();
        } else if (act === 'kick' || act === 'special') {
          this.queuedActions.push(act);
        }
      });

      const release = () => {
        btn.classList.remove('pressed');
        if (act === 'block') this.blockHeldTouch = false;
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
    });
  }

  _updateJoy(cx, cy) {
    let dx = cx - this.joyOriginX;
    let dy = cy - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > this.joyMaxR) {
      dx = (dx / dist) * this.joyMaxR;
      dy = (dy / dist) * this.joyMaxR;
    }
    this.joyX = Math.abs(dx) < 6 ? 0 : dx / this.joyMaxR;
    this.joyY = Math.abs(dy) < 6 ? 0 : dy / this.joyMaxR;
    this.joyKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
  }

  getMoveVector() {
    let x = this.joyX;
    let y = this.joyY; // +y is down/backward on screen, -y is up/forward

    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;

    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  isBlocking() {
    return this.blockHeldTouch || this.keys.has('KeyL');
  }

  consumeAction() {
    return this.queuedActions.length > 0 ? this.queuedActions.shift() : null;
  }

  clearQueue() {
    this.queuedActions.length = 0;
  }
}
