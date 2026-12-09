import * as THREE from 'three';
import { SynthAudio } from './audio.js';
import { loadWorld } from './world.js';
import { WorldPhysics } from './physics.js';
import { loadFighter, MOVE_NAMES, CROSSFADES } from './fighter.js';
import { CombatVFX } from './vfx.js';
import { ArcanePostPipeline } from './post.js';
import { VexAI } from './ai.js';
import { InputController } from './controls.js';

// =============================================================================
// DOM REFS
// =============================================================================
const canvas = document.getElementById('game-canvas');
const loadingScreen = document.getElementById('loading-screen');
const loadingBar = document.getElementById('loading-bar-fill');
const loadingStatus = document.getElementById('loading-status');
const titleScreen = document.getElementById('title-screen');
const fightHud = document.getElementById('fight-hud');
const exploreHud = document.getElementById('explore-hud');
const cornerMenu = document.getElementById('corner-menu');
const touchControls = document.getElementById('touch-controls');
const matchOver = document.getElementById('match-over');
const bannerWrap = document.getElementById('banner-wrap');
const bannerText = document.getElementById('banner-text');
const bannerSub = document.getElementById('banner-sub');
const statsOverlay = document.getElementById('stats-overlay');

const ashaHpFill = document.getElementById('asha-hp-fill');
const ashaHpLag = document.getElementById('asha-hp-lag');
const ashaHpText = document.getElementById('asha-hp-text');
const vexHpFill = document.getElementById('vex-hp-fill');
const vexHpLag = document.getElementById('vex-hp-lag');
const vexHpText = document.getElementById('vex-hp-text');
const roundTimerEl = document.getElementById('round-timer');
const roundLabelEl = document.getElementById('round-label');
const ashaPips = [document.getElementById('asha-pip-0'), document.getElementById('asha-pip-1')];
const vexPips = [document.getElementById('vex-pip-0'), document.getElementById('vex-pip-1')];
const ashaComboBadge = document.getElementById('asha-combo-badge');
const vexComboBadge = document.getElementById('vex-combo-badge');
const zoneNameEl = document.getElementById('zone-name');
const elevHintEl = document.getElementById('elevator-hint');
const winnerTitleEl = document.getElementById('winner-title');
const winnerScoreEl = document.getElementById('winner-score');
const btnModeToggle = document.getElementById('btn-mode-toggle');
const btnMute = document.getElementById('btn-mute');
const btnStats = document.getElementById('btn-stats');

// =============================================================================
// RENDERER, SCENE, CAMERA
// =============================================================================
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  powerPreference: 'high-performance',
});
renderer.shadowMap.enabled = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / Math.max(1, window.innerHeight), 0.15, 420);
camera.position.set(-4.5, 2.2, 0);

const post = new ArcanePostPipeline(renderer, scene, camera);
const audio = new SynthAudio();
const vfx = new CombatVFX(scene);
const vexAI = new VexAI();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.updateProjectionMatrix();
  post.resize(window.innerWidth, window.innerHeight);
});

// =============================================================================
// GAME STATE
// =============================================================================
let world = null;
let physics = null;
let asha = null;
let vex = null;

// mode: 'title' | 'explore' | 'fight'
let mode = 'title';
// roundPhase: 'intro' | 'active' | 'ko_slowmo' | 'round_over' | 'match_over'
let roundPhase = 'intro';
let roundNum = 1;
let roundTimer = 60.0;
let phaseTimer = 0;
let ashaWins = 0;
let vexWins = 0;
let bannerTimer = 0;
let statsVisible = new URLSearchParams(location.search).has('stats');
if (statsVisible) statsOverlay.classList.add('visible');

// Arcade juice state
let hitstopTimer = 0;
let shakeMag = 0;
let fovPunch = 0;
let worldTimeScale = 1.0;

// Camera smoothing state (zero per-frame alloc)
const camPos = new THREE.Vector3(35, 5.8, 10);
const camLook = new THREE.Vector3(35, 1.0, 0);
const camDesired = new THREE.Vector3();
const camTarget = new THREE.Vector3();
const camResolved = new THREE.Vector3();
let exploreYaw = Math.PI * 0.5; // player starts facing +X

// Performance telemetry
const perf = {
  fps: 60,
  frameMs: 16.6,
  frameSamples: [],
  maxDrawCalls: 0,
  lastDrawCalls: 0,
  lastTriangles: 0,
};

// =============================================================================
// UI HELPERS
// =============================================================================
function setLoading(pct, msg) {
  loadingBar.style.width = `${Math.max(4, Math.min(100, pct))}%`;
  loadingStatus.textContent = msg;
}

function showBanner(title, sub = '', duration = 1.4) {
  bannerText.textContent = title;
  bannerSub.textContent = sub;
  bannerWrap.classList.add('show');
  bannerTimer = duration;
}

function updateFightHud() {
  const ap = Math.max(0, Math.min(100, (asha.hp / asha.maxHp) * 100));
  const vp = Math.max(0, Math.min(100, (vex.hp / vex.maxHp) * 100));
  ashaHpFill.style.width = `${ap}%`;
  ashaHpLag.style.width = `${ap}%`;
  ashaHpText.textContent = String(Math.ceil(asha.hp));

  vexHpFill.style.width = `${vp}%`;
  vexHpLag.style.width = `${vp}%`;
  vexHpText.textContent = String(Math.ceil(vex.hp));

  roundTimerEl.textContent = String(Math.max(0, Math.ceil(roundTimer)));
  roundLabelEl.textContent = `ROUND ${roundNum}`;

  for (let i = 0; i < 2; i++) {
    ashaPips[i].classList.toggle('won', i < ashaWins);
    vexPips[i].classList.toggle('won', i < vexWins);
  }
}

function detectZone(pos) {
  if (pos.y > 12.0 && pos.x >= 58) return 'PILTOVER ROOFTOP';
  if (pos.x >= 55 && pos.z >= 1.5 && pos.y > 0.4) return 'ROOFTOP STAIRS';
  if (pos.x >= 55 && pos.x <= 59.2 && pos.z >= -4.8 && pos.z <= -1.2) return 'HEXLIFT ELEVATOR';
  if (pos.x >= 55) return 'BRIDGE PLAZA';
  if (pos.x > 15) return 'UNDERBRIDGE MARKET';
  if (pos.x < -15) return 'ZAUN FOUNDRY';
  if (pos.z < -4.2) return 'UNDERGROUND BAR';
  return 'ZAUN ALLEY';
}

function setModeUI(nextMode) {
  mode = nextMode;
  titleScreen.classList.toggle('active', mode === 'title');
  fightHud.classList.toggle('active', mode === 'fight');
  exploreHud.classList.toggle('active', mode === 'explore');
  cornerMenu.classList.toggle('active', mode !== 'title');
  touchControls.classList.toggle('active', mode !== 'title');
  document.body.classList.toggle('in-fight', mode === 'fight');
  btnModeToggle.textContent = mode === 'fight' ? 'EXPLORE' : 'FIGHT';
  if (mode !== 'fight') matchOver.classList.remove('active');
}

function startExplore(atSpawn = true) {
  audio.unlock();
  input.tryLockLandscape();
  input.clearQueue();
  setModeUI('explore');
  worldTimeScale = 1.0;
  hitstopTimer = 0;
  vex.root.visible = false;

  if (atSpawn) {
    asha.pos.set(0, 0, 0);
    asha.lastSafe.set(0, 0, 0);
    asha.velY = 0;
    asha.grounded = true;
    asha.setFacing(1);
    exploreYaw = Math.PI * 0.5;
    physics.resetElevator(0);
  }
  asha.state = 'idle';
  asha.blocking = false;
  asha.hp = asha.maxHp;
  asha.playAnim('idle', 0.1, 1.0);
  asha.syncTransform();

  // Snap explore camera cleanly behind ASHA
  camLook.set(asha.pos.x, asha.pos.y + 1.35, asha.pos.z);
  camPos.set(asha.pos.x - 4.5, asha.pos.y + 2.2, asha.pos.z);
  camera.fov = 45;
  camera.updateProjectionMatrix();
}

function startMatch() {
  audio.unlock();
  input.tryLockLandscape();
  input.clearQueue();
  ashaWins = 0;
  vexWins = 0;
  roundNum = 1;
  matchOver.classList.remove('active');
  setModeUI('fight');
  vex.root.visible = true;
  startRound();
}

function startRound() {
  roundPhase = 'intro';
  phaseTimer = 1.35;
  roundTimer = 60.0;
  worldTimeScale = 1.0;
  hitstopTimer = 0;
  shakeMag = 0;
  fovPunch = 0;
  ashaComboBadge.textContent = '';
  vexComboBadge.textContent = '';

  asha.resetForRound(31, +1);
  vex.resetForRound(39, -1);
  vexAI.reset();
  updateFightHud();

  // Snap fight camera to side-on bridge view
  camLook.set(35, 1.0, 0);
  camPos.set(35, 5.8, 10.0);
  camera.fov = 32;
  camera.updateProjectionMatrix();

  audio.playRoundCue();
  showBanner(`ROUND ${roundNum}`, 'UNDERBRIDGE ARENA', 1.1);
}

function finishRound(winner) {
  if (winner === 'asha') ashaWins++;
  else if (winner === 'vex') vexWins++;
  updateFightHud();

  const matchWon = ashaWins >= 2 || vexWins >= 2;
  if (matchWon) {
    roundPhase = 'match_over';
    winnerTitleEl.textContent = ashaWins >= 2 ? 'ASHA WINS' : 'VEX WINS';
    winnerScoreEl.textContent = `${ashaWins} — ${vexWins}`;
    matchOver.classList.add('active');
  } else {
    roundPhase = 'round_over';
    phaseTimer = 3.0;
    const label = winner === 'asha' ? 'ASHA TAKES THE ROUND' : winner === 'vex' ? 'VEX TAKES THE ROUND' : 'DRAW ROUND';
    showBanner('WINNER', label, 2.4);
  }
}

// =============================================================================
// INPUT & BUTTON WIRING
// =============================================================================
const input = new InputController({
  onAnyGesture: () => audio.unlock(),
  onEnterFight: () => {
    if (mode !== 'fight' || roundPhase === 'match_over') startMatch();
  },
  onToggleMute: () => {
    const m = audio.toggleMute();
    btnMute.textContent = m ? 'MUTE' : 'SFX';
    btnMute.classList.toggle('muted', m);
  },
  onToggleStats: () => {
    statsVisible = !statsVisible;
    statsOverlay.classList.toggle('visible', statsVisible);
  },
});

document.getElementById('btn-title-fight').addEventListener('click', () => startMatch());
document.getElementById('btn-title-explore').addEventListener('click', () => startExplore(true));
document.getElementById('btn-rematch').addEventListener('click', () => startMatch());
document.getElementById('btn-post-explore').addEventListener('click', () => startExplore(true));
btnModeToggle.addEventListener('click', () => {
  if (mode === 'fight') startExplore(true);
  else startMatch();
});
btnMute.addEventListener('click', () => {
  audio.unlock();
  const m = audio.toggleMute();
  btnMute.textContent = m ? 'MUTE' : 'SFX';
  btnMute.classList.toggle('muted', m);
});
btnStats.addEventListener('click', () => {
  statsVisible = !statsVisible;
  statsOverlay.classList.toggle('visible', statsVisible);
});

// =============================================================================
// COMBAT RESOLUTION
// =============================================================================
function resolveAttackContact(attacker, defender, ev) {
  const dx = defender.pos.x - attacker.pos.x;
  const dist = Math.abs(dx);
  const facingTarget = (dx >= 0 && attacker.facing > 0) || (dx <= 0 && attacker.facing < 0);

  if (ev.isSpecial) {
    vfx.spawnShockwave(attacker.pos.x + attacker.facing * 0.7, attacker.pos.y, 0, attacker.isVex);
    audio.playSpecial(attacker.isVex);
  }

  if (!facingTarget || dist > ev.reach + 0.35) return;

  const pushDir = attacker.facing;
  const res = defender.takeHit(ev.damage, pushDir, ev.pushback, ev.heavy);
  // Clamp defender inside bridge fight lane x 17..53
  defender.pos.x = Math.max(17, Math.min(53, defender.pos.x));

  const hitX = (attacker.pos.x + defender.pos.x) * 0.5;
  const hitY = 1.15;
  vfx.spawnHitSparks(hitX, hitY, 0.1, attacker.isVex, ev.heavy);

  if (res.blocked) {
    audio.playBlock();
    hitstopTimer = Math.max(hitstopTimer, 0.045);
    shakeMag = Math.max(shakeMag, 0.03);
  } else {
    audio.playImpact(ev.heavy);
    hitstopTimer = Math.max(hitstopTimer, ev.hitstop);
    shakeMag = Math.max(shakeMag, ev.shake);
    fovPunch = Math.max(fovPunch, 2.0);
    input.vibrate(ev.heavy ? [30, 20, 45] : 22);
  }

  if (ev.move === 'combo' && !res.blocked) {
    const badge = attacker === asha ? ashaComboBadge : vexComboBadge;
    badge.textContent = `${ev.hitNum} HIT COMBO!`;
  }

  updateFightHud();

  if (res.ko && roundPhase === 'active') {
    roundPhase = 'ko_slowmo';
    phaseTimer = 2.5;
    worldTimeScale = 0.25;
    shakeMag = 0.12;
    audio.playKO();
    input.vibrate([50, 30, 90]);
    showBanner('K.O.!', attacker === asha ? 'ASHA FINISHES IT!' : 'VEX TAKES IT!', 2.2);
  }
}

// =============================================================================
// FIXED 60 HZ SIMULATION STEP
// =============================================================================
const SIM_DT = 1 / 60;
let simElapsed = 0;

function stepExplore(dt) {
  const mv = input.getMoveVector();
  const speed = 3.6;

  // Camera-relative movement from exploreYaw (camera sits behind player along -sin/-cos)
  const fwdX = Math.sin(exploreYaw);
  const fwdZ = Math.cos(exploreYaw);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // Screen joystick: -y is forward, +x is right
  const moveX = (fwdX * (-mv.y) + rightX * mv.x) * speed;
  const moveZ = (fwdZ * (-mv.y) + rightZ * mv.x) * speed;
  const moving = Math.hypot(moveX, moveZ) > 0.12;

  physics.updateElevator(dt, asha.pos, true);
  physics.stepPlayer(asha, moveX, moveZ, dt);

  if (moving) {
    const targetYaw = Math.atan2(moveX, moveZ);
    asha.root.rotation.y = targetYaw;
    // Gently align follow camera behind movement direction
    let diff = targetYaw - exploreYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    exploreYaw += diff * Math.min(1, dt * 1.9);
    asha.playAnim('walk_fwd', CROSSFADES.walk_fwd, 2.2);
  } else {
    // Allow shadowboxing in Explore too!
    const act = input.consumeAction();
    if (act && asha.canAct()) {
      asha.startAttack(act);
      audio.playWhoosh();
    } else if (asha.canAct()) {
      asha.playAnim('idle', CROSSFADES.idle, 1.0);
    }
  }
  asha.updateCombatState(dt);
  asha.syncTransform();
  asha.updateMixer(dt);

  zoneNameEl.textContent = detectZone(asha.pos);
  if (physics.isInsideElevatorFootprint(asha.pos.x, asha.pos.z, 0.1)) {
    elevHintEl.textContent = physics.elevMoving
      ? `HEXLIFT MOVING (${physics.elevY.toFixed(1)} m)`
      : 'STAND STILL 0.4s TO RIDE HEXLIFT';
  } else {
    elevHintEl.textContent = '';
  }
}

function stepFight(dt) {
  // Handle round phase timers
  if (roundPhase === 'intro') {
    phaseTimer -= dt;
    asha.updateMixer(dt);
    vex.updateMixer(dt);
    if (phaseTimer <= 0) {
      roundPhase = 'active';
      showBanner('FIGHT!', '', 0.85);
      audio.playRoundCue();
    }
    return;
  }

  if (roundPhase === 'ko_slowmo') {
    phaseTimer -= dt; // real-time 2.5s slowmo window
    const slowDt = dt * worldTimeScale;
    asha.updateMixer(slowDt);
    vex.updateMixer(slowDt);
    vfx.update(slowDt);
    if (phaseTimer <= 0) {
      worldTimeScale = 1.0;
      finishRound(asha.hp > vex.hp ? 'asha' : 'vex');
    }
    return;
  }

  if (roundPhase === 'round_over') {
    phaseTimer -= dt;
    asha.updateMixer(dt);
    vex.updateMixer(dt);
    vfx.update(dt);
    if (phaseTimer <= 0) {
      roundNum++;
      startRound();
    }
    return;
  }

  if (roundPhase === 'match_over') {
    asha.updateMixer(dt);
    vex.updateMixer(dt);
    vfx.update(dt);
    return;
  }

  // Active combat: hitstop freezes both fighters' mixers
  if (hitstopTimer > 0) {
    hitstopTimer -= dt;
    vfx.update(dt);
    return;
  }

  // Round timer (60 s)
  roundTimer -= dt;
  if (roundTimer <= 0) {
    roundTimer = 0;
    updateFightHud();
    const w = asha.hp > vex.hp ? 'asha' : vex.hp > asha.hp ? 'vex' : 'draw';
    showBanner('TIME OVER', w === 'asha' ? 'ASHA WINS ON HP' : w === 'vex' ? 'VEX WINS ON HP' : 'DRAW', 1.8);
    finishRound(w);
    return;
  }
  roundTimerEl.textContent = String(Math.ceil(roundTimer));

  // Auto-face each other along the bridge line z = 0
  if (asha.canAct()) asha.setFacing(vex.pos.x >= asha.pos.x ? 1 : -1);
  if (vex.canAct()) vex.setFacing(asha.pos.x >= vex.pos.x ? 1 : -1);

  // --- ASHA PLAYER INPUT ---
  const mv = input.getMoveVector();
  const act = input.consumeAction();
  const blk = input.isBlocking();

  if (act && asha.startAttack(act)) {
    audio.playWhoosh();
  } else {
    asha.setBlock(blk);
    if (asha.canAct() && !asha.blocking) {
      if (Math.abs(mv.x) > 0.15) {
        const forward = Math.sign(mv.x) === asha.facing;
        const spd = forward ? 2.4 : 1.8;
        asha.pos.x += Math.sign(mv.x) * spd * dt;
        asha.state = forward ? 'walk_fwd' : 'walk_back';
        asha.playAnim(asha.state, CROSSFADES[asha.state], forward ? 2.2 : 2.0);
      } else {
        asha.state = 'idle';
        asha.playAnim('idle', CROSSFADES.idle, 1.0);
      }
    }
  }

  // --- VEX AI INPUT ---
  const aiOut = vexAI.update(dt, simElapsed, vex, asha);
  if (aiOut.action && vex.startAttack(aiOut.action)) {
    audio.playWhoosh();
  } else {
    vex.setBlock(aiOut.block);
    if (vex.canAct() && !vex.blocking) {
      if (Math.abs(aiOut.moveX) > 0.15) {
        const forward = Math.sign(aiOut.moveX) === vex.facing;
        const spd = forward ? 2.4 : 1.8;
        vex.pos.x += Math.sign(aiOut.moveX) * spd * dt;
        vex.state = forward ? 'walk_fwd' : 'walk_back';
        vex.playAnim(vex.state, CROSSFADES[vex.state], forward ? 2.2 : 2.0);
      } else {
        vex.state = 'idle';
        vex.playAnim('idle', CROSSFADES.idle, 1.0);
      }
    }
  }

  // Push fighters apart so they never overlap (min separation 0.85 m) & lock to z = 0, x 17..53
  const sep = vex.pos.x - asha.pos.x;
  const minSep = 0.85;
  if (Math.abs(sep) < minSep) {
    const push = (minSep - Math.abs(sep)) * 0.5;
    const sgn = sep >= 0 ? 1 : -1;
    asha.pos.x -= sgn * push;
    vex.pos.x += sgn * push;
  }
  asha.pos.x = Math.max(17, Math.min(53, asha.pos.x));
  vex.pos.x = Math.max(17, Math.min(53, vex.pos.x));
  asha.pos.y = 0;
  asha.pos.z = 0;
  vex.pos.y = 0;
  vex.pos.z = 0;

  // Combat hit checks
  const aEv = asha.updateCombatState(dt);
  if (aEv) resolveAttackContact(asha, vex, aEv);
  const vEv = vex.updateCombatState(dt);
  if (vEv) resolveAttackContact(vex, asha, vEv);

  asha.syncTransform();
  vex.syncTransform();
  asha.updateMixer(dt);
  vex.updateMixer(dt);
  vfx.update(dt);
}

// =============================================================================
// CAMERA UPDATE (Explore Follow + Fight Side-On Auto-Zoom + Shake + FOV Punch)
// =============================================================================
function updateCamera(dt) {
  if (mode === 'title') {
    // Dramatic slow orbit around ASHA & VEX standing face-to-face on the bridge
    const t = simElapsed * 0.22;
    camDesired.set(35 + Math.sin(t) * 3.8, 3.6, 8.2 + Math.cos(t) * 1.4);
    camTarget.set(35, 1.15, 0);
    camPos.lerp(camDesired, Math.min(1, dt * 3));
    camLook.lerp(camTarget, Math.min(1, dt * 4));
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    return;
  }

  if (mode === 'explore') {
    // Third-person follow camera (distance 4.5, height 2.2) with BVH wall pull-in
    camTarget.set(asha.pos.x, asha.pos.y + 1.45, asha.pos.z);
    camDesired.set(
      asha.pos.x - Math.sin(exploreYaw) * 4.5,
      asha.pos.y + 2.2,
      asha.pos.z - Math.cos(exploreYaw) * 4.5
    );
    physics.resolveCameraObstruction(camTarget, camDesired, camResolved);
    const k = Math.min(1, dt * 8);
    camPos.lerp(camResolved, k);
    camLook.lerp(camTarget, k);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    return;
  }

  // FIGHT mode: side-on from south (z +10, y 5.8 above stall roofs), midpoint at y 1.0, fov 32, auto-zoom dist 6..14 m
  const midX = (asha.pos.x + vex.pos.x) * 0.5;
  const gap = Math.abs(asha.pos.x - vex.pos.x);

  let desiredZ = Math.max(6.0, Math.min(14.0, 6.2 + gap * 0.85));
  let desiredY = 5.8;
  let targetY = 1.0;

  // KO dramatic camera push-in to 3 m!
  if (roundPhase === 'ko_slowmo') {
    const fallen = asha.hp <= 0 ? asha : vex;
    camTarget.set(fallen.pos.x, 0.75, 0);
    camDesired.set(fallen.pos.x, 2.2, 3.0);
  } else {
    camTarget.set(midX, targetY, 0);
    camDesired.set(midX, desiredY, desiredZ);
  }

  const smooth = Math.min(1, dt * 7.0);
  camPos.lerp(camDesired, smooth);
  camLook.lerp(camTarget, smooth);

  // Exponential decay camera shake + +2 deg FOV punch
  let sx = 0, sy = 0;
  if (shakeMag > 0.001) {
    sx = (Math.random() - 0.5) * 2 * shakeMag;
    sy = (Math.random() - 0.5) * 2 * shakeMag;
    shakeMag *= Math.exp(-dt * 14);
  }
  if (fovPunch > 0.01) {
    fovPunch *= Math.exp(-dt * 12);
  } else {
    fovPunch = 0;
  }

  const targetFov = 32 + fovPunch;
  if (Math.abs(camera.fov - targetFov) > 0.02) {
    camera.fov = targetFov;
    camera.updateProjectionMatrix();
  }

  camera.position.set(camPos.x + sx, camPos.y + sy, camPos.z);
  camera.lookAt(camLook);
}

// =============================================================================
// MAIN RENDER LOOP
// =============================================================================
let lastNow = performance.now();
let accumulator = 0;
let statsAcc = 0.25;
let loopRunning = false;

function animate(now) {
  if (!loopRunning) return;
  requestAnimationFrame(animate);

  const rawDt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
  lastNow = now;

  const frameStart = performance.now();

  if (bannerTimer > 0) {
    bannerTimer -= rawDt;
    if (bannerTimer <= 0) bannerWrap.classList.remove('show');
  }

  accumulator += rawDt;
  let steps = 0;
  while (accumulator >= SIM_DT && steps < 4) {
    simElapsed += SIM_DT;
    if (mode === 'explore') stepExplore(SIM_DT);
    else if (mode === 'fight') stepFight(SIM_DT);
    else {
      asha.updateMixer(SIM_DT);
      vex.updateMixer(SIM_DT);
    }
    accumulator -= SIM_DT;
    steps++;
  }

  updateCamera(rawDt);
  vfx.updateBlobShadows(asha.pos, vex.pos, vex.root.visible);
  world.updateAtmosphere(rawDt, simElapsed, camera.position, mode === 'explore' ? asha.pos : camLook);

  post.render();

  const frameMs = performance.now() - frameStart;
  const dtMs = rawDt * 1000;
  post.recordFrameMs(dtMs);

  const calls = post.lastCalls;
  const tris = post.lastTris;
  perf.lastDrawCalls = calls;
  perf.lastTriangles = tris;
  if (calls > perf.maxDrawCalls) perf.maxDrawCalls = calls;
  perf.frameMs = perf.frameMs * 0.9 + dtMs * 0.1;
  perf.fps = 1000 / Math.max(1, perf.frameMs);
  if (perf.frameSamples.length < 300) perf.frameSamples.push(+dtMs.toFixed(2));

  statsAcc += rawDt;
  if (statsVisible && statsAcc >= 0.25) {
    statsAcc = 0;
    statsOverlay.textContent =
      `FPS: ${perf.fps.toFixed(1)} (${perf.frameMs.toFixed(1)} ms)\n` +
      `Draws: ${calls} (max ${perf.maxDrawCalls})\n` +
      `Tris: ${(tris / 1000).toFixed(1)}K\n` +
      `DPR: ${post.pixelRatio.toFixed(2)} | Bloom:${post.bloomEnabled ? 'ON' : 'OFF'} Edge:${post.edgeEnabled ? 'ON' : 'OFF'}`;
  }
}

// =============================================================================
// SELF-TEST SUITE (Step 11 — window.__selftest)
// =============================================================================
window.__selftest = async function runSelfTest(opts = {}) {
  const results = {};

  // 1. All 10 clips on BOTH ASHA and VEX
  const ashaClips = asha.getClipManifest();
  const vexClips = vex.getClipManifest();
  let ashaAnimOk = true;
  let vexAnimOk = true;
  for (const m of MOVE_NAMES) {
    asha.playAnim(m, 0, 1.0);
    asha.updateMixer(0.15);
    if (!ashaClips[m] || ashaClips[m] <= 0) ashaAnimOk = false;

    vex.playAnim(m, 0, 1.0);
    vex.updateMixer(0.15);
    if (!vexClips[m] || vexClips[m] <= 0) vexAnimOk = false;
  }
  results.animations = {
    pass: ashaAnimOk && vexAnimOk && Object.keys(ashaClips).length === 10 && Object.keys(vexClips).length === 10,
    ashaClips,
    vexClips,
  };

  // 2. Explore walk-bot from spawn -> bar centre, foundry, bridge, stair lanes, rooftop + elevator
  startExplore(true);

  const walkPath = (waypoints, startPos = null, speed = 3.6) => {
    if (startPos) {
      asha.pos.set(startPos[0], startPos[1], startPos[2]);
      asha.lastSafe.copy(asha.pos);
      asha.velY = 0;
      asha.grounded = true;
    }
    let minY = Infinity;
    let maxY = -Infinity;
    let fell = false;
    for (const [tx, tz] of waypoints) {
      for (let step = 0; step < 1800; step++) {
        const dx = tx - asha.pos.x;
        const dz = tz - asha.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.45) break;
        const mx = (dx / d) * speed;
        const mz = (dz / d) * speed;
        physics.stepPlayer(asha, mx, mz, SIM_DT);
        if (asha.pos.y < minY) minY = asha.pos.y;
        if (asha.pos.y > maxY) maxY = asha.pos.y;
        if (asha.pos.y < -11.5) {
          fell = true;
          break;
        }
      }
      if (fell) break;
    }
    const last = waypoints[waypoints.length - 1];
    const endDist = Math.hypot(asha.pos.x - last[0], asha.pos.z - last[1]);
    return {
      endPos: [+asha.pos.x.toFixed(2), +asha.pos.y.toFixed(2), +asha.pos.z.toFixed(2)],
      endDist: +endDist.toFixed(2),
      minY: +minY.toFixed(2),
      maxY: +maxY.toFixed(2),
      fell,
      pass: !fell && endDist < 1.2,
    };
  };

  const toBar = walkPath([[0, 0], [0, -4.0], [0, -10.5], [-2.4, -12.0], [-2.4, -16.0], [0, -15.8]], [0, 0, 0]);
  const toFoundry = walkPath([[0, 0], [-15, 0], [-28, 0]], [0, 0, 0]);
  const toBridge = walkPath([[0, 0], [15, 0], [52, 0]], [0, 0, 0]);
  const toRoofByStairs = walkPath(
    [[54, 0], [57.6, 0], [57.6, 11.4], [77.2, 11.4], [77.2, 7.5], [69, 0]],
    [54, 0, 0]
  );

  // Test elevator ride from y=0 -> y=15 carrying player, then walk onto rooftop!
  physics.resetElevator(0);
  asha.pos.set(57.2, 0, -3.0);
  asha.lastSafe.copy(asha.pos);
  asha.velY = 0;
  asha.grounded = true;
  for (let i = 0; i < 420; i++) {
    physics.updateElevator(SIM_DT, asha.pos, true);
    physics.stepPlayer(asha, 0, 0, SIM_DT);
  }
  const elevTopY = +asha.pos.y.toFixed(2);
  const elevCarY = +physics.elevY.toFixed(2);
  const exitRoof = walkPath([[61.0, -3.0], [66.0, -2.0]], null);

  results.navigation = {
    toBar: { ...toBar, pass: toBar.pass && Math.abs(toBar.endPos[1] - (-4)) < 0.35 },
    toFoundry: { ...toFoundry, pass: toFoundry.pass && Math.abs(toFoundry.endPos[1]) < 0.35 },
    toBridge: { ...toBridge, pass: toBridge.pass && Math.abs(toBridge.endPos[1]) < 0.35 },
    toRoofByStairs: { ...toRoofByStairs, pass: toRoofByStairs.pass && Math.abs(toRoofByStairs.endPos[1] - 15) < 0.35 },
    elevator: {
      elevTopY,
      elevCarY,
      exitRoofPos: exitRoof.endPos,
      pass: Math.abs(elevTopY - 15) < 0.35 && Math.abs(elevCarY - 15) < 0.1 && exitRoof.pass && Math.abs(exitRoof.endPos[1] - 15) < 0.35,
    },
  };
  results.navigation.pass =
    results.navigation.toBar.pass &&
    results.navigation.toFoundry.pass &&
    results.navigation.toBridge.pass &&
    results.navigation.toRoofByStairs.pass &&
    results.navigation.elevator.pass;

  // 3. AI 20-second simulated combat test (approach, attack, block, retreat all observed)
  startMatch();
  roundPhase = 'active';
  vexAI.clearLog();
  vexAI.reset();
  asha.resetForRound(31, 1);
  vex.resetForRound(39, -1);

  for (let tick = 0; tick < 1200; tick++) {
    // Keep both alive during 20s AI behavioral observation
    if (asha.hp < 35) asha.hp = 100;
    if (vex.hp < 35) vex.hp = 100;
    // Have ASHA close in to sparring distance and jab periodically so VEX reacts with approach, attack, block, and post-combo retreat
    const gap = vex.pos.x - asha.pos.x;
    if (Math.abs(gap) > 2.2 && asha.canAct()) {
      asha.pos.x += Math.sign(gap) * 1.4 * SIM_DT;
    } else if (tick % 32 === 0 && asha.canAct()) {
      input.queuedActions.push('jab');
    }
    stepFight(SIM_DT);
    simElapsed += SIM_DT;
  }
  results.ai20s = {
    seen: { ...vexAI.seen },
    logSample: vexAI.eventLog.slice(0, 16),
    pass:
      vexAI.seen.approach > 0 &&
      vexAI.seen.attack > 0 &&
      vexAI.seen.block > 0 &&
      vexAI.seen.retreat > 0,
  };

  // 4. KO -> slow-mo (0.25x) -> next round -> best of 3 -> REMATCH
  startMatch();
  roundPhase = 'active';
  asha.resetForRound(34.5, 1);
  vex.resetForRound(35.6, -1);
  vex.hp = 6;
  // Deal lethal special hit on Round 1
  resolveAttackContact(asha, vex, {
    move: 'special', hitNum: 1, isFinisher: true, damage: 18,
    reach: 2.4, hitstop: 0.09, shake: 0.12, pushback: 0.9, heavy: true, isSpecial: true,
  });
  const slowmoTriggered = roundPhase === 'ko_slowmo' && worldTimeScale === 0.25 && vex.state === 'ko';
  // Advance past 2.5s slow-mo + 3.0s round_over -> should enter Round 2!
  for (let i = 0; i < 360; i++) stepFight(SIM_DT);
  const enteredRound2 = roundNum === 2 && ashaWins === 1;

  // Win Round 2 -> should reach match_over (2-0) and show REMATCH!
  roundPhase = 'active';
  asha.resetForRound(34.5, 1);
  vex.resetForRound(35.6, -1);
  vex.hp = 6;
  resolveAttackContact(asha, vex, {
    move: 'special', hitNum: 1, isFinisher: true, damage: 18,
    reach: 2.4, hitstop: 0.09, shake: 0.12, pushback: 0.9, heavy: true, isSpecial: true,
  });
  for (let i = 0; i < 200; i++) stepFight(SIM_DT);
  const reachedMatchOver = roundPhase === 'match_over' && ashaWins === 2 && matchOver.classList.contains('active');

  // Test REMATCH resets match cleanly
  document.getElementById('btn-rematch').click();
  const rematchResetOk = roundNum === 1 && ashaWins === 0 && vexWins === 0 && !matchOver.classList.contains('active');

  results.koAndMatch = {
    slowmoTriggered,
    enteredRound2,
    reachedMatchOver,
    rematchResetOk,
    pass: slowmoTriggered && enteredRound2 && reachedMatchOver && rematchResetOk,
  };

  // 5. Render a fresh fight frame (both fighters side-by-side in crisp close-up if requested)
  roundPhase = 'active';
  asha.resetForRound(33.9, 1);
  vex.resetForRound(36.1, -1);
  if (opts.sideBySideCamera) {
    // Face slightly toward camera so both ASHA's teal jacket/amber gauntlets and VEX's crimson jacket/mechanical green left arm shine!
    asha.root.rotation.y = 0.28;
    vex.root.rotation.y = -0.28;
    asha.playAnim('idle', 0, 1.0);
    vex.playAnim('idle', 0, 1.0);
    asha.updateMixer(0.2);
    vex.updateMixer(0.2);
    camera.fov = 34;
    camera.updateProjectionMatrix();
    camera.position.set(35.0, 1.35, 3.6);
    camera.lookAt(35.0, 0.98, 0);
    world.updateAtmosphere(0.016, simElapsed, camera.position, new THREE.Vector3(35, 1, 0));
  } else {
    updateCamera(0.5);
    world.updateAtmosphere(0.016, simElapsed, camera.position, camLook);
  }
  vfx.updateBlobShadows(asha.pos, vex.pos, true);
  post.render();

  const calls = post.lastCalls;
  const tris = post.lastTris;
  results.renderStats = {
    drawCalls: calls,
    maxDrawCalls: Math.max(calls, perf.maxDrawCalls),
    triangles: tris,
    pixelRatio: post.pixelRatio,
    avgFrameMs: +perf.frameMs.toFixed(2),
    mapVisibleMeshes: world.visibleMeshCount,
    mapColliders: world.colliderNodeCount,
    distinctFighterGeoms: asha.skinnedMesh.geometry !== vex.skinnedMesh.geometry,
    ashaVerts: asha.skinnedMesh.geometry.attributes.position.count,
    vexVerts: vex.skinnedMesh.geometry.attributes.position.count,
    pass: calls <= 150 && asha.skinnedMesh.geometry !== vex.skinnedMesh.geometry,
  };

  results.allPassed =
    results.animations.pass &&
    results.navigation.pass &&
    results.ai20s.pass &&
    results.koAndMatch.pass &&
    results.renderStats.pass;

  return results;
};

// Expose debug camera helpers for crisp screenshot verification (does not affect gameplay)
window.__selftestHoldSideBySide = () => {
  loopRunning = false;
  asha.resetForRound(32.15, 1);
  vex.resetForRound(33.85, -1);
  asha.root.rotation.y = 0.28;
  vex.root.rotation.y = -0.28;
  asha.playAnim('idle', 0, 1.0);
  vex.playAnim('idle', 0, 1.0);
  asha.updateMixer(0.25);
  vex.updateMixer(0.25);
  camera.fov = 34;
  camera.updateProjectionMatrix();
  camera.position.set(33.0, 1.25, 3.85);
  camera.lookAt(33.0, 0.96, 0);
  vfx.updateBlobShadows(asha.pos, vex.pos, true);
  world.updateAtmosphere(0.016, 1, camera.position, new THREE.Vector3(33, 1, 0));
  post.render();
};

window.__setFightView = () => {
  startMatch();
  roundPhase = 'active';
  bannerWrap.classList.remove('show');
  asha.resetForRound(33.2, 1);
  vex.resetForRound(36.8, -1);
  asha.playAnim('idle', 0, 1.0);
  vex.playAnim('idle', 0, 1.0);
  asha.updateMixer(0.2);
  vex.updateMixer(0.2);
  camPos.set(35, 5.8, 10.0);
  camLook.set(35, 1.0, 0);
  camera.fov = 32;
  camera.updateProjectionMatrix();
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  vfx.updateBlobShadows(asha.pos, vex.pos, true);
  world.updateAtmosphere(0.016, 1, camera.position, camLook);
  post.render();
  if (!loopRunning) {
    loopRunning = true;
    lastNow = performance.now();
    requestAnimationFrame(animate);
  }
};

// =============================================================================
// BOOTSTRAP
// =============================================================================
async function init() {
  try {
    setLoading(8, 'Loading Zaun Underbridge map...');
    world = await loadWorld(scene, (p) => setLoading(8 + p * 36, 'Loading Zaun Underbridge map...'));
    physics = new WorldPhysics(world.bvh, world.elevatorCar);

    setLoading(46, 'Rigging ASHA & 10 combat clips...');
    asha = await loadFighter('asha', scene, (p) => setLoading(46 + p * 25, 'Rigging ASHA & 10 combat clips...'));

    setLoading(73, 'Rigging VEX & mechanical arm...');
    vex = await loadFighter('vex', scene, (p) => setLoading(73 + p * 24, 'Rigging VEX & mechanical arm...'));

    setLoading(100, 'Ready!');

    // Position fighters face-to-face on the bridge behind title screen
    asha.resetForRound(32.5, +1);
    vex.resetForRound(37.5, -1);
    vex.root.visible = true;
    updateFightHud();

    loadingScreen.classList.remove('active');
    setModeUI('title');
    document.body.dataset.gameReady = '1';

    loopRunning = true;
    lastNow = performance.now();
    requestAnimationFrame(animate);
  } catch (err) {
    console.error('Boot failed:', err);
    loadingStatus.textContent = `Load error: ${err.message}`;
  }
}

init();
