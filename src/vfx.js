import * as THREE from 'three';

/**
 * Stylized 2D-in-3D Cel-Shaded Anime VFX System for UNDERBRIDGE: ASHA vs VEX.
 * Zero fuzzy realistic smoke or soft blurred particles — every effect uses
 * sharp, hard-edged custom GLSL shaders on curved ribbons, torus-arc meshes,
 * starburst cards, ground molten-crack decals, cel dust puffs, and debris meshes.
 */

// ─── Shared Cel-Anime GLSL Shaders ───────────────────────────────────────────

const FIRE_ARC_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FIRE_ARC_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uEdgeColor;
  uniform float uIntensity;
  uniform float uJaggedness;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    // vUv.x = along the arc [0..1], vUv.y = across ribbon width [0..1]
    float head = smoothstep(0.0, 0.42, uProgress);
    float tail = smoothstep(0.22, 1.0, uProgress);

    // Sweeping anime wipe along U
    float headMask = 1.0 - smoothstep(head - 0.08, head + 0.02, vUv.x);
    float tailMask = smoothstep(tail - 0.06, tail + 0.08, vUv.x);
    float along = headMask * tailMask;

    // Sharp pointed tips at both ends of active sweep
    float tipTaper = sin(clamp((vUv.x - tail) / max(0.08, head - tail), 0.0, 1.0) * 3.14159);

    // Stylized jagged anime flame tongues along the ribbon
    float n1 = noise(vec2(vUv.x * 11.0 - uTime * 7.5, vUv.y * 3.5));
    float n2 = noise(vec2(vUv.x * 23.0 - uTime * 13.0, vUv.y * 6.0));
    float flameWave = (n1 * 0.65 + n2 * 0.35) * uJaggedness;

    // Cross-section distance from center (0.5), biased slightly outward for licking flames
    float dCenter = abs(vUv.y - 0.48) * 2.0;
    float halfWidth = clamp(0.18 + tipTaper * 0.78 + flameWave * 0.38 - uProgress * 0.25, 0.0, 1.15);

    // Hard-edged anime alpha cutoff
    float shape = halfWidth - dCenter;
    float alpha = step(0.02, shape) * step(0.08, along);
    if (alpha < 0.5) discard;

    // Crisp 3-band cel color ramp: blazing yellow-white core -> gold-orange mid -> vermilion edge
    float coreBand = smoothstep(0.46, 0.52, shape + (n2 - 0.4) * 0.14);
    float midBand  = smoothstep(0.18, 0.24, shape + (n1 - 0.45) * 0.16);

    vec3 col = mix(uEdgeColor, uMidColor, midBand);
    col = mix(col, uCoreColor, coreBand);

    // Subtle crisp anime speed-streak lines along the slash
    float streak = step(0.74, sin(vUv.y * 28.0 + n1 * 3.0) * 0.5 + 0.5) * midBand;
    col = mix(col, uCoreColor * 1.15, streak * 0.55);

    float fade = 1.0 - smoothstep(0.75, 1.0, uProgress);
    gl_FragColor = vec4(col * uIntensity, fade * 0.96);
  }
`;

const STARBURST_FRAG = /* glsl */ `
  uniform float uProgress;
  uniform vec3 uColor;
  uniform float uSpikes;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float a = atan(p.y, p.x);

    // Asymmetric needle spikes like classic anime hit-flashes
    float s1 = pow(abs(cos(a * uSpikes * 0.5)), 5.0);
    float s2 = pow(abs(cos(a * uSpikes * 0.25 + 0.65)), 7.0) * 0.55;
    float radius = 0.16 + s1 * 0.62 + s2 * 0.42;
    radius *= (1.0 - uProgress * 0.55);

    // Crisp hard cutoff
    if (r > radius) discard;

    // Bright incandescent yellow-white center, vibrant saturated outer spikes
    float core = step(r, radius * 0.38);
    vec3 col = mix(uColor * 1.15, vec3(1.38, 1.32, 1.05), core);
    float alpha = 1.0 - smoothstep(0.65, 1.0, uProgress);
    gl_FragColor = vec4(col, alpha);
  }
`;

const CRACK_DECAL_FRAG = /* glsl */ `
  uniform float uAge;
  uniform float uDuration;
  uniform float uSeed;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1 + uSeed, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 0.98) discard;

    float ang = atan(p.y, p.x);
    float jagged = noise(vec2(ang * 3.2, r * 4.5 + uSeed)) * 0.48
                 + noise(vec2(ang * 9.0, r * 9.0)) * 0.2;

    // Primary radiating jagged lightning-style fracture rays
    float rays = abs(sin(ang * 5.0 + jagged * 4.2));
    float subRays = abs(sin(ang * 9.0 - jagged * 5.8 + 1.3));
    float crackLine = 1.0 - smoothstep(0.0, 0.085 * (1.05 - r * 0.72), rays);
    float subLine   = (1.0 - smoothstep(0.0, 0.05 * (1.0 - r * 0.65), subRays)) * step(0.18, r);

    // Concentric fracture ring near crater center
    float ringCrack = 1.0 - smoothstep(0.0, 0.045, abs(r - 0.34 - (jagged - 0.3) * 0.14));
    float centerPit = 1.0 - smoothstep(0.12, 0.24, r + (jagged - 0.3) * 0.12);

    float mask = max(max(crackLine, subLine * 0.85), max(ringCrack * 0.9, centerPit));
    mask *= (1.0 - smoothstep(0.68, 0.96, r + (jagged - 0.35) * 0.22));

    // Dark scorched rock rim around cracks
    float scorch = smoothstep(0.08, 0.22, mask);
    float lava = step(0.32, mask);
    float whiteHot = step(0.72, mask);

    if (scorch < 0.1) discard;

    // Cool down smoothly near end of lifetime
    float lifeT = clamp(uAge / uDuration, 0.0, 1.0);
    float fadeOut = 1.0 - smoothstep(0.72, 1.0, lifeT);
    float heat = 1.0 - smoothstep(0.45, 0.95, lifeT);
    float pulse = 0.9 + 0.1 * sin(uAge * 7.5 + r * 6.0);

    vec3 scorchCol = vec3(0.10, 0.06, 0.04);
    vec3 lavaCol = mix(vec3(0.75, 0.18, 0.02), vec3(1.25, 0.48, 0.04), heat) * pulse;
    vec3 hotCol = mix(vec3(1.05, 0.36, 0.04), vec3(1.42, 1.15, 0.28), heat) * pulse;

    vec3 col = scorchCol;
    col = mix(col, lavaCol, lava);
    col = mix(col, hotCol, whiteHot);

    gl_FragColor = vec4(col, scorch * fadeOut);
  }
`;

const AURA_SHEET_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  uniform vec3 uCoreColor;
  uniform vec3 uMidColor;
  uniform vec3 uDarkColor;
  uniform float uSeed;
  uniform float uIntensity;
  uniform float uOpacity;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1 + uSeed, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    // Rising jagged anime energy flame sheet
    float y = vUv.y;
    float x = abs(vUv.x - 0.5) * 2.0;

    float n1 = noise(vec2(vUv.x * 5.0 + uSeed, y * 4.5 - uTime * 5.2));
    float n2 = noise(vec2(vUv.x * 12.0, y * 9.0 - uTime * 9.5));
    float flame = (n1 * 0.65 + n2 * 0.35);

    // Taper to jagged peaks at top
    float width = (1.0 - y * 0.85) * (0.65 + flame * 0.55);
    float edge = width - x;

    // Cutout flames cleanly
    float alpha = step(0.08, edge) * smoothstep(0.0, 0.12, y);
    if (alpha < 0.5) discard;

    float core = step(0.42, edge + (1.0 - y) * 0.14);
    float mid = step(0.18, edge);

    vec3 col = mix(uDarkColor, uMidColor, mid);
    col = mix(col, uCoreColor, core);

    float env = smoothstep(0.0, 0.12, uProgress) * (1.0 - smoothstep(0.68, 1.0, uProgress));
    gl_FragColor = vec4(col * uIntensity, env * uOpacity);
  }
`;

const DRAGON_BODY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uProgress;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    // vUv.x = 0 (tail) -> 1 (head), vUv.y = around circumference
    float n1 = noise(vec2(vUv.x * 16.0 - uTime * 9.0, vUv.y * 6.0));
    float n2 = noise(vec2(vUv.x * 32.0 - uTime * 16.0, vUv.y * 10.0));
    float scalePattern = sin(vUv.x * 44.0 - uTime * 11.0) * 0.5 + 0.5;
    float f = n1 * 0.52 + n2 * 0.26 + scalePattern * 0.22;

    // Crisp 3-band saturated fiery anime dragon palette matching Row 5 Frame 29:
    // Rich vermilion-red #d92600 -> vivid fiery orange #ff6e00 -> crisp golden core #ffe252
    float coreBand = step(0.72, f + vUv.x * 0.14);
    float midBand  = step(0.32, f + vUv.x * 0.08);

    vec3 colEdge = vec3(0.85, 0.15, 0.0);
    vec3 colMid  = vec3(1.0, 0.43, 0.0);
    vec3 colCore = vec3(1.18, 0.94, 0.28);

    vec3 col = mix(colEdge, colMid, midBand);
    col = mix(col, colCore, coreBand);

    // Tail dissolves into crisp jagged flame licks
    float tailClip = smoothstep(0.0, 0.14, vUv.x + (n1 - 0.5) * 0.14);
    if (tailClip < 0.35) discard;

    float fade = 1.0 - smoothstep(0.86, 1.0, uProgress);
    gl_FragColor = vec4(col, fade * 0.96);
  }
`;

// ─── Procedural Geometry Builders ────────────────────────────────────────────

/**
 * Builds a curved ribbon arc around the Y axis (centered at origin) with UVs:
 * u = 0..1 along arc angle, v = 0..1 from inner radius to outer radius.
 */
function createArcRibbonGeometry(innerR, outerR, startAngle, arcSpan, segments = 32, waveLift = 0.0) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const ang = startAngle + t * arcSpan;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const yOff = Math.sin(t * Math.PI) * waveLift;

    positions.push(ca * innerR, yOff, sa * innerR);
    uvs.push(t, 0);

    positions.push(ca * outerR, yOff + waveLift * 0.22, sa * outerR);
    uvs.push(t, 1);

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a sharp curved flame-tongue fin mesh used for Dive Slam plumes & Dragon fins.
 */
function createFlameTongueGeometry(width = 0.65, height = 2.4, curveBack = 0.55) {
  const segs = 7;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = width * Math.sin(Math.pow(1 - t, 0.72) * Math.PI * 0.85) * (1 - t * 0.2);
    const y = t * height;
    const z = Math.pow(t, 1.8) * curveBack;

    positions.push(-w * 0.5, y, z);
    uvs.push(0, t);
    positions.push(w * 0.5, y, z);
    uvs.push(1, t);

    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a fierce stylized cel-shaded anime Fire Dragon head (snout, open roaring jaw,
 * curved sweeping flame horns, glowing white eyes, and flaming whiskers).
 */
function createFireDragonHead(bodyMat) {
  const head = new THREE.Group();

  const coreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.18, 0.94, 0.28),
    side: THREE.DoubleSide,
  });
  const orangeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.0, 0.43, 0.0),
    side: THREE.DoubleSide,
  });
  const crimsonMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.85, 0.15, 0.0),
    side: THREE.DoubleSide,
  });

  // Upper skull & snout (elongated faceted dragon muzzle pointing +Z)
  const snoutGeom = new THREE.ConeGeometry(0.68, 2.35, 5);
  snoutGeom.rotateX(Math.PI / 2);
  snoutGeom.scale(0.95, 0.72, 1.0);
  const snout = new THREE.Mesh(snoutGeom, bodyMat);
  snout.position.set(0, 0.22, 0.75);
  head.add(snout);

  // Brow ridge plates
  const browGeom = new THREE.BoxGeometry(1.05, 0.34, 1.05);
  const brow = new THREE.Mesh(browGeom, orangeMat);
  brow.position.set(0, 0.45, -0.05);
  brow.rotation.x = 0.16;
  head.add(brow);

  // Lower roaring jaw (angled wide open)
  const jawGeom = new THREE.ConeGeometry(0.48, 1.75, 4);
  jawGeom.rotateX(Math.PI / 2);
  jawGeom.scale(0.88, 0.48, 1.0);
  const jaw = new THREE.Mesh(jawGeom, orangeMat);
  jaw.position.set(0, -0.35, 0.55);
  jaw.rotation.x = 0.36;
  head.add(jaw);

  // Glowing furnace throat core
  const throatGeom = new THREE.SphereGeometry(0.46, 8, 8);
  const throat = new THREE.Mesh(throatGeom, coreMat);
  throat.position.set(0, -0.02, 0.32);
  head.add(throat);

  // Fierce glowing angled anime eyes
  const eyeGeom = new THREE.BoxGeometry(0.18, 0.14, 0.42);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(eyeGeom, coreMat);
    eye.position.set(side * 0.48, 0.36, 0.35);
    eye.rotation.set(0.12, side * 0.22, -side * 0.35);
    head.add(eye);
  }

  // Sweeping backward flame horns (twin dramatic curved spikes)
  const hornGeom = new THREE.ConeGeometry(0.2, 2.25, 5);
  hornGeom.rotateX(-Math.PI * 0.62);
  for (const side of [-1, 1]) {
    const horn = new THREE.Mesh(hornGeom, coreMat);
    horn.position.set(side * 0.48, 0.76, -0.92);
    horn.rotation.z = -side * 0.34;
    head.add(horn);

    const subHorn = new THREE.Mesh(hornGeom, crimsonMat);
    subHorn.scale.set(0.75, 0.72, 0.75);
    subHorn.position.set(side * 0.65, 0.22, -0.82);
    subHorn.rotation.z = -side * 0.65;
    head.add(subHorn);
  }

  // Fiery cheek-mane crest fins
  const finGeom = createFlameTongueGeometry(0.55, 1.8, 0.35);
  for (let i = 0; i < 6; i++) {
    const fin = new THREE.Mesh(finGeom, i % 2 === 0 ? orangeMat : crimsonMat);
    const ang = (i / 6) * Math.PI * 2;
    fin.position.set(Math.cos(ang) * 0.45, Math.sin(ang) * 0.45, -0.4);
    fin.rotation.set(-Math.PI * 0.58, 0, ang - Math.PI * 0.5);
    head.add(fin);
  }

  return head;
}

/**
 * Dynamically builds/updates a tapered sinuous tube mesh along a CatmullRomCurve3
 * from fraction `tStart` to `tEnd` (0..1) so the Fire Dragon coils smoothly through space!
 */
function buildTaperedDragonGeometry(curve, tStart, tEnd, tubularSegs = 44, radialSegs = 8, maxRadius = 1.05) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs; // 0 = tail, 1 = head
    const curveT = THREE.MathUtils.clamp(tStart + (tEnd - tStart) * u, 0.001, 0.999);
    curve.getPointAt(curveT, pt);
    curve.getTangentAt(curveT, tan).normalize();

    if (Math.abs(tan.dot(up)) > 0.95) {
      normal.set(1, 0, 0).cross(tan).normalize();
    } else {
      normal.copy(up).cross(tan).normalize();
    }
    binormal.copy(tan).cross(normal).normalize();

    // Muscular neck/chest near head (u ~ 0.85), tapering sharply to flame whip tail (u = 0)
    const profile = Math.sin(Math.pow(u, 0.72) * Math.PI * 0.92);
    const radius = maxRadius * (0.08 + profile * 0.92);

    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      const theta = v * Math.PI * 2;
      const cs = Math.cos(theta);
      const sn = Math.sin(theta);

      // Slight dorsal ridge crest so cross-section looks sharp & draconic
      const ridge = sn > 0.65 ? 1.28 : 1.0;
      const rx = radius * cs;
      const ry = radius * sn * ridge;

      positions.push(
        pt.x + normal.x * rx + binormal.x * ry,
        pt.y + normal.y * rx + binormal.y * ry,
        pt.z + normal.z * rx + binormal.z * ry
      );
      uvs.push(u, v);
    }

    if (i < tubularSegs) {
      const rowA = i * (radialSegs + 1);
      const rowB = (i + 1) * (radialSegs + 1);
      for (let j = 0; j < radialSegs; j++) {
        indices.push(rowA + j, rowB + j, rowA + j + 1);
        indices.push(rowB + j, rowB + j + 1, rowA + j + 1);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

// ─── Helper Utilities ────────────────────────────────────────────────────────

function toVec3(pos, fallbackY = 0) {
  if (!pos) return new THREE.Vector3(0, fallbackY, 0);
  if (pos.isVector3) return pos.clone();
  return new THREE.Vector3(pos.x || 0, pos.y ?? fallbackY, pos.z || 0);
}

function disposeObjectTree(root, sharedGeoms = null) {
  root.traverse((obj) => {
    if (obj.geometry && (!sharedGeoms || !sharedGeoms.has(obj.geometry))) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) m.dispose();
      } else {
        obj.material.dispose();
      }
    }
  });
}

// ─── Main VFXSystem Class ────────────────────────────────────────────────────

export class VFXSystem {
  constructor(scene) {
    this.scene = scene;
    this.effects = [];
    this.time = 0;

    // Pre-built shared geometries (never disposed per-effect)
    this.sharedGeoms = new Set();
    this._unitPlane = this._trackShared(new THREE.PlaneGeometry(1, 1));
    this._craterPlane = this._trackShared(new THREE.PlaneGeometry(1, 1));
    this._craterPlane.rotateX(-Math.PI / 2);

    this._flameTongue = this._trackShared(createFlameTongueGeometry(0.7, 2.2, 0.55));
    this._dustPuffGeom = this._trackShared(new THREE.SphereGeometry(0.55, 12, 10));
    this._debrisGeom = this._trackShared(new THREE.BoxGeometry(0.58, 0.14, 0.42));
    this._spikeGeom = this._trackShared(new THREE.ConeGeometry(0.38, 2.3, 5));
    this._spikeGeom.translate(0, 1.15, 0);
    this._needleGeom = this._trackShared(new THREE.ConeGeometry(0.08, 1.65, 4));
    this._needleGeom.rotateX(Math.PI / 2);

    // Pre-built stylized fire arc ribbon geometries
    this._arcSlashGeom = this._trackShared(createArcRibbonGeometry(0.55, 1.0, -Math.PI * 0.72, Math.PI * 1.48, 30, 0.16));
    this._arcRingGeom = this._trackShared(createArcRibbonGeometry(0.58, 1.0, 0, Math.PI * 1.92, 40, 0.08));
    this._arcTightGeom = this._trackShared(createArcRibbonGeometry(0.42, 1.0, -Math.PI * 0.55, Math.PI * 1.25, 24, 0.22));
    this._shockRingGeom = this._trackShared(new THREE.RingGeometry(0.68, 1.0, 32));
    this._shockRingGeom.rotateX(-Math.PI / 2);
  }

  _trackShared(geom) {
    this.sharedGeoms.add(geom);
    return geom;
  }

  _addEffect(obj, duration, onUpdate) {
    this.scene.add(obj);
    this.effects.push({
      obj,
      age: 0,
      duration: Math.max(0.05, duration),
      onUpdate,
    });
  }

  /**
   * Thick stylized anime fire slash ribbons/rings (Rows 2 & 3 of storyboard).
   * @param {THREE.Vector3|{x,y,z}} position
   * @param {THREE.Quaternion|THREE.Euler|number} quaternionOrYaw
   * @param {number} radius
   * @param {string} style 'horizontal'|'slash'|'ring'|'hurricane'|'uppercut'|'launcher'|'aerial'|'diagonal'|'vex'
   */
  spawnFireArc(position, quaternionOrYaw = 0, radius = 2.2, style = 'horizontal') {
    const group = new THREE.Group();
    group.position.copy(toVec3(position, 1.0));

    if (quaternionOrYaw && quaternionOrYaw.isQuaternion) {
      group.quaternion.copy(quaternionOrYaw);
    } else if (quaternionOrYaw && quaternionOrYaw.isEuler) {
      group.rotation.copy(quaternionOrYaw);
    } else if (typeof quaternionOrYaw === 'number') {
      group.rotation.y = quaternionOrYaw;
    }

    const isVex = style === 'vex' || style === 'green';
    const isRing = style === 'ring' || style === 'hurricane' || style === 'full' || style === 'spin';
    const isVertical = style === 'uppercut' || style === 'launcher' || style === 'vertical';
    const isAerial = style === 'aerial' || style === 'flip' || style === 'kick';
    const isDiagonal = style === 'diagonal' || style === 'cross';

    const coreColor = isVex ? new THREE.Color(0xc8ff82) : new THREE.Color(0xfff08a);
    const midColor = isVex ? new THREE.Color(0x2ee820) : new THREE.Color(0xff8408);
    const edgeColor = isVex ? new THREE.Color(0x0b7a16) : new THREE.Color(0xd62800);

    const makeRibbonMat = (intensity = 1.24, jagged = 0.72) =>
      new THREE.ShaderMaterial({
        vertexShader: FIRE_ARC_VERT,
        fragmentShader: FIRE_ARC_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uTime: { value: this.time },
          uCoreColor: { value: coreColor },
          uMidColor: { value: midColor },
          uEdgeColor: { value: edgeColor },
          uIntensity: { value: intensity },
          uJaggedness: { value: jagged },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
      });

    const primaryGeom = isRing ? this._arcRingGeom : isVertical ? this._arcTightGeom : this._arcSlashGeom;
    const mat1 = makeRibbonMat(1.26, 0.78);
    const mesh1 = new THREE.Mesh(primaryGeom, mat1);
    mesh1.scale.setScalar(radius);
    mesh1.renderOrder = 6;
    group.add(mesh1);

    // Secondary crisp offset flame trail ribbon for bold anime thickness
    const mat2 = makeRibbonMat(1.12, 0.95);
    const mesh2 = new THREE.Mesh(primaryGeom, mat2);
    mesh2.scale.set(radius * 1.12, radius * 1.08, radius * 1.12);
    mesh2.rotation.y = -0.18;
    mesh2.position.y = 0.08;
    mesh2.renderOrder = 5;
    group.add(mesh2);

    // Orientation by attack style
    if (isVertical) {
      group.rotateZ(Math.PI * 0.48);
      group.rotateX(0.18);
    } else if (isAerial) {
      group.rotateZ(Math.PI * 0.36);
      group.rotateX(-0.28);
    } else if (isDiagonal) {
      group.rotateZ(0.42);
      group.rotateX(0.14);
    } else if (isRing) {
      group.rotateX(0.12);
      group.rotateZ(-0.12);
    } else {
      // Slightly tilted horizontal slash
      group.rotateZ((Math.random() - 0.5) * 0.24);
      group.rotateX((Math.random() - 0.5) * 0.12);
    }

    const duration = isRing ? 0.42 : 0.32;
    const spinSpeed = isRing ? 6.5 : 3.2;

    this._addEffect(group, duration, (dt, p) => {
      mat1.uniforms.uProgress.value = p;
      mat1.uniforms.uTime.value = this.time;
      mat2.uniforms.uProgress.value = Math.max(0, p - 0.06);
      mat2.uniforms.uTime.value = this.time;
      mesh1.rotation.y += spinSpeed * dt;
      mesh2.rotation.y += spinSpeed * 0.85 * dt;
      const expand = 0.88 + p * 0.28;
      mesh1.scale.setScalar(radius * expand);
      mesh2.scale.setScalar(radius * 1.12 * expand);
    });
  }

  /**
   * Sharp multi-point yellow/white anime impact starburst flash (Rows 2 & 3).
   */
  spawnStarburst(position, scale = 1.0, colorHex = 0xffdd55) {
    const group = new THREE.Group();
    group.position.copy(toVec3(position, 1.1));

    const col = new THREE.Color(colorHex);
    const makeMat = (spikes) =>
      new THREE.ShaderMaterial({
        vertexShader: FIRE_ARC_VERT,
        fragmentShader: STARBURST_FRAG,
        uniforms: {
          uProgress: { value: 0 },
          uColor: { value: col },
          uSpikes: { value: spikes },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });

    // Three crossed planes so the starburst reads razor-sharp from EVERY camera angle
    const mats = [];
    const angles = [
      [0, 0, Math.random() * Math.PI],
      [0, Math.PI * 0.5, Math.random() * Math.PI],
      [Math.PI * 0.5, 0, Math.random() * Math.PI],
    ];
    for (let i = 0; i < 3; i++) {
      const m = makeMat(i === 0 ? 12.0 : 8.0);
      mats.push(m);
      const card = new THREE.Mesh(this._unitPlane, m);
      card.rotation.set(angles[i][0], angles[i][1], angles[i][2]);
      card.renderOrder = 10;
      group.add(card);
    }

    // 6 crisp fast-flying anime impact needles
    const needles = [];
    const needleMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.35, 1.15, 0.45),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    for (let i = 0; i < 6; i++) {
      const needle = new THREE.Mesh(this._needleGeom, needleMat);
      const dir = new THREE.Vector3(
        (Math.random() - 0.5) * 2,
        (Math.random() - 0.35) * 1.6,
        (Math.random() - 0.5) * 2
      ).normalize();
      needle.lookAt(dir);
      needle.scale.set(0.75 * scale, 0.75 * scale, (0.55 + Math.random() * 0.65) * scale);
      group.add(needle);
      needles.push({ mesh: needle, dir, speed: (7.5 + Math.random() * 6.5) * scale });
    }

    const baseScale = 1.95 * scale;
    this._addEffect(group, 0.24, (dt, p) => {
      // Snappy anime pop-in (0..0.18) then crisp shrink
      const pop = p < 0.18 ? THREE.MathUtils.lerp(0.35, 1.25, p / 0.18) : THREE.MathUtils.lerp(1.25, 0.45, (p - 0.18) / 0.82);
      for (let i = 0; i < mats.length; i++) {
        mats[i].uniforms.uProgress.value = p;
        group.children[i].scale.setScalar(baseScale * pop);
        group.children[i].rotation.z += dt * 4.5;
      }
      needleMat.opacity = Math.max(0, 0.95 - p * 1.2);
      for (const n of needles) {
        n.mesh.position.addScaledVector(n.dir, n.speed * dt * (1 - p * 0.5));
      }
    });
  }

  /**
   * Blazing Gauntlet heavy golden-orange shockwave + radiating fire streaks (Frame 26).
   */
  spawnGauntletBurst(position) {
    const pos = toVec3(position, 1.15);
    this.spawnStarburst(pos, 1.5, 0xffaa22);
    this.spawnFireArc(pos, Math.random() * Math.PI * 2, 2.55, 'ring');

    const group = new THREE.Group();
    group.position.copy(pos);

    // Expanding golden-orange hard-edged shockwave halo
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.32, 0.92, 0.22),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const ring1 = new THREE.Mesh(this._shockRingGeom, ringMat);
    const ring2 = new THREE.Mesh(this._shockRingGeom, ringMat);
    ring2.rotation.x = Math.PI * 0.42;
    ring2.rotation.z = 0.5;
    group.add(ring1, ring2);

    // 14 radiating blazing gauntlet flame streaks
    const streakMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.25, 0.52, 0.05),
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const streaks = [];
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(this._needleGeom, streakMat);
      const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.25;
      const elev = (Math.random() - 0.35) * 1.1;
      const dir = new THREE.Vector3(Math.cos(ang) * Math.cos(elev), Math.sin(elev), Math.sin(ang) * Math.cos(elev)).normalize();
      m.lookAt(dir);
      m.scale.set(1.25, 1.25, 1.2 + Math.random() * 0.9);
      group.add(m);
      streaks.push({ mesh: m, dir, speed: 9.0 + Math.random() * 6.5 });
    }

    this._addEffect(group, 0.42, (dt, p) => {
      const sc = 0.45 + Math.pow(p, 0.55) * 4.2;
      ring1.scale.setScalar(sc);
      ring2.scale.setScalar(sc * 0.92);
      ringMat.opacity = Math.max(0, 1 - p * 1.15);
      streakMat.opacity = Math.max(0, 1 - p * 1.25);
      for (const s of streaks) {
        s.mesh.position.addScaledVector(s.dir, s.speed * dt * (1 - p * 0.55));
      }
    });
  }

  /**
   * Dive Slam Crater (Row 4 Frames 19–20):
   * - Explosive upward orange-yellow cel fire plumes
   * - Shattering brown copper roof-panel debris chunks flying with gravity & spin
   * - Stylized opaque cel dust clouds
   * - Persistent glowing molten-orange jagged cracks decal on the rooftop ground!
   */
  spawnDiveSlamCrater(position) {
    const groundPos = toVec3(position, 0);

    // 1. Central starburst & blazing impact shockwave
    this.spawnStarburst(new THREE.Vector3(groundPos.x, groundPos.y + 0.85, groundPos.z), 2.1, 0xffaa22);

    // 2. Explosive upward cel fire plumes (Frame 19!)
    const plumeGroup = new THREE.Group();
    plumeGroup.position.copy(groundPos);

    const plumes = [];
    const plumeCount = 12;
    for (let i = 0; i < plumeCount; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: FIRE_ARC_VERT,
        fragmentShader: AURA_SHEET_FRAG,
        uniforms: {
          uTime: { value: this.time },
          uProgress: { value: 0 },
          uCoreColor: { value: new THREE.Color(0xffe655) },
          uMidColor: { value: new THREE.Color(0xff7b00) },
          uDarkColor: { value: new THREE.Color(0xd62800) },
          uSeed: { value: i * 13.7 + Math.random() * 5 },
          uIntensity: { value: 1.24 },
          uOpacity: { value: 0.94 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
      });
      const mesh = new THREE.Mesh(this._flameTongue, mat);
      const ang = (i / plumeCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const dist = 0.45 + Math.random() * 0.7;
      mesh.position.set(Math.cos(ang) * dist, 0.05, Math.sin(ang) * dist);
      mesh.rotation.y = -ang + Math.PI * 0.5;
      mesh.rotation.x = -(0.35 + Math.random() * 0.45); // Flair dramatically outward!
      const hScale = 1.35 + Math.random() * 1.15;
      const wScale = 1.1 + Math.random() * 0.8;
      mesh.scale.set(wScale, 0.1, wScale);
      plumeGroup.add(mesh);
      plumes.push({ mesh, mat, hScale, wScale, outSpeed: 2.2 + Math.random() * 2.4, ang });
    }

    this._addEffect(plumeGroup, 0.65, (dt, p) => {
      const burst = Math.sin(Math.min(1, p * 1.35) * Math.PI * 0.65);
      for (const pl of plumes) {
        pl.mat.uniforms.uTime.value = this.time;
        pl.mat.uniforms.uProgress.value = p;
        pl.mesh.scale.set(pl.wScale * (0.8 + p * 0.6), pl.hScale * Math.max(0.12, burst), pl.wScale);
        pl.mesh.position.x += Math.cos(pl.ang) * pl.outSpeed * dt * (1 - p);
        pl.mesh.position.z += Math.sin(pl.ang) * pl.outSpeed * dt * (1 - p);
      }
    });

    // 3. Shattering brown copper roof-panel debris chunks flying with gravity & spin (Frame 20!)
    const debrisGroup = new THREE.Group();
    debrisGroup.position.copy(groundPos);
    const debrisList = [];
    const roofColors = [0x6e4730, 0x543524, 0x87583b, 0x3f2a1e];

    for (let i = 0; i < 18; i++) {
      const colHex = roofColors[i % roofColors.length];
      const mat = new THREE.MeshToonMaterial({ color: colHex });
      const chunk = new THREE.Mesh(this._debrisGeom, mat);
      const sx = 0.55 + Math.random() * 1.35;
      const sy = 0.5 + Math.random() * 1.0;
      const sz = 0.65 + Math.random() * 1.35;
      chunk.scale.set(sx, sy, sz);

      const ang = (i / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const r0 = 0.35 + Math.random() * 1.1;
      chunk.position.set(Math.cos(ang) * r0, 0.25 + Math.random() * 0.4, Math.sin(ang) * r0);

      const hSpd = 3.2 + Math.random() * 5.8;
      const vel = new THREE.Vector3(Math.cos(ang) * hSpd, 5.2 + Math.random() * 6.8, Math.sin(ang) * hSpd);
      const rotVel = new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      debrisGroup.add(chunk);
      debrisList.push({ mesh: chunk, vel, rotVel, baseScale: new THREE.Vector3(sx, sy, sz), bounced: false });
    }

    this._addEffect(debrisGroup, 1.55, (dt, p) => {
      const shrink = p > 0.72 ? 1 - (p - 0.72) / 0.28 : 1;
      for (const d of debrisList) {
        d.vel.y -= 19.5 * dt;
        d.mesh.position.addScaledVector(d.vel, dt);
        d.mesh.rotation.x += d.rotVel.x * dt;
        d.mesh.rotation.y += d.rotVel.y * dt;
        d.mesh.rotation.z += d.rotVel.z * dt;

        if (d.mesh.position.y < 0.08) {
          d.mesh.position.y = 0.08;
          if (!d.bounced) {
            d.vel.y = Math.abs(d.vel.y) * 0.36;
            d.vel.x *= 0.62;
            d.vel.z *= 0.62;
            d.rotVel.multiplyScalar(0.5);
            d.bounced = true;
          } else {
            d.vel.multiplyScalar(0.82);
            d.rotVel.multiplyScalar(0.8);
          }
        }
        d.mesh.scale.copy(d.baseScale).multiplyScalar(Math.max(0.01, shrink));
      }
    });

    // 4. Stylized smooth flattened warm-beige cel dust puffs billowing along the rooftop
    this._spawnCelDustRing(groundPos, 10, 3.8, 0xdcd0be);

    // 5. Persistent glowing molten-orange jagged cracks decal on the rooftop ground (Frames 19 & 20!)
    const crackDuration = 7.5;
    const crackMat = new THREE.ShaderMaterial({
      vertexShader: FIRE_ARC_VERT,
      fragmentShader: CRACK_DECAL_FRAG,
      uniforms: {
        uAge: { value: 0 },
        uDuration: { value: crackDuration },
        uSeed: { value: Math.random() * 50.0 },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const crackMesh = new THREE.Mesh(this._craterPlane, crackMat);
    crackMesh.position.set(groundPos.x, groundPos.y + 0.04, groundPos.z);
    crackMesh.rotation.y = Math.random() * Math.PI * 2;
    crackMesh.scale.setScalar(0.5);
    crackMesh.renderOrder = 3;

    const finalCrackSize = 7.2;
    this._addEffect(crackMesh, crackDuration, (dt, p, age) => {
      crackMat.uniforms.uAge.value = age;
      const expand = Math.min(1, age / 0.14);
      crackMesh.scale.setScalar(THREE.MathUtils.lerp(1.4, finalCrackSize, 1 - Math.pow(1 - expand, 3)));
    });
  }

  /**
   * Stylized smooth flattened cel-shaded ground dust puffs (warm dusty beige, hugging ground).
   */
  _spawnCelDustRing(center, count = 10, maxRadius = 3.5, colorHex = 0xdcd0be) {
    const group = new THREE.Group();
    group.position.copy(center);

    const puffs = [];
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshToonMaterial({
        color: colorHex,
        emissive: 0x3b3226,
        emissiveIntensity: 0.12,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._dustPuffGeom, mat);
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const r0 = 0.55 + Math.random() * 0.45;
      mesh.position.set(Math.cos(ang) * r0, 0.22 + Math.random() * 0.14, Math.sin(ang) * r0);
      mesh.rotation.y = Math.random() * Math.PI * 2;
      const baseSc = 0.8 + Math.random() * 0.55;
      group.add(mesh);
      puffs.push({
        mesh,
        mat,
        ang,
        speed: (maxRadius * 1.15) * (0.75 + Math.random() * 0.5),
        rise: 0.32 + Math.random() * 0.35,
        baseSc,
      });
    }

    this._addEffect(group, 0.75, (dt, p) => {
      const scEnv = p < 0.22 ? THREE.MathUtils.lerp(0.35, 1.35, p / 0.22) : THREE.MathUtils.lerp(1.35, 0.35, (p - 0.22) / 0.78);
      const opEnv = p > 0.45 ? Math.max(0, 1 - (p - 0.45) / 0.55) : 1;
      for (const pf of puffs) {
        const damp = 1 - p * 0.72;
        pf.mesh.position.x += Math.cos(pf.ang) * pf.speed * dt * damp;
        pf.mesh.position.z += Math.sin(pf.ang) * pf.speed * dt * damp;
        pf.mesh.position.y += pf.rise * dt * (1 - p);
        pf.mesh.rotation.y += dt * 1.1;
        const s = Math.max(0.02, pf.baseSc * scEnv);
        pf.mesh.scale.set(s * 1.25, s * 0.55, s * 1.25);
        pf.mat.opacity = 0.78 * opEnv;
      }
    });
  }

  /**
   * Translucent golden/cyan silhouette flash along dodge path (Frame 15).
   */
  spawnDodgeAfterimage(fighter) {
    const pos = fighter?.group?.position
      ? fighter.group.position.clone()
      : fighter?.position
        ? toVec3(fighter.position, 0)
        : new THREE.Vector3();

    const yaw =
      typeof fighter?.yaw === 'number'
        ? fighter.yaw
        : fighter?.group?.rotation?.y ?? fighter?.rotation?.y ?? 0;

    const group = new THREE.Group();
    group.position.copy(pos);
    group.rotation.y = yaw;

    // Stylized glowing cyan-gold anime afterimage silhouette (torso + legs + speed streaks)
    const ghostMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 1.65, 2.2),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const goldMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.2, 1.55, 0.35),
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.65, 4, 8), ghostMat);
    torso.position.y = 1.08;
    torso.rotation.x = 0.28;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), ghostMat);
    head.position.set(0, 1.62, 0.12);
    const armR = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.5, 4, 6), goldMat);
    armR.position.set(0.32, 1.05, 0.14);
    armR.rotation.x = 0.55;
    group.add(torso, head, armR);

    // 4 crisp horizontal dash speed-streaks
    const streakMeshes = [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(this._needleGeom, i % 2 === 0 ? ghostMat : goldMat);
      s.position.set((Math.random() - 0.5) * 0.65, 0.45 + i * 0.34, -0.35);
      s.scale.set(0.55, 0.55, 1.15);
      group.add(s);
      streakMeshes.push(s);
    }

    this._addEffect(group, 0.32, (dt, p) => {
      const a = 1 - p;
      ghostMat.opacity = 0.72 * a * a;
      goldMat.opacity = 0.65 * a * a;
      group.scale.set(1 + p * 0.18, 1 - p * 0.08, 1 + p * 0.35);
      for (const s of streakMeshes) {
        s.position.z -= dt * 3.8;
      }
    });
  }

  /**
   * Sharp golden-white freeze ring + sunburst spikes on timed Parry (Frame 26).
   */
  spawnParryFlash(position) {
    const pos = toVec3(position, 1.25);
    this.spawnStarburst(pos, 1.85, 0xfff5a8);

    const group = new THREE.Group();
    group.position.copy(pos);

    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.5, 2.35, 1.35),
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 2.1, 2.5),
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const ringOuter = new THREE.Mesh(this._shockRingGeom, ringMat);
    ringOuter.rotation.x = Math.PI * 0.5;
    const ringInner = new THREE.Mesh(this._shockRingGeom, innerRingMat);
    ringInner.rotation.x = Math.PI * 0.5;
    ringInner.rotation.z = 0.4;
    group.add(ringOuter, ringInner);

    // Radiating sunburst spikes
    const spikes = [];
    for (let i = 0; i < 12; i++) {
      const sp = new THREE.Mesh(this._needleGeom, ringMat);
      const ang = (i / 12) * Math.PI * 2;
      const dir = new THREE.Vector3(Math.cos(ang), Math.sin(ang), (Math.random() - 0.5) * 0.4).normalize();
      sp.lookAt(dir);
      sp.scale.set(0.9, 0.9, 1.35);
      group.add(sp);
      spikes.push({ mesh: sp, dir });
    }

    this._addEffect(group, 0.36, (dt, p) => {
      const sc1 = 0.4 + Math.pow(p, 0.42) * 3.8;
      const sc2 = 0.3 + Math.pow(p, 0.55) * 2.6;
      ringOuter.scale.setScalar(sc1);
      ringInner.scale.setScalar(sc2);
      ringMat.opacity = Math.max(0, 1 - p * 1.15);
      innerRingMat.opacity = Math.max(0, 1 - p * 1.25);
      for (const s of spikes) {
        s.mesh.position.addScaledVector(s.dir, dt * 8.5 * (1 - p * 0.6));
      }
    });
  }

  /**
   * Stylized cel dust ring + radial shockwave when VEX slams down from sky (Frame 21).
   */
  spawnVexLandingDust(position) {
    const groundPos = toVec3(position, 0);

    // Smooth ground-hugging dusty-beige cel dust ring
    this._spawnCelDustRing(groundPos, 14, 5.2, 0xdcd0be);

    // Expanding radial shockwave + subtle toxic green burst ring
    const group = new THREE.Group();
    group.position.set(groundPos.x, groundPos.y + 0.08, groundPos.z);

    const shockMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xe6dccb),
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const greenMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x34e826),
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const ring1 = new THREE.Mesh(this._shockRingGeom, shockMat);
    const ring2 = new THREE.Mesh(this._shockRingGeom, greenMat);
    ring2.position.y = 0.05;
    group.add(ring1, ring2);

    this._addEffect(group, 0.62, (dt, p) => {
      ring1.scale.setScalar(0.8 + Math.pow(p, 0.55) * 7.2);
      ring2.scale.setScalar(0.5 + Math.pow(p, 0.65) * 5.2);
      shockMat.opacity = Math.max(0, 0.78 * (1 - p));
      greenMat.opacity = Math.max(0, 0.72 * (1 - p * 1.15));
    });
  }

  /**
   * Swirling jagged neon-green flame aura sheets around VEX (Frames 23–25).
   * Uses crisp NormalBlending cel cutout so VEX's 4K armor & face stay razor-sharp!
   */
  spawnVexAura(position, intensity = 1.0) {
    const basePos = toVec3(position, 0);
    const group = new THREE.Group();
    group.position.copy(basePos);

    const sheetCount = Math.max(8, Math.round(9 * Math.min(1.3, intensity)));
    const radius = 1.85 + intensity * 0.22;
    const sheets = [];

    for (let i = 0; i < sheetCount; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: FIRE_ARC_VERT,
        fragmentShader: AURA_SHEET_FRAG,
        uniforms: {
          uTime: { value: this.time },
          uProgress: { value: 0 },
          uCoreColor: { value: new THREE.Color(0x9eff66) },
          uMidColor: { value: new THREE.Color(0x2ee820) },
          uDarkColor: { value: new THREE.Color(0x0d7a16) },
          uSeed: { value: i * 19.3 + Math.random() * 7 },
          uIntensity: { value: 1.15 },
          uOpacity: { value: 0.45 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
      });

      const sheet = new THREE.Mesh(this._flameTongue, mat);
      const ang = (i / sheetCount) * Math.PI * 2;
      sheet.position.set(Math.cos(ang) * radius, 0.08 + (i % 2) * 0.2, Math.sin(ang) * radius);
      sheet.rotation.y = -ang + Math.PI * 0.5;
      sheet.rotation.x = -0.34;
      const sc = (1.05 + Math.random() * 0.32) * Math.min(1.28, Math.max(0.9, intensity));
      sheet.scale.set(sc * 1.25, sc * 1.15, sc);
      group.add(sheet);
      sheets.push({ mesh: sheet, mat, baseAng: ang });
    }

    // Ground neon-green energy swirl ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x34e826),
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const ring = new THREE.Mesh(this._shockRingGeom, ringMat);
    ring.position.y = 0.08;
    group.add(ring);

    const duration = 1.25 + Math.min(0.45, intensity * 0.22);
    this._addEffect(group, duration, (dt, p) => {
      group.rotation.y += dt * 2.1;
      for (const s of sheets) {
        s.mat.uniforms.uTime.value = this.time;
        s.mat.uniforms.uProgress.value = p;
      }
      ring.scale.setScalar(1.2 + Math.pow(p, 0.55) * (3.6 * Math.min(1.4, intensity)));
      ringMat.opacity = Math.max(0, 0.82 * (1 - p));
    });
  }

  /**
   * Erupting jagged neon-green energy spikes along the ground (Frame 25).
   * @param {THREE.Vector3|{x,y,z}} position
   * @param {THREE.Vector3|number} direction Vector3 direction or yaw radians (optional -> radial)
   */
  spawnVexGreenSpikes(position, direction = null) {
    const origin = toVec3(position, 0);
    const dir = new THREE.Vector3(0, 0, 1);
    let isRadial = false;

    if (direction && direction.isVector3 && direction.lengthSq() > 0.0001) {
      dir.copy(direction).setY(0).normalize();
    } else if (typeof direction === 'number') {
      dir.set(Math.sin(direction), 0, Math.cos(direction)).normalize();
    } else {
      isRadial = true;
    }

    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    const group = new THREE.Group();
    group.position.copy(origin);

    const spikes = [];
    const count = isRadial ? 10 : 8;

    for (let i = 0; i < count; i++) {
      const matOuter = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x28d61e),
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
      });
      const matCore = new THREE.MeshBasicMaterial({
        color: new THREE.Color(0xa6ff70),
        transparent: true,
        opacity: 0.95,
      });

      const spikeHolder = new THREE.Group();
      const outer = new THREE.Mesh(this._spikeGeom, matOuter);
      const core = new THREE.Mesh(this._spikeGeom, matCore);
      core.scale.set(0.55, 0.88, 0.55);
      spikeHolder.add(outer, core);

      let delay = 0;
      if (isRadial) {
        const ang = (i / count) * Math.PI * 2;
        const dist = 2.0 + (i % 2) * 1.4;
        spikeHolder.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
        spikeHolder.rotation.set(Math.sin(ang) * 0.25, ang, -Math.cos(ang) * 0.25);
        delay = (i % 2) * 0.08;
      } else {
        const dist = 1.6 + i * 1.25;
        const spread = ((i % 2 === 0 ? 1 : -1) * (0.25 + (i % 3) * 0.28));
        spikeHolder.position.set(
          dir.x * dist + side.x * spread,
          0,
          dir.z * dist + side.z * spread
        );
        spikeHolder.rotation.set(
          (Math.random() - 0.5) * 0.35,
          Math.random() * Math.PI,
          (Math.random() - 0.5) * 0.35
        );
        delay = i * 0.045;
      }

      const targetScale = 0.85 + Math.random() * 0.75 + (isRadial ? 0.2 : i * 0.08);
      spikeHolder.scale.set(targetScale, 0.01, targetScale);
      group.add(spikeHolder);
      spikes.push({ holder: spikeHolder, matOuter, matCore, delay, targetScale });
    }

    // Add swirling neon-green flame sheet burst at origin
    this.spawnVexAura(origin, 1.05);

    this._addEffect(group, 1.15, (dt, p, age) => {
      for (const sp of spikes) {
        const localT = Math.max(0, (age - sp.delay) / 0.75);
        if (localT <= 0) {
          sp.holder.visible = false;
          continue;
        }
        sp.holder.visible = true;
        const rise = localT < 0.16 ? THREE.MathUtils.lerp(0.05, 1.15, localT / 0.16)
          : localT < 0.72 ? THREE.MathUtils.lerp(1.15, 0.95, (localT - 0.16) / 0.56)
            : THREE.MathUtils.lerp(0.95, 0.01, Math.min(1, (localT - 0.72) / 0.28));
        sp.holder.scale.set(sp.targetScale, sp.targetScale * Math.max(0.01, rise), sp.targetScale);
        const op = localT > 0.7 ? Math.max(0, 1 - (localT - 0.7) / 0.3) : 0.94;
        sp.matOuter.opacity = op;
        sp.matCore.opacity = op;
      }
    });
  }

  /**
   * THE SHOWSTOPPER (Row 5 Frames 29–30):
   * Huge, dramatic swirling golden-orange Anime Fire Dragon with crisp cel-shaded
   * sinuous body (NormalBlending vermilion -> vivid orange -> golden core),
   * swept-back stylized dorsal flame fins, and fierce sculpted dragon head that
   * coils wide around the arena against the blue sky and slams into targetPos!
   */
  spawnSunriseDragon(origin, targetPos, duration = 2.4) {
    const start = toVec3(origin, 1.2);
    const target = toVec3(targetPos, 1.2);
    const center = start.clone().lerp(target, 0.55);
    const baseY = Math.min(start.y, target.y);

    // Vector from start to target, plus horizontal right vector for dramatic wide coiling arc
    const forward = target.clone().sub(start).setY(0);
    if (forward.lengthSq() < 0.01) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3(-forward.z, 0, forward.x);

    // Sweeping dramatic high coil curve matching Row 5 Frame 29:
    // Launches from ASHA -> rockets up & wide right -> coils high over the rooftop left -> dives straight into VEX!
    const R = Math.max(7.5, start.distanceTo(target) * 0.95);
    const pts = [
      start.clone().add(new THREE.Vector3(0, 1.0, 0)),
      center.clone().addScaledVector(right, R * 0.85).addScaledVector(forward, -R * 0.2).add(new THREE.Vector3(0, 4.2, 0)),
      center.clone().addScaledVector(right, R * 0.95).addScaledVector(forward, R * 0.55).add(new THREE.Vector3(0, 7.6, 0)),
      center.clone().addScaledVector(right, -R * 0.15).addScaledVector(forward, R * 0.95).add(new THREE.Vector3(0, 9.2, 0)),
      center.clone().addScaledVector(right, -R * 0.92).addScaledVector(forward, R * 0.35).add(new THREE.Vector3(0, 7.4, 0)),
      center.clone().addScaledVector(right, -R * 0.45).addScaledVector(forward, -R * 0.3).add(new THREE.Vector3(0, 5.2, 0)),
      target.clone().add(new THREE.Vector3(0, 1.2, 0)),
    ];
    const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.45);

    const group = new THREE.Group();

    const bodyMat = new THREE.ShaderMaterial({
      vertexShader: FIRE_ARC_VERT,
      fragmentShader: DRAGON_BODY_FRAG,
      uniforms: {
        uTime: { value: this.time },
        uProgress: { value: 0 },
      },
      transparent: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });

    // Subtle deep-vermilion outer aura rim silhouette (crisp contrast against blue sky!)
    const rimMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xc82000),
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.NormalBlending,
    });

    const bodyMesh = new THREE.Mesh(new THREE.BufferGeometry(), bodyMat);
    const rimMesh = new THREE.Mesh(new THREE.BufferGeometry(), rimMat);
    bodyMesh.renderOrder = 8;
    rimMesh.renderOrder = 7;
    group.add(rimMesh, bodyMesh);

    // Fierce cel-shaded Dragon Head
    const dragonHead = createFireDragonHead(bodyMat);
    dragonHead.scale.setScalar(1.42);
    group.add(dragonHead);

    // 14 swept-back stylized dorsal flame fins flowing along the coiled dragon spine
    const finMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.96, 0.34, 0.02),
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const fins = [];
    for (let i = 0; i < 14; i++) {
      const fin = new THREE.Mesh(this._flameTongue, finMat);
      fin.scale.set(0.85, 1.45, 0.85);
      group.add(fin);
      fins.push(fin);
    }

    const headPos = new THREE.Vector3();
    const headTan = new THREE.Vector3();
    const lookTarget = new THREE.Vector3();
    const finPos = new THREE.Vector3();
    const finTan = new THREE.Vector3();
    let exploded = false;

    const impactRatio = 0.78;

    this._addEffect(group, duration, (dt, p) => {
      bodyMat.uniforms.uTime.value = this.time;
      bodyMat.uniforms.uProgress.value = p;

      // Head travels 0 -> 1 over [0 .. impactRatio]
      const flightP = Math.min(1, p / impactRatio);
      // Smooth ease-in acceleration into the final slam
      const headT = Math.min(0.998, Math.pow(flightP, 0.86) * 0.995);
      const bodyLen = 0.48;
      const tailT = Math.max(0.002, headT - bodyLen * (1 - Math.max(0, (p - impactRatio) / (1 - impactRatio)) * 0.75));

      // Rebuild tapered dragon geometry cleanly along active curve slice
      if (bodyMesh.geometry) bodyMesh.geometry.dispose();
      if (rimMesh.geometry) rimMesh.geometry.dispose();

      if (headT - tailT > 0.025) {
        bodyMesh.geometry = buildTaperedDragonGeometry(curve, tailT, headT, 42, 8, 1.12);
        rimMesh.geometry = buildTaperedDragonGeometry(curve, tailT, headT, 32, 8, 1.24);
        bodyMesh.visible = true;
        rimMesh.visible = true;
      } else {
        bodyMesh.visible = false;
        rimMesh.visible = false;
      }

      // Position and orient Dragon Head along curve tangent
      curve.getPointAt(headT, headPos);
      curve.getTangentAt(headT, headTan).normalize();
      dragonHead.position.copy(headPos);
      lookTarget.copy(headPos).add(headTan);
      dragonHead.lookAt(lookTarget);
      dragonHead.visible = p < impactRatio + 0.08;

      // Position swept-back stylized dorsal flame fins flowing gracefully along the dragon's spine
      for (let i = 0; i < fins.length; i++) {
        const frac = (i + 1) / (fins.length + 1);
        const ft = THREE.MathUtils.lerp(tailT, headT, frac);
        curve.getPointAt(ft, finPos);
        curve.getTangentAt(ft, finTan).normalize();
        const fin = fins[i];
        fin.position.copy(finPos);
        lookTarget.copy(finPos).add(finTan);
        fin.lookAt(lookTarget);
        fin.rotateX(-1.15);
        const fScale = (0.58 + Math.sin(frac * Math.PI) * 1.18) * (1 - Math.max(0, p - impactRatio) * 3.5);
        fin.scale.set(fScale * 0.75, Math.max(0.01, fScale * 1.45), fScale * 0.75);
        fin.visible = fScale > 0.05;
      }

      // Fade rim & fins after impact
      const postFade = p > impactRatio ? Math.max(0, 1 - (p - impactRatio) / (1 - impactRatio)) : 1;
      rimMat.opacity = 0.82 * postFade;
      finMat.opacity = 0.94 * postFade;

      // CLIMAX DETONATION AT IMPACT (Row 5 Frame 30!)
      if (!exploded && p >= impactRatio) {
        exploded = true;
        this._spawnDragonExplosion(new THREE.Vector3(target.x, baseY, target.z));
      }
    });
  }

  /**
   * Vivid fiery golden-orange anime detonation when the Sunrise Fire Dragon hits VEX (Frame 30).
   */
  _spawnDragonExplosion(groundPos) {
    const center = new THREE.Vector3(groundPos.x, groundPos.y + 1.5, groundPos.z);
    this.spawnStarburst(center, 2.8, 0xffb830);
    this.spawnFireArc(center, 0, 5.4, 'ring');
    this.spawnFireArc(new THREE.Vector3(center.x, center.y + 1.0, center.z), 1.2, 4.4, 'aerial');
    this.spawnDiveSlamCrater(groundPos);

    // Expanding fiery cel fireball core + shockwave rings (NormalBlending so color stays vivid orange-gold!)
    const group = new THREE.Group();
    group.position.copy(center);

    const sphereMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.25, 0.78, 0.14),
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const coreSphere = new THREE.Mesh(new THREE.SphereGeometry(1.0, 16, 12), sphereMat);

    const outerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xf25808),
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const ringA = new THREE.Mesh(this._shockRingGeom, outerMat);
    const ringB = new THREE.Mesh(this._shockRingGeom, outerMat);
    ringB.rotation.x = Math.PI * 0.38;
    ringB.rotation.z = 0.65;

    group.add(coreSphere, ringA, ringB);

    this._addEffect(group, 0.85, (dt, p) => {
      const burst = Math.pow(p, 0.42);
      coreSphere.scale.setScalar(0.8 + burst * 4.4);
      sphereMat.opacity = Math.max(0, 0.88 * (1 - Math.pow(p, 1.2)));

      ringA.scale.setScalar(1.2 + burst * 10.5);
      ringB.scale.setScalar(1.0 + burst * 8.8);
      outerMat.opacity = Math.max(0, 0.82 * (1 - p));
    });
  }

  // Convenience compatibility aliases in case any caller invokes them
  spawnHitSparks(x, y, z, isVex = false, heavy = false) {
    const pos = typeof x === 'object' ? toVec3(x, 1.0) : new THREE.Vector3(x, y, z);
    this.spawnStarburst(pos, heavy ? 1.4 : 0.9, isVex ? 0x52ff2e : 0xffdf66);
  }

  spawnShockwave(x, y, z, isVex = false) {
    const pos = typeof x === 'object' ? toVec3(x, 0.2) : new THREE.Vector3(x, y, z);
    if (isVex) {
      this.spawnVexLandingDust(pos);
    } else {
      this.spawnGauntletBurst(pos);
    }
  }

  /**
   * Advances all active VFX and cleanly disposes finished objects.
   */
  update(dt) {
    if (!dt || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.05);
    this.time += clampedDt;

    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += clampedDt;
      const p = Math.min(1, fx.age / fx.duration);

      if (fx.onUpdate) {
        fx.onUpdate(clampedDt, p, fx.age);
      }

      if (fx.age >= fx.duration) {
        this.scene.remove(fx.obj);
        disposeObjectTree(fx.obj, this.sharedGeoms);
        this.effects.splice(i, 1);
      }
    }
  }

  clear() {
    for (const fx of this.effects) {
      this.scene.remove(fx.obj);
      disposeObjectTree(fx.obj, this.sharedGeoms);
    }
    this.effects.length = 0;
  }
}

export default VFXSystem;
