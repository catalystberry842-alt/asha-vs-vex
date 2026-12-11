import * as THREE from 'three';
import { createWorld } from './world.js';
import { createPostProcessing } from './post.js';
import { loadCharacterAssets } from './characterLoader.js';
import { Fighter } from './fighter.js';
import { CombatSystem } from './combat.js';
import { VFXSystem } from './vfx.js';
import { CameraAndCinematics } from './cinematics.js';
import { HUD } from './hud.js';
import { SoundEngine } from './audio.js';
import { InputController } from './controls.js';
import { ByteProgressTracker } from './assetTracker.js';

// =============================================================================
// DESKTOP PC MAX-GRAPHICS RENDERER, SCENE & CAMERA
// =============================================================================
const canvas = document.getElementById('game-canvas');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(
  58,
  window.innerWidth / Math.max(1, window.innerHeight),
  0.15,
  900
);
camera.position.set(0, 2.4, 27.0);

// =============================================================================
// CORE SYSTEMS
// =============================================================================
const hud = new HUD();
const audio = new SoundEngine();
const vfx = new VFXSystem(scene);
const post = createPostProcessing(renderer, scene, camera);
const cinematics = new CameraAndCinematics(camera, vfx, hud, post, audio);

let world = null;
let player = null;
let thugs = [];
let vex = null;
let combat = null;
let input = null;

// App lifecycle: 'loading' | 'title' | 'playing' | 'paused' | 'victory' | 'defeat'
let appMode = 'loading';
let elapsedTime = 0;
let lastFrameMs = performance.now();
let pendingRecenter = false;
let sprintLineBlend = 0;

// Automatic frame-rate protection (one-way quality drop if avg frame time > 20ms for 3s)
let qualityTier = 'HIGH';
let currentDprCap = Math.min(window.devicePixelRatio || 1, 2);
let slowAccumSec = 0;
let slowFrames = 0;
let slowFrameMsSum = 0;
let shadowSteppedDown = false;

function monitorFrameBudget(rawFrameMs) {
  if (appMode !== 'playing') {
    slowAccumSec = 0;
    slowFrames = 0;
    slowFrameMsSum = 0;
    return;
  }
  // Ignore tab-switch spikes > 250ms
  if (rawFrameMs <= 0 || rawFrameMs > 250) return;

  slowAccumSec += rawFrameMs * 0.001;
  slowFrames++;
  slowFrameMsSum += rawFrameMs;

  if (slowAccumSec >= 3.0) {
    const avgMs = slowFrameMsSum / Math.max(1, slowFrames);
    slowAccumSec = 0;
    slowFrames = 0;
    slowFrameMsSum = 0;

    if (avgMs > 20.0) {
      let changed = false;
      if (qualityTier !== 'MEDIUM') {
        qualityTier = 'MEDIUM';
        post.setQualityTier('MEDIUM');
        hud.setQualityLabel('MEDIUM');
        changed = true;
      }
      if (currentDprCap > 1.0) {
        currentDprCap = Math.max(1.0, Math.round((currentDprCap - 0.25) * 100) / 100);
        post.setPixelRatioCap(currentDprCap);
        changed = true;
      }
      if (!shadowSteppedDown && world?.stepDownShadowMap) {
        world.stepDownShadowMap();
        shadowSteppedDown = true;
        changed = true;
      }
      if (changed) {
        console.info(
          `[Quality] Dropped to ${qualityTier} (dprCap=${currentDprCap}, shadow=${world?.getShadowMapSize?.() || 'n/a'}) after avg ${avgMs.toFixed(1)}ms`
        );
      }
    }
  }
}

// Reusable scratch vectors (zero per-frame allocations)
const _moveWorld = new THREE.Vector3();
const _titleLook = new THREE.Vector3();
const _titleCam = new THREE.Vector3();

// =============================================================================
// RESIZE HANDLER
// =============================================================================
window.addEventListener('resize', () => {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  post.resize(w, h);
});

// =============================================================================
// GAME LIFECYCLE FLOWS
// =============================================================================
function showTitleScreen() {
  appMode = 'title';
  input?.setGameplayActive(false);
  audio.setBgmMode('title');
  hud.showTitle(() => startGame());
}

function startGame() {
  if (!combat || !player) return;
  audio.init();
  restartGame();
  hud.showFirstRunHintOnce();
  // Attempt pointer lock on the play-button click gesture (graceful no-op if blocked)
  input?.requestPointerLock();
}

function restartGame() {
  if (!combat || !world || !player) return;

  cinematics.cancelCinematic();
  vfx.clear();
  world.resetWorld();

  post.setHitChromatic(0);
  post.setSpeedLines(0, 0xffffff);
  post.setSpecialGrade(0);
  post.setBloomStrength(0.50);
  post.setCinematicDof(false);
  sprintLineBlend = 0;
  pendingRecenter = false;

  combat.resetEncounter();
  cinematics.reset(player);
  cinematics.update(0.016, player, null, world);

  input?.clearBuffer();
  appMode = 'playing';
  hud.hideOverlays();
  hud.setGameplayVisible(true);
  hud.setMuted(audio.isMuted());
  input?.setGameplayActive(true);
  audio.setBgmMode('street');
}

function pauseGame() {
  if (appMode !== 'playing') return;
  appMode = 'paused';
  input?.setGameplayActive(false);
  hud.showPause(
    () => resumeGame(),
    () => restartGame()
  );
}

function resumeGame() {
  if (appMode !== 'paused') return;
  appMode = 'playing';
  hud.hideOverlays();
  hud.setGameplayVisible(true);
  input?.setGameplayActive(true);
  input?.requestPointerLock();
}

function handleTogglePause() {
  if (appMode === 'playing') {
    pauseGame();
  } else if (appMode === 'paused') {
    resumeGame();
  }
}

function handleVictory(stats) {
  appMode = 'victory';
  input?.setGameplayActive(false);
  hud.showVictory(stats, () => restartGame());
}

function handleDefeat() {
  appMode = 'defeat';
  input?.setGameplayActive(false);
  hud.showDefeat(() => restartGame());
}

// =============================================================================
// INPUT -> COMBAT BRIDGE (WITH TRUE 160ms INPUT BUFFERING)
// =============================================================================
const ACTION_PRIORITY = ['special', 'dodge', 'heavy', 'kick', 'light', 'jump', 'taunt'];

function processGameplayInput(dt) {
  if (!input || !combat || !player) return;

  // Apply camera mouse-look / right-stick / arrow-key orbit
  const { dx, dy } = input.consumeLookDelta();
  if (dx !== 0 || dy !== 0) {
    cinematics.addLookDelta(dx, dy);
  }

  // Handle Tab / R3 recenter + target focus toggle
  let doRecenter = false;
  if (pendingRecenter) {
    pendingRecenter = false;
    doRecenter = true;
    cinematics.recenter(player);
  }

  // Camera-relative horizontal movement vector
  // CameraAndCinematics forward = (sin(yaw), 0, cos(yaw)), right = (-cos(yaw), 0, sin(yaw))
  const mv = input.getMoveVector();
  const camYaw = cinematics.getForwardYaw();
  const fwdX = Math.sin(camYaw);
  const fwdZ = Math.cos(camYaw);
  const rightX = -Math.cos(camYaw);
  const rightZ = Math.sin(camYaw);

  _moveWorld.set(
    fwdX * mv.forward + rightX * mv.right,
    0,
    fwdZ * mv.forward + rightZ * mv.right
  );
  if (_moveWorld.lengthSq() > 1) {
    _moveWorld.normalize();
  }

  const sprinting = input.isSprinting() && _moveWorld.lengthSq() > 0.04;
  player.isSprinting = sprinting;
  player.isAirborne = !player.grounded;

  // Peek highest-priority action currently inside the 160ms input buffer
  const buffered = input.peekBufferedAction(ACTION_PRIORITY);
  const hasBufferedParry = input.peekBufferedAction(['parry']) !== null;
  const wantBlock = input.isBlocking() || hasBufferedParry;

  // Snapshot state before dispatching so we only consume buffered actions when accepted!
  const prevState = player.state;
  const prevMove = player.currentMove;
  const prevStateTimer = player.stateTimer;
  const prevGrounded = player.grounded;
  const prevBlocking = player.blocking;
  const prevSunrise = combat.sunriseActive;

  combat.handlePlayerInput(
    {
      moveWorld: _moveWorld,
      sprint: sprinting,
      block: wantBlock,
      recenter: doRecenter,
      special: buffered === 'special',
      dodge: buffered === 'dodge',
      heavyAttack: buffered === 'heavy',
      kick: buffered === 'kick',
      lightAttack: buffered === 'light',
      jump: buffered === 'jump',
      taunt: buffered === 'taunt',
    },
    dt
  );

  // Consume buffered parry press once block engages (or if player cannot block right now)
  if (hasBufferedParry && (player.blocking || !prevBlocking && player.state === 'block')) {
    input.consumeBufferedAction(['parry']);
  }

  // Consume buffered action if it triggered a state/move transition (or if special lacked charge)
  if (buffered) {
    const stateChanged =
      player.state !== prevState ||
      player.currentMove !== prevMove ||
      player.stateTimer < prevStateTimer ||
      player.grounded !== prevGrounded ||
      combat.sunriseActive !== prevSunrise;

    if (stateChanged || (buffered === 'special' && !combat.canUseSpecial())) {
      input.consumeBufferedAction([buffered]);
    }
  }
}

// =============================================================================
// MAIN SIMULATION & RENDER LOOP
// =============================================================================
function animate(nowMs) {
  requestAnimationFrame(animate);

  const rawMs = nowMs - lastFrameMs;
  const rawDt = rawMs * 0.001;
  lastFrameMs = nowMs;
  const dt = Math.min(Math.max(rawDt || 0.016, 0.001), 0.05);

  if (appMode === 'loading') {
    return;
  }

  monitorFrameBudget(rawMs);

  input?.update(dt);

  if (appMode === 'paused') {
    post.render();
    return;
  }

  elapsedTime += dt;

  // Smoothly decay impact chromatic aberration pulse
  if (post.animePass?.uniforms?.uChromatic) {
    const curChromatic = post.animePass.uniforms.uChromatic.value;
    if (curChromatic > 0.001) {
      post.setHitChromatic(Math.max(0, curChromatic - dt * 2.8));
    }
  }

  if (appMode === 'title') {
    // Live sunlit daytime Street Zone backdrop behind the desktop title screen
    world.update(dt, elapsedTime);
    player.update(dt, world, true);
    vfx.update(dt);

    // Gentle heroic anime camera angle framing ASHA in the cobblestone alley looking north
    const p = player.position;
    const sway = Math.sin(elapsedTime * 0.42) * 0.55;
    _titleCam.set(p.x + 1.35 + sway, p.y + 1.85, p.z + 3.85);
    _titleLook.set(p.x - 0.15, p.y + 1.42, p.z - 5.5);
    camera.position.copy(_titleCam);
    camera.lookAt(_titleLook);

    post.render();
    return;
  }

  // Active gameplay / victory / defeat
  const cinematicActive = cinematics.isCinematicActive();

  if (appMode === 'playing' && !cinematicActive) {
    processGameplayInput(dt);
  } else if (player) {
    player.isSprinting = false;
    player.isAirborne = !player.grounded;
  }

  // Combat & character simulation (handles hit-stop pause on fighters internally)
  const hitStopped = combat.update(dt);

  // Subtle sprint speed lines when ASHA sprints (never override cinematics or VEX rush!)
  const vexRushing = Boolean(vex && vex.visible && vex.state === 'rush');
  if (!cinematicActive && !vexRushing && appMode === 'playing') {
    const targetSprintLines = player.isSprinting && player.grounded ? 0.34 : 0;
    const prevBlend = sprintLineBlend;
    sprintLineBlend = THREE.MathUtils.lerp(sprintLineBlend, targetSprintLines, Math.min(1, dt * 8));
    if (sprintLineBlend > 0.01 || prevBlend > 0.01) {
      post.setSpeedLines(sprintLineBlend > 0.01 ? sprintLineBlend : 0, 0xfff4d6);
    }
  } else {
    sprintLineBlend = 0;
  }

  // Keep world clouds/bunting/debris alive (slow slightly during hit-stop for heavy impact feel)
  world.update(hitStopped ? dt * 0.15 : dt, elapsedTime);
  if (player) {
    world.updateShadowFocus(player.position);
  }

  // VFX and camera/cinematics ALWAYS run at full dt so hit flashes & camera shake stay snappy!
  vfx.update(dt);

  const activeEnemies = combat.getActiveEnemies();
  const lockTarget =
    combat.lockedTarget && combat.lockedTarget.isAlive
      ? combat.lockedTarget
      : combat.phase === 'vex_boss' && vex && vex.isAlive
        ? vex
        : null;
  cinematics.update(dt, player, lockTarget, world, activeEnemies);

  // Skip outline pass for thugs farther than 25 m from the camera
  const outlineCutoffSq = 25 * 25;
  for (let i = 0; i < thugs.length; i++) {
    const thug = thugs[i];
    if (!thug) continue;
    thug.setOutlinesVisible(thug.position.distanceToSquared(camera.position) <= outlineCutoffSq);
  }

  // Update storyboard HUD
  const hudState = combat.getHudState();
  if (player && !player.grounded && hudState.combo > 0) {
    hudState.comboLabel = 'AIR COMBO';
  }
  hud.update(hudState, camera);

  post.render();
}

// =============================================================================
// CLEAN NON-INTRUSIVE DEBUG / VERIFICATION HOOK (window.__GAME__)
// =============================================================================
function ensurePlayingForDebug() {
  if (appMode === 'title' || appMode === 'paused' || appMode === 'victory' || appMode === 'defeat') {
    appMode = 'playing';
    hud.hideOverlays();
    hud.setGameplayVisible(true);
    input?.setGameplayActive(true);
  }
}

function installDebugHook() {
  window.__GAME__ = {
    get ready() {
      return appMode !== 'loading';
    },
    get scene() {
      return scene;
    },
    get camera() {
      return camera;
    },
    get renderer() {
      return renderer;
    },
    get world() {
      return world;
    },
    get combat() {
      return combat;
    },
    get cinematics() {
      return cinematics;
    },
    get vfx() {
      return vfx;
    },
    get hud() {
      return hud;
    },
    get audio() {
      return audio;
    },
    get input() {
      return input;
    },
    get player() {
      return player;
    },
    get thugs() {
      return thugs;
    },
    get vex() {
      return vex;
    },

    startGame() {
      startGame();
      return this.getState();
    },

    restartGame() {
      restartGame();
      return this.getState();
    },

    pause() {
      pauseGame();
      return this.getState();
    },

    resume() {
      resumeGame();
      return this.getState();
    },

    teleportToRooftop() {
      ensurePlayingForDebug();
      cinematics.cancelCinematic();
      combat.teleportToRooftop();
      cinematics.reset(player);
      cinematics.update(0.016, player, combat.getActiveEnemies()[0] || null, world);
      return this.getState();
    },

    triggerAirJuggle() {
      ensurePlayingForDebug();
      cinematics.cancelCinematic();
      combat.triggerAirJuggle();
      cinematics.setYaw(player.yaw);
      cinematics.update(0.016, player, combat.lastLaunchedTarget, world);
      return this.getState();
    },

    triggerDiveSlam() {
      ensurePlayingForDebug();
      cinematics.cancelCinematic();
      combat.triggerDiveSlam();
      return this.getState();
    },

    triggerVexIntro() {
      ensurePlayingForDebug();
      combat.triggerVexIntro();
      return this.getState();
    },

    triggerSunriseFinale(forceFree = true) {
      ensurePlayingForDebug();
      if (combat.phase === 'street') {
        combat.teleportToRooftop();
      }
      if (forceFree && combat.specialCharge < 100) {
        combat.specialCharge = 300;
      }
      combat.triggerSunriseFinale(forceFree);
      return this.getState();
    },

    triggerAction(actionName) {
      ensurePlayingForDebug();
      input?.bufferAction(actionName);
      return this.getState();
    },

    setCombo(count = 9) {
      if (!combat) return null;
      combat.comboCount = Math.max(0, count | 0);
      combat.comboTimer = combat.comboMaxTime;
      return this.getState();
    },

    setSpecialCharge(charge = 300) {
      if (!combat) return null;
      combat.specialCharge = Math.max(0, Math.min(300, Number(charge) || 0));
      return this.getState();
    },

    orbitCamera(dx, dy) {
      cinematics.addLookDelta(dx, dy);
      return { yaw: cinematics.getYaw(), pitch: cinematics.pitch };
    },

    setCameraYaw(yaw) {
      cinematics.setYaw(yaw);
      return { yaw: cinematics.getYaw() };
    },

    recenterCamera() {
      cinematics.recenter(player);
      return { yaw: cinematics.getYaw(), pitch: cinematics.pitch };
    },

    getState() {
      const serFighter = (f) =>
        f
          ? {
              id: f.id,
              role: f.role,
              hp: f.hp,
              maxHp: f.maxHp,
              alive: f.isAlive,
              visible: f.visible,
              state: f.state,
              currentAnim: f.currentAnim,
              currentMove: f.currentMove,
              grounded: f.grounded,
              height: f.height,
              yaw: f.yaw,
              pos: {
                x: Number(f.position.x.toFixed(3)),
                y: Number(f.position.y.toFixed(3)),
                z: Number(f.position.z.toFixed(3)),
              },
            }
          : null;

      return {
        appMode,
        phase: combat?.phase || null,
        cinematicActive: cinematics.isCinematicActive(),
        cinematicType: cinematics.cinematic?.type || null,
        cinematicTime: cinematics.cinematic?.t || 0,
        combo: combat?.comboCount ?? 0,
        specialCharge: combat?.specialCharge ?? 0,
        specialPips: combat?.specialPips ?? 0,
        stats: combat ? { ...combat.stats } : null,
        player: serFighter(player),
        thugs: thugs.map(serFighter),
        vex: serFighter(vex),
        camera: {
          pos: {
            x: Number(camera.position.x.toFixed(3)),
            y: Number(camera.position.y.toFixed(3)),
            z: Number(camera.position.z.toFixed(3)),
          },
          yaw: Number(cinematics.getYaw().toFixed(4)),
          pitch: Number(cinematics.pitch.toFixed(4)),
          fov: Number(camera.fov.toFixed(2)),
        },
        renderer: {
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          pixelRatio: renderer.getPixelRatio(),
        },
        layout: world?.layout || null,
      };
    },
  };
}

// =============================================================================
// ASYNC BOOTSTRAP
// =============================================================================
async function init() {
  try {
    hud.setLoading(3, 'Initializing desktop graphics pipeline...');

    const tracker = new ByteProgressTracker((pct, label) => {
      hud.setLoading(4 + pct * 0.90, label);
    });
    // Seed initial byte estimates so percentage stays smooth before Content-Length headers arrive
    tracker.register('asha_model', 1_420_000, 'Loading ASHA model...');
    tracker.register('asha_clips', 666_000, 'Loading ASHA animations...');
    tracker.register('vex_model', 1_360_000, 'Loading VEX model...');
    tracker.register('vex_clips', 916_000, 'Loading VEX animations...');
    tracker.register('prop_flower_box', 1_080_000, 'Loading street props...');
    tracker.register('prop_barrel', 806_000, 'Loading street props...');
    tracker.register('prop_market_stall', 1_000_000, 'Loading street props...');
    tracker.register('prop_castle', 606_000, 'Loading distant castle...');
    tracker.register('map_glb', 2_850_000, 'Loading city backdrop...');
    tracker.register('sky_hdri', 5_450_000, 'Loading daytime sky lighting...');

    const [loadedWorld, charAssets] = await Promise.all([
      createWorld(scene, renderer, tracker),
      loadCharacterAssets(tracker),
    ]);
    world = loadedWorld;

    hud.setLoading(95, 'Instantiating ASHA, rooftop thugs & VEX boss...');
    player = new Fighter(charAssets.createAshaInstance(), {
      id: 'asha',
      name: 'ASHA',
      role: 'asha',
      team: 'player',
    });
    scene.add(player.root);

    thugs = [0, 1, 2].map((variant) => {
      const t = new Fighter(charAssets.createThugInstance(variant), {
        id: `thug_${variant}`,
        name: variant === 0 ? 'BLADE THUG' : variant === 1 ? 'PIPE THUG' : 'BRAWLER THUG',
        role: 'thug',
        team: 'enemy',
        variant,
      });
      scene.add(t.root);
      return t;
    });

    vex = new Fighter(charAssets.createVexInstance(), {
      id: 'vex',
      name: 'VEX',
      role: 'vex',
      team: 'enemy',
    });
    scene.add(vex.root);

    combat = new CombatSystem({
      player,
      thugs,
      vex,
      world,
      vfx,
      audio,
      hud,
      camera: cinematics,
      post,
      onVictory: handleVictory,
      onDefeat: handleDefeat,
    });

    input = new InputController(canvas, {
      onAnyGesture: () => {
        audio.init();
      },
      onTogglePause: () => {
        handleTogglePause();
      },
      onToggleMute: () => {
        audio.init();
        const muted = audio.toggleMute();
        hud.setMuted(muted);
      },
      onRecenterCamera: () => {
        pendingRecenter = true;
      },
      onConfirmMenu: () => {
        if (appMode === 'title') {
          startGame();
        } else if (appMode === 'paused') {
          resumeGame();
        } else if (appMode === 'victory' || appMode === 'defeat') {
          restartGame();
        }
      },
    });

    combat.resetEncounter();
    cinematics.reset(player);
    installDebugHook();

    hud.setLoading(100, 'Ready!');
    showTitleScreen();

    lastFrameMs = performance.now();
    requestAnimationFrame(animate);
  } catch (err) {
    console.error('[UNDERBRIDGE] Fatal bootstrap error:', err);
    hud.setLoading(100, `Load error: ${err?.message || err}`);
  }
}

init();
