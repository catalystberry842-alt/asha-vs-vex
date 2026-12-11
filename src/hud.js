import * as THREE from 'three';

/**
 * Desktop PC First, Exact Storyboard HUD & Cinematic Overlay Controller
 * for UNDERBRIDGE: ASHA vs VEX.
 *
 * Matches /home/antigravity/sand-save-1796907700828.jpg:
 * - Top-left: circular ASHA portrait, white-framed bright-blue HP bar, 3 solid blue pips
 * - Bottom-right: circular grey minimap with white alley/rooftop paths & crisp 'N' compass
 * - Mid-right: large crisp white italic combo counter with spring pop
 * - Floating thin sharp red 3D->2D enemy health bars above thugs
 * - Top-center neon-green VEX boss health bar with phase dividers
 * - Jagged brush "VEX" slam title, "SUNRISE FINALE" glowing-yellow-eyes cut-in + brush title
 */

function extractPos(entity, out = new THREE.Vector3()) {
  if (!entity) return null;
  if (entity.isVector3) return out.copy(entity);
  if (entity.group && entity.group.position) return out.copy(entity.group.position);
  if (entity.mesh && entity.mesh.position) return out.copy(entity.mesh.position);
  if (entity.position) return out.set(entity.position.x || 0, entity.position.y || 0, entity.position.z || 0);
  if (typeof entity.x === 'number' && typeof entity.z === 'number') {
    return out.set(entity.x, entity.y || 0, entity.z);
  }
  return null;
}

export class HUD {
  constructor() {
    // Gameplay HUD elements
    this.gameplayHud = document.getElementById('gameplay-hud');
    this.playerHpFrame = document.querySelector('.player-hp-frame');
    this.playerHpFill = document.getElementById('player-hp-fill');
    this.playerHpLag = document.getElementById('player-hp-lag');
    this.specialPipsWrap = document.getElementById('special-pips');
    this.pipFills = [
      document.getElementById('pip-fill-0'),
      document.getElementById('pip-fill-1'),
      document.getElementById('pip-fill-2'),
    ];
    this.pipBoxes = this.pipFills.map((el) => el?.parentElement || null);

    // Boss bar
    this.bossHud = document.getElementById('boss-hud');
    this.bossHpFill = document.getElementById('boss-hp-fill');
    this.bossHpLag = document.getElementById('boss-hp-lag');
    this.bossPhaseTag = document.getElementById('boss-phase-tag');

    // Combo counter
    this.comboWrap = document.getElementById('combo-wrap');
    this.comboNumber = document.getElementById('combo-number');
    this.comboLabel = document.getElementById('combo-label');
    this.comboTimerFill = document.getElementById('combo-timer-fill');

    // Contextual prompts & banners
    this.specialPrompt = document.getElementById('special-prompt');
    this.firstRunHint = document.getElementById('first-run-hint');
    this.combatBanner = document.getElementById('combat-banner');
    this.combatBannerText = document.getElementById('combat-banner-text');
    this.muteLabel = document.getElementById('mute-label');

    // Minimap
    this.minimapCanvas = document.getElementById('minimap-canvas');
    this.minimapCtx = this.minimapCanvas ? this.minimapCanvas.getContext('2d') : null;

    // Floating enemy health bar pool
    this.enemyBarsLayer = document.getElementById('enemy-bars-layer');
    this._enemyBarPool = [];

    // Cinematic overlays
    this.vexTitleOverlay = document.getElementById('vex-title-overlay');
    this.sunriseEyeCutIn = document.getElementById('sunrise-eye-cutin');
    this.sunriseTitleOverlay = document.getElementById('sunrise-title-overlay');
    this.screenFlash = document.getElementById('screen-flash');

    // Modal overlays
    this.loadingScreen = document.getElementById('loading-screen');
    this.loadingBarFill = document.getElementById('loading-bar-fill');
    this.loadingStatus = document.getElementById('loading-status');

    this.titleScreen = document.getElementById('title-screen');
    this.btnPlay = document.getElementById('btn-play');

    this.pauseScreen = document.getElementById('pause-screen');
    this.pauseQualityLine = document.getElementById('pause-quality-line');
    this.btnResume = document.getElementById('btn-resume');
    this.btnPauseRestart = document.getElementById('btn-pause-restart');

    this.victoryScreen = document.getElementById('victory-screen');
    this.victoryRank = document.getElementById('victory-rank');
    this.victoryStats = document.getElementById('victory-stats');
    this.btnVictoryRestart = document.getElementById('btn-victory-restart');

    this.defeatScreen = document.getElementById('defeat-screen');
    this.btnDefeatRestart = document.getElementById('btn-defeat-restart');

    // Internal animation state
    this._lastCombo = 0;
    this._bannerTimeout = null;
    this._flashTimeout = null;
    this._onStart = null;
    this._onResume = null;
    this._onRestart = null;
    this._projVec = new THREE.Vector3();
    this._tmpPos = new THREE.Vector3();
    this._minimapPulse = 0;

    this._bindButtons();
  }

  _bindButtons() {
    this.btnPlay?.addEventListener('click', () => {
      this.hideOverlays();
      this._onStart?.();
    });

    this.btnResume?.addEventListener('click', () => {
      this.hideOverlays();
      this._onResume?.();
    });

    const handleRestart = () => {
      this.hideOverlays();
      this._onRestart?.();
    };
    this.btnPauseRestart?.addEventListener('click', handleRestart);
    this.btnVictoryRestart?.addEventListener('click', handleRestart);
    this.btnDefeatRestart?.addEventListener('click', handleRestart);
  }

  _setActiveModal(targetModal) {
    const modals = [
      this.loadingScreen,
      this.titleScreen,
      this.pauseScreen,
      this.victoryScreen,
      this.defeatScreen,
    ];
    for (const m of modals) {
      if (!m) continue;
      m.classList.toggle('active', m === targetModal);
    }
    if (this.gameplayHud) {
      this.gameplayHud.classList.toggle('active', targetModal === null);
    }
  }

  hideOverlays() {
    this._setActiveModal(null);
  }

  setGameplayVisible(visible) {
    if (this.gameplayHud) {
      this.gameplayHud.classList.toggle('active', !!visible);
    }
  }

  setMuted(muted) {
    if (this.muteLabel) {
      this.muteLabel.textContent = muted ? 'MUTED' : 'SFX ON';
    }
  }

  setQualityLabel(tier = 'HIGH') {
    if (this.pauseQualityLine) {
      this.pauseQualityLine.textContent = `Q: ${tier}`;
    }
  }

  showFirstRunHintOnce() {
    if (!this.firstRunHint) return;
    const key = 'underbridge_first_run_hint_v1';
    try {
      if (window.localStorage && window.localStorage.getItem(key) === '1') {
        return;
      }
      if (window.localStorage) {
        window.localStorage.setItem(key, '1');
      }
    } catch {
      // Ignore storage access errors in restricted contexts
    }
    if (this._firstRunHintTimeout) {
      clearTimeout(this._firstRunHintTimeout);
    }
    this.firstRunHint.classList.add('visible');
    this._firstRunHintTimeout = setTimeout(() => {
      this.firstRunHint?.classList.remove('visible');
      this._firstRunHintTimeout = null;
    }, 3000);
  }

  // ─── Required Public API ──────────────────────────────────────────────────

  setLoading(pct, label = 'Loading...') {
    this._setActiveModal(this.loadingScreen);
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    if (this.loadingBarFill) {
      this.loadingBarFill.style.width = `${Math.max(4, clamped)}%`;
    }
    if (this.loadingStatus && label) {
      this.loadingStatus.textContent = label;
    }
  }

  showTitle(onStart) {
    this._onStart = typeof onStart === 'function' ? onStart : null;
    this.showVexTitle(false);
    this.showSunriseEyeCutIn(false);
    this.showSunriseTitle(false);
    this._setActiveModal(this.titleScreen);
  }

  showPause(onResume, onRestart) {
    this._onResume = typeof onResume === 'function' ? onResume : null;
    this._onRestart = typeof onRestart === 'function' ? onRestart : null;
    this._setActiveModal(this.pauseScreen);
  }

  showVictory(stats = {}, onRestart) {
    this._onRestart = typeof onRestart === 'function' ? onRestart : null;
    this.showVexTitle(false);
    this.showSunriseEyeCutIn(false);
    this.showSunriseTitle(false);

    const maxCombo = stats?.maxCombo ?? stats?.bestCombo ?? 0;
    const parries = stats?.parries ?? 0;
    const elapsedSec = stats?.timeSeconds ?? stats?.time ?? 0;
    const mins = Math.floor(elapsedSec / 60);
    const secs = Math.floor(elapsedSec % 60);
    const timeStr = `${mins}:${String(secs).padStart(2, '0')}`;

    let rank = stats?.rank;
    if (!rank) {
      if (maxCombo >= 15 || parries >= 2) rank = 'S';
      else if (maxCombo >= 8) rank = 'A';
      else rank = 'B';
    }

    if (this.victoryRank) this.victoryRank.textContent = rank;
    if (this.victoryStats) {
      this.victoryStats.innerHTML = `
        <div class="stat-card"><div class="stat-val">${maxCombo}</div><div class="stat-lbl">Max Combo</div></div>
        <div class="stat-card"><div class="stat-val">${parries}</div><div class="stat-lbl">Parries</div></div>
        <div class="stat-card"><div class="stat-val">${timeStr}</div><div class="stat-lbl">Clear Time</div></div>
      `;
    }
    this._setActiveModal(this.victoryScreen);
  }

  showDefeat(onRestart) {
    this._onRestart = typeof onRestart === 'function' ? onRestart : null;
    this.showVexTitle(false);
    this.showSunriseEyeCutIn(false);
    this.showSunriseTitle(false);
    this._setActiveModal(this.defeatScreen);
  }

  showVexTitle(visible) {
    if (this.vexTitleOverlay) {
      this.vexTitleOverlay.classList.toggle('active', !!visible);
    }
  }

  showSunriseEyeCutIn(visible) {
    if (this.sunriseEyeCutIn) {
      this.sunriseEyeCutIn.classList.toggle('active', !!visible);
    }
  }

  showSunriseTitle(visible) {
    if (this.sunriseTitleOverlay) {
      this.sunriseTitleOverlay.classList.toggle('active', !!visible);
    }
  }

  showBanner(text, duration = 2.0) {
    if (!this.combatBanner || !this.combatBannerText) return;
    if (this._bannerTimeout) {
      clearTimeout(this._bannerTimeout);
      this._bannerTimeout = null;
    }
    if (!text) {
      this.combatBanner.classList.remove('show');
      return;
    }
    this.combatBannerText.textContent = text;
    this.combatBanner.classList.add('show');
    if (duration > 0) {
      this._bannerTimeout = setTimeout(() => {
        this.combatBanner?.classList.remove('show');
        this._bannerTimeout = null;
      }, duration * 1000);
    }
  }

  triggerFlash(color = 'rgba(255, 236, 150, 0.92)', duration = 0.45) {
    if (!this.screenFlash) return;
    if (this._flashTimeout) clearTimeout(this._flashTimeout);
    this.screenFlash.style.background = color;
    this.screenFlash.style.transition = 'opacity 0.04s ease-out';
    this.screenFlash.style.opacity = '1';
    this._flashTimeout = setTimeout(() => {
      if (!this.screenFlash) return;
      this.screenFlash.style.transition = `opacity ${Math.max(0.15, duration)}s ease-out`;
      this.screenFlash.style.opacity = '0';
      this._flashTimeout = null;
    }, 55);
  }

  // ─── Per-Frame HUD Update ─────────────────────────────────────────────────

  /**
   * Updates all HUD widgets each frame.
   * Accepts a flexible `state` object:
   * {
   *   player: { hp, maxHp, position/group, yaw, specialCharge (0..300) },
   *   enemies: [ { hp, maxHp, alive, position/group, height, isBoss } ],
   *   vex: { hp, maxHp, alive, active, phase, position/group },
   *   combo: number,
   *   comboTimerRatio: 0..1,
   *   comboLabel: 'HITS' | 'AIR COMBO',
   *   specialCharge: 0..300 (or specialPips: 0..3),
   *   specialReady: boolean,
   *   cinematicActive: boolean,
   *   muted: boolean,
   *   cameraYaw: number,
   *   minimap: world.getMinimapData(),
   *   layout: world.layout,
   *   objectivePos: Vector3 | null,
   * }
   */
  update(state = {}, camera = null) {
    if (!state) return;
    this._minimapPulse += 0.05;

    if (typeof state.muted === 'boolean') {
      this.setMuted(state.muted);
    }

    if (state.cinematicActive && (this._bannerTimeout || this.combatBanner?.classList.contains('show'))) {
      this.showBanner('', 0);
    }

    // 1. Player Health Bar (bright blue fill)
    const player = state.player || {};
    const hp = state.playerHp ?? player.hp ?? 100;
    const maxHp = state.playerMaxHp ?? player.maxHp ?? 100;
    const hpPct = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    if (this.playerHpFill) this.playerHpFill.style.width = `${hpPct.toFixed(2)}%`;
    if (this.playerHpLag) this.playerHpLag.style.width = `${hpPct.toFixed(2)}%`;
    if (this.playerHpFrame) this.playerHpFrame.classList.toggle('low', hpPct > 0 && hpPct <= 26);

    // 2. Three Solid Blue Special Charge Pips (0..300 where 100 = 1 pip, or 0..3)
    let rawCharge = state.specialCharge ?? player.specialCharge ?? player.special ?? state.specialPips ?? 0;
    let charge300 = rawCharge <= 3.01 && state.specialPips !== undefined && state.specialCharge === undefined
      ? rawCharge * 100
      : rawCharge;
    charge300 = Math.max(0, Math.min(300, charge300));

    let chargedPips = 0;
    for (let i = 0; i < 3; i++) {
      const pipVal = Math.max(0, Math.min(100, charge300 - i * 100));
      if (this.pipFills[i]) this.pipFills[i].style.width = `${pipVal.toFixed(1)}%`;
      const isFull = pipVal >= 99.5;
      if (isFull) chargedPips++;
      if (this.pipBoxes[i]) this.pipBoxes[i].classList.toggle('charged', isFull);
    }

    const isStreetPhase = state.phase === 'street';
    const specialReady = typeof state.specialReady === 'boolean' ? state.specialReady : chargedPips >= 1;
    if (this.specialPipsWrap) {
      this.specialPipsWrap.classList.toggle('ready', specialReady && !isStreetPhase);
    }
    if (this.specialPrompt) {
      const showPrompt = specialReady && !state.cinematicActive && !isStreetPhase;
      this.specialPrompt.classList.toggle('visible', !!showPrompt);
    }

    // 3. Mid-Right Storyboard Combo Counter
    const combo = Math.max(0, (state.combo | 0));
    if (this.comboWrap && this.comboNumber) {
      const showCombo = combo >= 1 && !state.cinematicActive;
      this.comboWrap.classList.toggle('active', showCombo);
      this.comboWrap.classList.toggle('hot', combo >= 10);

      if (combo !== this._lastCombo) {
        this.comboNumber.textContent = String(combo);
        if (combo > this._lastCombo) {
          this.comboNumber.classList.remove('pop');
          void this.comboNumber.offsetWidth; // trigger crisp spring pop reflow
          this.comboNumber.classList.add('pop');
        }
        this._lastCombo = combo;
      }

      if (this.comboLabel) {
        this.comboLabel.textContent = state.comboLabel || (player.isAirborne ? 'AIR COMBO' : 'HITS');
      }
      if (this.comboTimerFill) {
        const ratio = Math.max(0, Math.min(1, state.comboTimerRatio ?? 1));
        this.comboTimerFill.style.width = `${(ratio * 100).toFixed(1)}%`;
      }
    }

    // 4. VEX Boss Health Bar
    const vex = state.vex || null;
    const vexActive = !!(
      vex &&
      (vex.active !== false) &&
      (vex.alive !== false) &&
      (vex.hp === undefined || vex.hp > 0) &&
      (state.bossVisible ?? (state.phase === 'vex_boss' || state.phase === 'vex_intro' || vex.engaged))
    );
    if (this.bossHud) {
      this.bossHud.classList.toggle('visible', vexActive && !state.cinematicActive);
      if (vexActive) {
        const vHp = Math.max(0, vex.hp ?? 100);
        const vMax = Math.max(1, vex.maxHp ?? 100);
        const vPct = Math.max(0, Math.min(100, (vHp / vMax) * 100));
        if (this.bossHpFill) this.bossHpFill.style.width = `${vPct.toFixed(2)}%`;
        if (this.bossHpLag) this.bossHpLag.style.width = `${vPct.toFixed(2)}%`;
        if (this.bossPhaseTag) {
          const phaseNum = vex.phase ?? (vPct <= 30 ? 3 : vPct <= 65 ? 2 : 1);
          this.bossPhaseTag.textContent =
            phaseNum >= 3 ? 'PHASE III — OVERDRIVE' : phaseNum === 2 ? 'PHASE II — ENRAGED' : 'UNDERBRIDGE TITAN';
        }
      }
    }

    // 5. Floating 3D->2D Enemy Health Bars (hidden in Street Zone & during cinematics)
    this._updateFloatingEnemyBars(state.enemies || [], camera, !!state.cinematicActive || isStreetPhase);

    // 6. Bottom-Right Circular Minimap
    this._renderMinimap(state);
  }

  _getEnemyBarEl(index) {
    while (this._enemyBarPool.length <= index) {
      const bar = document.createElement('div');
      bar.className = 'enemy-hp-bar';
      const fill = document.createElement('div');
      fill.className = 'enemy-hp-fill';
      bar.appendChild(fill);
      this.enemyBarsLayer?.appendChild(bar);
      this._enemyBarPool.push({ bar, fill });
    }
    return this._enemyBarPool[index];
  }

  _updateFloatingEnemyBars(enemies, camera, hideAll) {
    if (!this.enemyBarsLayer) return;

    const w = window.innerWidth;
    const h = window.innerHeight;
    let poolIdx = 0;

    if (!hideAll && camera && Array.isArray(enemies)) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || e.isBoss || e.isVex) continue;
        if (e.alive === false || (typeof e.hp === 'number' && e.hp <= 0)) continue;
        if (e.group && !e.group.visible) continue;

        const pos = extractPos(e, this._tmpPos);
        if (!pos) continue;

        const headH = e.barHeight ?? e.height ?? 2.25;
        this._projVec.set(pos.x, pos.y + headH, pos.z);
        this._projVec.project(camera);

        // Hide if behind camera or far offscreen
        if (this._projVec.z < -1 || this._projVec.z > 1) continue;

        const sx = (this._projVec.x * 0.5 + 0.5) * w;
        const sy = (-this._projVec.y * 0.5 + 0.5) * h;
        if (sx < -60 || sx > w + 60 || sy < -40 || sy > h + 40) continue;

        const item = this._getEnemyBarEl(poolIdx++);
        const pct = Math.max(0, Math.min(100, ((e.hp ?? 100) / Math.max(1, e.maxHp ?? 100)) * 100));
        item.bar.classList.add('visible');
        item.bar.style.transform = `translate3d(${(sx - 33).toFixed(1)}px, ${(sy - 8).toFixed(1)}px, 0)`;
        item.fill.style.width = `${pct.toFixed(1)}%`;
      }
    }

    // Hide unused pooled bars
    for (let i = poolIdx; i < this._enemyBarPool.length; i++) {
      this._enemyBarPool[i].bar.classList.remove('visible');
    }
  }

  _renderMinimap(state) {
    const ctx = this.minimapCtx;
    const canvas = this.minimapCanvas;
    if (!ctx || !canvas) return;

    const size = canvas.width;
    const half = size * 0.5;
    const radius = half - 4;

    ctx.clearRect(0, 0, size, size);

    // Clip to circular radar face
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, radius, 0, Math.PI * 2);
    ctx.clip();

    // Subtle dark slate-grey radar surface matching storyboard
    const bgGrad = ctx.createRadialGradient(half, half, 10, half, half, radius);
    bgGrad.addColorStop(0, 'rgba(66, 72, 84, 0.78)');
    bgGrad.addColorStop(1, 'rgba(34, 38, 46, 0.88)');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle concentric radar ring
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(half, half, radius * 0.52, 0, Math.PI * 2);
    ctx.stroke();

    const playerPos = extractPos(state.player, this._tmpPos) || new THREE.Vector3();
    const minimapData = state.minimap || state.layout || {};
    const scale = minimapData.scale || 2.8; // pixels per world meter

    const worldToMap = (wx, wz) => ({
      x: half + (wx - playerPos.x) * scale,
      y: half + (wz - playerPos.z) * scale,
    });

    // Draw crisp white walkable Street Alley & Rooftop Arena paths
    ctx.fillStyle = 'rgba(244, 248, 255, 0.88)';
    ctx.strokeStyle = 'rgba(20, 26, 36, 0.45)';
    ctx.lineWidth = 2;

    const bounds = minimapData.bounds || minimapData.zones || minimapData.rects || null;
    if (Array.isArray(bounds) && bounds.length > 0) {
      for (const b of bounds) {
        if (!b) continue;
        if (b.type === 'circle' || (typeof b.radius === 'number' && !b.w && !b.width && b.minX === undefined)) {
          const cx = b.cx ?? b.center?.x ?? b.x ?? 0;
          const cz = b.cz ?? b.center?.z ?? b.z ?? 0;
          const pt = worldToMap(cx, cz);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, b.radius * scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          const minX = b.minX ?? ((b.x ?? 0) - (b.w ?? b.width ?? 8) * 0.5);
          const maxX = b.maxX ?? ((b.x ?? 0) + (b.w ?? b.width ?? 8) * 0.5);
          const minZ = b.minZ ?? ((b.z ?? 0) - (b.h ?? b.depth ?? b.d ?? 8) * 0.5);
          const maxZ = b.maxZ ?? ((b.z ?? 0) + (b.h ?? b.depth ?? b.d ?? 8) * 0.5);
          const p1 = worldToMap(minX, minZ);
          const p2 = worldToMap(maxX, maxZ);
          const rx = Math.min(p1.x, p2.x);
          const ry = Math.min(p1.y, p2.y);
          const rw = Math.abs(p2.x - p1.x);
          const rh = Math.abs(p2.y - p1.y);
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(rx, ry, rw, rh, 6) : ctx.rect(rx, ry, rw, rh);
          ctx.fill();
          ctx.stroke();
        }
      }
    } else {
      // Graceful fallback corridor + rooftop circle derived from layout coordinates
      const start = minimapData.streetStart || { x: 0, z: 24 };
      const roof = minimapData.rooftopCenter || { x: 0, z: -18 };
      const roofR = minimapData.rooftopRadius || 16;

      const pStart = worldToMap(start.x, start.z);
      const pRoof = worldToMap(roof.x, roof.z);

      // Alley corridor
      ctx.save();
      ctx.strokeStyle = 'rgba(244, 248, 255, 0.88)';
      ctx.lineWidth = Math.max(20, 7.5 * scale);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pStart.x, pStart.y);
      ctx.lineTo(pRoof.x, pRoof.y);
      ctx.stroke();
      ctx.restore();

      // Rooftop arena disc
      ctx.beginPath();
      ctx.arc(pRoof.x, pRoof.y, roofR * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    // Objective beacon pulse (e.g. rooftop trigger when in street zone)
    const objPos = extractPos(state.objectivePos, new THREE.Vector3());
    if (objPos) {
      const pt = worldToMap(objPos.x, objPos.z);
      const pulse = 7 + Math.sin(this._minimapPulse * 2.2) * 3.5;
      ctx.strokeStyle = 'rgba(53, 167, 255, 0.92)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Thug enemy red dots
    const enemies = state.enemies || [];
    for (const e of enemies) {
      if (!e || e.alive === false || (typeof e.hp === 'number' && e.hp <= 0)) continue;
      if (e.isBoss || e.isVex) continue;
      const ep = extractPos(e, new THREE.Vector3());
      if (!ep) continue;
      const pt = worldToMap(ep.x, ep.z);
      ctx.fillStyle = '#ff3838';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // VEX boss pulsing neon-green diamond marker
    const vex = state.vex;
    if (vex && vex.alive !== false && (vex.hp === undefined || vex.hp > 0) && (vex.active !== false)) {
      const vp = extractPos(vex, new THREE.Vector3());
      if (vp) {
        const pt = worldToMap(vp.x, vp.z);
        const r = 8.5 + Math.sin(this._minimapPulse * 2.5) * 1.5;
        ctx.fillStyle = '#4dff2a';
        ctx.strokeStyle = '#071408';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y - r);
        ctx.lineTo(pt.x + r, pt.y);
        ctx.lineTo(pt.x, pt.y + r);
        ctx.lineTo(pt.x - r, pt.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Player view cone + crisp directional arrow at center
    const yaw =
      typeof state.cameraYaw === 'number'
        ? state.cameraYaw
        : typeof state.player?.yaw === 'number'
          ? state.player.yaw
          : state.player?.group?.rotation?.y ?? 0;

    // In Three.js world coordinates, +Z is South (down on minimap), -Z is North (up), +X is East (right)
    // Forward direction for yaw is (sin(yaw), cos(yaw)) in (X, Z) -> angle on 2D canvas: atan2(cos(yaw), sin(yaw))
    const canvasAngle = Math.atan2(Math.cos(yaw), Math.sin(yaw));

    // Soft sky-blue camera FOV cone
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(canvasAngle);
    const coneGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, 46);
    coneGrad.addColorStop(0, 'rgba(53, 167, 255, 0.55)');
    coneGrad.addColorStop(1, 'rgba(53, 167, 255, 0)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 46, -0.52, 0.52);
    ctx.closePath();
    ctx.fill();

    // Crisp player directional chevron arrow
    ctx.fillStyle = '#35a7ff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(-9, -8.5);
    ctx.lineTo(-4.5, 0);
    ctx.lineTo(-9, 8.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }
}

export default HUD;
