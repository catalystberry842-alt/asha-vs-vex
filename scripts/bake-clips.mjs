#!/usr/bin/env node
/**
 * Asset build script for UNDERBRIDGE: ASHA vs VEX:
 *  1. Parses the 14 ASHA + 15 VEX Mixamo FBXs from source/chars/<char>/
 *     - Exports public/assets/chars/<char>_clips.json using AnimationClip.toJSON()
 *       after lockHipsXZToFrameZero(), with keyframe times & values rounded to 4 decimals.
 *     - Exports public/assets/chars/<char>_model.glb with the exact untouched SkinnedMesh +
 *       Mixamo skeleton (mixamorigHips etc.) and ONE copy of the textures downscaled to 2048x2048 WebP.
 *  2. Optimizes the 4 Tripo prop GLBs from source/props/ into public/assets/props/:
 *     - prop_barrel.glb, prop_flower_box.glb, prop_market_stall.glb (~35-45k tris, 1024px WebP)
 *     - prop_castle.glb (~20k tris, 1024px WebP)
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SOURCE_CHARS = path.join(ROOT, 'source', 'chars');
const SOURCE_PROPS = path.join(ROOT, 'source', 'props');
const OUT_CHARS = path.join(ROOT, 'public', 'assets', 'chars');
const OUT_PROPS = path.join(ROOT, 'public', 'assets', 'props');

fs.mkdirSync(OUT_CHARS, { recursive: true });
fs.mkdirSync(OUT_PROPS, { recursive: true });

export const ASHA_MOVES = [
  'fighting_idle',
  'running',
  'jump',
  'dodging',
  'cross_punch',
  'punch_combo',
  'hook_punch',
  'mma_kick',
  'hurricane_kick',
  'flying_kick',
  'center_block',
  'hit_reaction',
  'knocked_down',
  'taunt',
];

export const VEX_MOVES = [
  ...ASHA_MOVES,
  'mutant_roaring',
];

// Minimal DOM shims for Node Three.js FBXLoader + GLTFExporter
let capturedBlobs = [];
let blobUrlToIndex = new Map();

globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.URL = {
  createObjectURL(blob) {
    const idx = capturedBlobs.length;
    capturedBlobs.push(blob);
    const url = `blob:node-${idx}`;
    blobUrlToIndex.set(url, idx);
    return url;
  },
  revokeObjectURL() {},
};

// Track FileReader for GLTFExporter binary export
globalThis.FileReader = class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((ab) => {
      this.result = ab;
      if (typeof this.onloadend === 'function') this.onloadend({ target: this });
      if (typeof this.onload === 'function') this.onload({ target: this });
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((ab) => {
      const b64 = Buffer.from(ab).toString('base64');
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
      if (typeof this.onloadend === 'function') this.onloadend({ target: this });
      if (typeof this.onload === 'function') this.onload({ target: this });
    });
  }
};

// Mock HTMLImageElement / Canvas so FBXLoader captures the blob URL cleanly and GLTFExporter can embed PNG bytes
class MockImage {
  constructor() {
    this._src = '';
    this._listeners = {};
    this.width = 2048;
    this.height = 2048;
    this.style = {};
  }
  addEventListener(ev, fn) {
    (this._listeners[ev] ||= []).push(fn);
  }
  removeEventListener(ev, fn) {
    if (!this._listeners[ev]) return;
    this._listeners[ev] = this._listeners[ev].filter((f) => f !== fn);
  }
  set src(val) {
    this._src = val;
    this._blobIdx = blobUrlToIndex.get(val);
    // Fire load synchronously on microtask not needed during parse, just store _blobIdx
  }
  get src() {
    return this._src;
  }
}

class MockCanvas {
  constructor() {
    this.width = 4;
    this.height = 4;
    this._lastImage = null;
    this._flippedY = false;
  }
  getContext() {
    const self = this;
    return {
      translate() {},
      scale(_x, y) {
        if (y < 0) self._flippedY = true;
      },
      drawImage(img) {
        self._lastImage = img;
      },
      getImageData() {
        return { data: new Uint8ClampedArray(self.width * self.height * 4) };
      },
      putImageData() {},
    };
  }
  toBlob(cb, mimeType) {
    // If we attached pre-encoded bytes to _lastImage._encodedBytes, return them directly!
    if (this._lastImage && this._lastImage._encodedBytes) {
      const mime = this._lastImage._encodedMime || mimeType || 'image/png';
      cb(new Blob([this._lastImage._encodedBytes], { type: mime }));
      return;
    }
    cb(new Blob([Buffer.alloc(16)], { type: mimeType || 'image/png' }));
  }
}

globalThis.HTMLCanvasElement = MockCanvas;
globalThis.HTMLImageElement = MockImage;
globalThis.Image = MockImage;
globalThis.document = {
  createElement(tag) {
    if (tag === 'canvas') return new MockCanvas();
    return new MockImage();
  },
  createElementNS(_ns, tag) {
    if (tag === 'canvas') return new MockCanvas();
    return new MockImage();
  },
};

function roundNum(v, decimals = 4) {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

function roundArr(arr, decimals = 4) {
  const f = 10 ** decimals;
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = Math.round(arr[i] * f) / f;
  }
  return out;
}

/**
 * Identical to characterLoader.js lockHipsXZToFrameZero:
 * locks mixamorigHips X & Z to frame-0 values while preserving vertical (Y) motion.
 */
function lockHipsXZToFrameZero(clip) {
  if (!clip || !clip.tracks) return clip;
  for (const track of clip.tracks) {
    if (track.name.toLowerCase().includes('hips') && track.name.endsWith('.position')) {
      const values = track.values;
      if (values && values.length >= 3) {
        const x0 = values[0];
        const z0 = values[2];
        for (let i = 0; i < values.length; i += 3) {
          values[i] = x0;
          values[i + 2] = z0;
        }
      }
    }
  }
  return clip;
}

/**
 * Resize and optionally flipY an extracted FBX image blob using Python PIL so GLB textures
 * are clean 2048x2048 PNG/JPEG before gltf-transform converts to WebP.
 */
async function processBlobWithPython(blob, maxSize = 2048, flipY = true, format = 'PNG') {
  const tmpIn = `/tmp/fbx_tex_in_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const tmpOut = `${tmpIn}_out.${format.toLowerCase()}`;
  const ab = await blob.arrayBuffer();
  fs.writeFileSync(tmpIn, Buffer.from(ab));
  try {
    execFileSync('python3', [
      '-c',
      `
from PIL import Image
import sys
im = Image.open(sys.argv[1])
if sys.argv[4] == 'JPEG':
    im = im.convert('RGB')
else:
    im = im.convert('RGB')
max_s = int(sys.argv[2])
if im.width > max_s or im.height > max_s:
    im.thumbnail((max_s, max_s), Image.LANCZOS)
if sys.argv[3] == '1':
    im = im.transpose(Image.FLIP_TOP_BOTTOM)
if sys.argv[4] == 'JPEG':
    im.save(sys.argv[5], 'JPEG', quality=90, optimize=True)
else:
    im.save(sys.argv[5], 'PNG', optimize=True)
print(im.width, im.height)
      `,
      tmpIn,
      String(maxSize),
      flipY ? '1' : '0',
      format,
      tmpOut,
    ]);
    const outBytes = fs.readFileSync(tmpOut);
    return outBytes;
  } finally {
    if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
  }
}

function parseFbxFile(fbxPath) {
  capturedBlobs = [];
  blobUrlToIndex = new Map();
  const loader = new FBXLoader();
  const buf = fs.readFileSync(fbxPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const group = loader.parse(ab, '');
  return { group, blobs: capturedBlobs.slice() };
}

async function bakeCharacter(name, moves) {
  const srcDir = path.join(SOURCE_CHARS, name);
  if (!fs.existsSync(srcDir)) {
    throw new Error(`Missing source directory: ${srcDir}`);
  }

  console.log(`\n=== Baking ${name.toUpperCase()} (${moves.length} moves) ===`);
  const clipsOut = {};
  let baseGroup = null;
  let baseBlobs = [];

  for (const move of moves) {
    const fbxPath = path.join(srcDir, `${name}_${move}.fbx`);
    const { group, blobs } = parseFbxFile(fbxPath);
    if (!group.animations || group.animations.length === 0) {
      throw new Error(`No animation found in ${fbxPath}`);
    }

    if (move === 'fighting_idle') {
      baseGroup = group;
      baseBlobs = blobs;
    }

    const clip = group.animations[0].clone();
    clip.name = move;
    lockHipsXZToFrameZero(clip);

    // Filter out constant scale tracks & constant non-Hips position tracks to keep clips.json tiny
    // while keeping 100% of bone animation fidelity
    const keptTracks = [];
    for (const tr of clip.tracks) {
      if (tr.name.endsWith('.scale')) {
        const vals = tr.values;
        let varies = false;
        for (let i = 0; i < vals.length; i++) {
          if (Math.abs(vals[i] - 1) > 1e-3) {
            varies = true;
            break;
          }
        }
        if (!varies) continue;
      } else if (tr.name.endsWith('.position') && !tr.name.toLowerCase().includes('hips')) {
        const vals = tr.values;
        let varies = false;
        const x0 = vals[0], y0 = vals[1], z0 = vals[2];
        for (let i = 3; i < vals.length; i += 3) {
          if (Math.abs(vals[i] - x0) > 1e-3 || Math.abs(vals[i + 1] - y0) > 1e-3 || Math.abs(vals[i + 2] - z0) > 1e-3) {
            varies = true;
            break;
          }
        }
        if (!varies) continue;
      }
      keptTracks.push(tr);
    }

    const cleanedClip = new THREE.AnimationClip(move, clip.duration, keptTracks);
    const jsonClip = THREE.AnimationClip.toJSON(cleanedClip);
    jsonClip.duration = roundNum(jsonClip.duration, 4);
    for (const tr of jsonClip.tracks) {
      tr.times = roundArr(tr.times, 4);
      tr.values = roundArr(tr.values, 4);
    }
    clipsOut[move] = jsonClip;
    console.log(`  clip ${name}/${move.padEnd(16)} dur=${jsonClip.duration.toFixed(3)}s tracks=${jsonClip.tracks.length}`);
  }

  // Write <char>_clips.json
  const clipsPath = path.join(OUT_CHARS, `${name}_clips.json`);
  const clipsJsonStr = JSON.stringify(clipsOut);
  fs.writeFileSync(clipsPath, clipsJsonStr);
  console.log(`Wrote ${clipsPath} (${(clipsJsonStr.length / 1024).toFixed(1)} KB)`);

  // Export <char>_model.glb (skinned mesh + Mixamo skeleton untouched + 2048px textures)
  // Convert Phong material to MeshStandardMaterial for clean glTF export while keeping map + normalMap
  let boneCount = 0;
  const boneNames = [];
  baseGroup.traverse((obj) => {
    if (obj.isBone) {
      boneCount++;
      boneNames.push(obj.name);
    }
  });

  // Process the 2 embedded blobs: blob 0 = diffuse JPEG, blob 1 = normalMap PNG
  // NOTE: FBXLoader textures have flipY=true, and Three.js GLTFLoader sets flipY=false on loaded GLB textures.
  // In MockCanvas, GLTFExporter calls drawImage with flipY handling; we explicitly flipY=false when saving
  // Wait: let's check whether GLTFExporter flips Y or not: GLTFExporter flips when texture.flipY === true,
  // but our MockCanvas ignores ctx.scale(1,-1) and passes _encodedBytes straight through!
  // In FBX, UV v=0 is bottom-left (standard OpenGL), while glTF UV v=0 is top-left.
  // Three.js GLTFLoader leaves UV as-is and sets texture.flipY = false (meaning row 0 of image = v=0).
  // Three.js FBXLoader leaves UV as-is and sets texture.flipY = true (meaning bottom row of image = v=0).
  // Therefore, to match FBXLoader's flipY=true inside a glTF texture (where flipY=false),
  // we MUST flip the image vertically (flipY = true) when baking into GLB!
  const diffuseBytes = baseBlobs[0]
    ? await processBlobWithPython(baseBlobs[0], 2048, true, 'PNG')
    : null;
  const normalBytes = baseBlobs[1]
    ? await processBlobWithPython(baseBlobs[1], 2048, true, 'PNG')
    : null;

  baseGroup.traverse((obj) => {
    if (!obj.isSkinnedMesh) return;
    const oldMat = obj.material;
    const stdMat = new THREE.MeshStandardMaterial({
      name: oldMat.name || `${name}_mat`,
      color: new THREE.Color(0xffffff),
      roughness: 0.78,
      metalness: 0.0,
    });

    if (oldMat.map && diffuseBytes) {
      const img = new MockImage();
      img.width = 2048;
      img.height = 2048;
      img._encodedBytes = diffuseBytes;
      img._encodedMime = 'image/png';
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      stdMat.map = tex;
    }

    if (oldMat.normalMap && normalBytes) {
      const img = new MockImage();
      img.width = 2048;
      img.height = 2048;
      img._encodedBytes = normalBytes;
      img._encodedMime = 'image/png';
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.NoColorSpace;
      tex.flipY = false;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      stdMat.normalMap = tex;
    }

    obj.material = stdMat;
  });

  // Remove animations from the model GLB (clips live in <char>_clips.json!)
  baseGroup.animations = [];

  const exporter = new GLTFExporter();
  const rawGlbPath = `/tmp/${name}_model_raw.glb`;
  const finalGlbPath = path.join(OUT_CHARS, `${name}_model.glb`);

  const glbBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      baseGroup,
      (result) => resolve(Buffer.from(result)),
      reject,
      { binary: true, onlyVisible: false }
    );
  });

  fs.writeFileSync(rawGlbPath, glbBuffer);
  console.log(`Exported raw ${name}_model.glb (${(glbBuffer.length / 1024 / 1024).toFixed(2)} MB, ${boneCount} bones)`);

  // Optimize textures to 2048px WebP + weld duplicate vertices into indexed buffer
  // WITHOUT running quantize/prune so Skeleton, Skin, inverseBindMatrices, and cm scale stay 100% intact!
  const tmpWebp = `/tmp/${name}_model_webp.glb`;
  execFileSync('npx', [
    '--yes',
    '@gltf-transform/cli',
    'webp',
    rawGlbPath,
    tmpWebp,
    '--quality',
    '82',
  ], { stdio: 'inherit' });

  execFileSync('npx', [
    '--yes',
    '@gltf-transform/cli',
    'weld',
    tmpWebp,
    finalGlbPath,
  ], { stdio: 'inherit' });

  fs.unlinkSync(rawGlbPath);
  fs.unlinkSync(tmpWebp);

  const finalStat = fs.statSync(finalGlbPath);
  console.log(`Wrote ${finalGlbPath} (${(finalStat.size / 1024 / 1024).toFixed(2)} MB)`);

  // Verify the GLB JSON chunk directly: skins, joints, mixamorigHips, textures, and bounding box
  const verifyBuf = fs.readFileSync(finalGlbPath);
  const jsonLen = verifyBuf.readUInt32LE(12);
  const gltfJson = JSON.parse(verifyBuf.slice(20, 20 + jsonLen).toString('utf8'));
  const skins = gltfJson.skins || [];
  const nodes = gltfJson.nodes || [];
  const hasHips = nodes.some((n) => n.name === 'mixamorigHips');
  const jointsCount = skins[0]?.joints?.length || 0;
  const posAccIdx = gltfJson.meshes?.[0]?.primitives?.[0]?.attributes?.POSITION;
  const posAcc = posAccIdx !== undefined ? gltfJson.accessors[posAccIdx] : null;
  const rawH = posAcc && posAcc.max && posAcc.min ? posAcc.max[1] - posAcc.min[1] : 0;
  console.log(
    `Verified ${name}_model.glb: skins=${skins.length}, joints=${jointsCount}, mixamorigHips=${hasHips}, textures=${(gltfJson.images || []).length}, rawHeight=${rawH.toFixed(2)}`
  );
  if (skins.length !== 1 || jointsCount < 25 || !hasHips || rawH < 100) {
    throw new Error(`Verification failed for ${name}_model.glb! skins=${skins.length}, joints=${jointsCount}, hasHips=${hasHips}, rawH=${rawH}`);
  }
}

function optimizeProps() {
  console.log('\n=== Optimizing Tripo Prop GLBs ===');
  const specs = [
    { file: 'prop_barrel.glb', ratio: 0.22, texSize: 1024, err: 0.008 },       // ~183k -> ~40k tris
    { file: 'prop_flower_box.glb', ratio: 0.22, texSize: 1024, err: 0.008 },   // ~184k -> ~40k tris
    { file: 'prop_market_stall.glb', ratio: 0.24, texSize: 1024, err: 0.008 }, // ~184k -> ~44k tris
    { file: 'prop_castle.glb', ratio: 0.16, texSize: 1024, err: 0.003 },       // ~184k -> ~29k tris (crisp spires)
  ];

  for (const s of specs) {
    const src = path.join(SOURCE_PROPS, s.file);
    const dst = path.join(OUT_PROPS, s.file);
    if (!fs.existsSync(src)) {
      console.warn(`Skipping missing source prop: ${src}`);
      continue;
    }
    const beforeMB = fs.statSync(src).size / 1024 / 1024;
    execFileSync('npx', [
      '--yes',
      '@gltf-transform/cli',
      'optimize',
      src,
      dst,
      '--compress', 'quantize',
      '--texture-compress', 'webp',
      '--texture-size', String(s.texSize),
      '--simplify', 'true',
      '--simplify-ratio', String(s.ratio),
      '--simplify-error', String(s.err),
    ], { stdio: 'inherit' });
    const afterMB = fs.statSync(dst).size / 1024 / 1024;
    console.log(`  ${s.file}: ${beforeMB.toFixed(2)} MB -> ${afterMB.toFixed(2)} MB`);
  }
}

async function main() {
  await bakeCharacter('asha', ASHA_MOVES);
  await bakeCharacter('vex', VEX_MOVES);
  optimizeProps();

  console.log('\n=== Final public/assets sizes ===');
  execFileSync('du', ['-sh', path.join(ROOT, 'public', 'assets'), OUT_CHARS, OUT_PROPS], { stdio: 'inherit' });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
