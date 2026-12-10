#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Minimal polyfills for Three.js loaders in Node
globalThis.window = globalThis;
globalThis.self = globalThis;
const mockEl = () => ({
  style: {},
  getContext: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
});
globalThis.document = {
  createElementNS: mockEl,
  createElement: mockEl,
};
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
if (!globalThis.URL.createObjectURL) {
  globalThis.URL.createObjectURL = () => 'blob:mock';
  globalThis.URL.revokeObjectURL = () => {};
}

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ASSETS = path.join(ROOT, 'public/assets');

function checkHeader(filePath) {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(32);
  fs.readSync(fd, buf, 0, 32, 0);
  fs.closeSync(fd);
  const ext = path.extname(filePath).toLowerCase();
  let valid = false;
  let headerStr = '';
  if (ext === '.fbx') {
    headerStr = buf.subarray(0, 21).toString('ascii');
    valid = headerStr.startsWith('Kaydara FBX Binary');
  } else if (ext === '.glb') {
    headerStr = buf.subarray(0, 4).toString('ascii');
    const version = buf.readUInt32LE(4);
    const len = buf.readUInt32LE(8);
    valid = headerStr === 'glTF' && version === 2 && len === stat.size;
    headerStr = `${headerStr} v${version} len=${len}`;
  }
  return { size: stat.size, sizeMB: (stat.size / (1024 * 1024)).toFixed(2), valid, headerStr };
}

function fmtVec(v) {
  return `(${v.x.toFixed(3)}, ${v.y.toFixed(3)}, ${v.z.toFixed(3)})`;
}

function fmtBox(box) {
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  return `min=${fmtVec(box.min)} max=${fmtVec(box.max)} size=${fmtVec(size)} center=${fmtVec(center)}`;
}

async function loadGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  return new Promise((resolve, reject) => {
    loader.parse(ab, '', resolve, reject);
  });
}

function computeObjectWorldBox(obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  obj.traverse((o) => {
    if (o.isMesh && o.geometry) {
      const pos = o.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        box.expandByPoint(v);
      }
    }
  });
  return box;
}

async function inspectMap() {
  const mapPath = path.join(ASSETS, 'map.glb');
  const hdr = checkHeader(mapPath);
  console.log(`\n========== MAP.GLB (${hdr.sizeMB} MB, valid=${hdr.valid}, ${hdr.headerStr}) ==========`);
  const gltf = await loadGlb(mapPath);
  gltf.scene.updateMatrixWorld(true);
  const totalBox = computeObjectWorldBox(gltf.scene);
  console.log(`TOTAL WORLD BBOX: ${fmtBox(totalBox)}`);

  const meshes = [];
  const upYBuckets = new Map();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const norm = new THREE.Vector3();

  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const pos = g.getAttribute('position');
    const idx = g.index;
    const triCount = idx ? idx.count / 3 : pos.count / 3;
    const mBox = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      mBox.expandByPoint(v);
    }

    // Analyze upward-facing triangles for Y ground levels
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0).applyMatrix4(o.matrixWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(o.matrixWorld);
      c.fromBufferAttribute(pos, i2).applyMatrix4(o.matrixWorld);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      norm.crossVectors(ab, ac);
      const area = norm.length() * 0.5;
      if (area < 1e-6) continue;
      norm.normalize();
      if (norm.y > 0.75) {
        const avgY = (a.y + b.y + c.y) / 3;
        const bucket = (Math.round(avgY * 4) / 4).toFixed(2);
        const cur = upYBuckets.get(bucket) || { area: 0, tris: 0, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        cur.area += area;
        cur.tris += 1;
        cur.minX = Math.min(cur.minX, a.x, b.x, c.x);
        cur.maxX = Math.max(cur.maxX, a.x, b.x, c.x);
        cur.minZ = Math.min(cur.minZ, a.z, b.z, c.z);
        cur.maxZ = Math.max(cur.maxZ, a.z, b.z, c.z);
        upYBuckets.set(bucket, cur);
      }
    }

    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    meshes.push({
      name: o.name,
      parent: o.parent?.name || '',
      verts: pos.count,
      tris: triCount,
      matName: mat?.name || 'unnamed',
      matType: mat?.type || '',
      color: mat?.color ? '#' + mat.color.getHexString() : 'none',
      hasMap: !!mat?.map,
      box: fmtBox(mBox),
    });
  });

  console.log(`Mesh count: ${meshes.length}`);
  for (const m of meshes) {
    console.log(`  - ${m.name} (parent=${m.parent}) verts=${m.verts} tris=${m.tris} mat=${m.matName}[${m.matType} ${m.color} map=${m.hasMap}]`);
    console.log(`    ${m.box}`);
  }

  console.log(`\nTop upward-facing horizontal surfaces (normal.y > 0.75, bucketed to 0.25u):`);
  const sortedY = [...upYBuckets.entries()].sort((x, y) => y[1].area - x[1].area).slice(0, 15);
  for (const [yVal, d] of sortedY) {
    console.log(`  Y=${yVal.padStart(6)} | area=${d.area.toFixed(1).padStart(7)} | tris=${String(d.tris).padStart(5)} | X[${d.minX.toFixed(2)}..${d.maxX.toFixed(2)}] Z[${d.minZ.toFixed(2)}..${d.maxZ.toFixed(2)}]`);
  }
}

async function inspectProps() {
  console.log(`\n========== PROPS (public/assets/props/*.glb) ==========`);
  const dir = path.join(ASSETS, 'props');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.glb')).sort();
  for (const f of files) {
    const p = path.join(dir, f);
    const hdr = checkHeader(p);
    const gltf = await loadGlb(p);
    const box = computeObjectWorldBox(gltf.scene);
    let meshes = 0, verts = 0, tris = 0;
    const mats = [];
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        meshes++;
        const pos = o.geometry.getAttribute('position');
        verts += pos.count;
        tris += o.geometry.index ? o.geometry.index.count / 3 : pos.count / 3;
        const m = o.material;
        mats.push(`${m?.name || 'unnamed'}(map=${!!m?.map},rough=${m?.roughness},metal=${m?.metalness})`);
      }
    });
    console.log(`- ${f} (${hdr.sizeMB} MB, valid=${hdr.valid}) meshes=${meshes} verts=${verts} tris=${tris}`);
    console.log(`  BBox: ${fmtBox(box)}`);
    console.log(`  Materials: ${mats.join(', ')}`);
  }
}

function inspectCharDir(charName, dirPath, primaryFile) {
  console.log(`\n========== ${charName.toUpperCase()} (${dirPath}) ==========`);
  const files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.fbx')).sort();
  console.log(`Count: ${files.length} FBX files`);
  const fbxLoader = new FBXLoader();

  for (const f of files) {
    const p = path.join(dirPath, f);
    const hdr = checkHeader(p);
    const buf = fs.readFileSync(p);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const group = fbxLoader.parse(ab, '');
    let meshCount = 0, skinnedCount = 0, boneCount = 0;
    group.traverse((o) => {
      if (o.isSkinnedMesh) { skinnedCount++; boneCount = Math.max(boneCount, o.skeleton?.bones?.length || 0); }
      else if (o.isMesh) meshCount++;
    });
    const clips = (group.animations || []).map((c) => {
      const hipsPos = c.tracks.find((t) => /hips.*\.position$/i.test(t.name));
      let drift = '';
      if (hipsPos && hipsPos.values.length >= 6) {
        const v = hipsPos.values;
        const n = v.length;
        const dx = v[n - 3] - v[0];
        const dy = v[n - 2] - v[1];
        const dz = v[n - 1] - v[2];
        drift = ` hipsPosTrack=${hipsPos.name} start=(${v[0].toFixed(1)},${v[1].toFixed(1)},${v[2].toFixed(1)}) delta=(${dx.toFixed(1)},${dy.toFixed(1)},${dz.toFixed(1)})`;
      }
      return `${c.name}(dur=${c.duration.toFixed(3)}s,tracks=${c.tracks.length}${drift})`;
    });
    console.log(`  ${f.padEnd(28)} ${hdr.sizeMB.padStart(5)}MB valid=${hdr.valid} skinned=${skinnedCount} bones=${boneCount} clips=[${clips.join('; ')}]`);

    if (f === primaryFile) {
      group.updateMatrixWorld(true);
      const box = computeObjectWorldBox(group);
      console.log(`  --- DETAILED RIG INSPECTION: ${f} ---`);
      console.log(`  Group scale: ${fmtVec(group.scale)}`);
      console.log(`  World BBox: ${fmtBox(box)}`);
      const mats = [];
      let skinned = null;
      group.traverse((o) => {
        if (o.isSkinnedMesh) {
          if (!skinned) skinned = o;
          const ml = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of ml) {
            mats.push(`${o.name}:${m?.name}[${m?.type},map=${!!m?.map},color=${m?.color ? '#' + m.color.getHexString() : 'none'}]`);
          }
        }
      });
      console.log(`  Materials: ${mats.join(' | ')}`);
      if (skinned) {
        const bones = skinned.skeleton.bones;
        console.log(`  All non-finger bones (${bones.length} total):`);
        for (let i = 0; i < bones.length; i++) {
          const b = bones[i];
          if (/Index|Middle|Ring|Pinky|Thumb/i.test(b.name)) continue;
          const wp = new THREE.Vector3();
          b.getWorldPosition(wp);
          console.log(`    [${String(i).padStart(2)}] ${b.name.padEnd(28)} parent=${(b.parent?.name || '').padEnd(24)} world=${fmtVec(wp)}`);
        }
      }
      if (group.animations?.[0]) {
        const c = group.animations[0];
        console.log(`  Sample track names (first 12 of ${c.tracks.length}):`);
        for (const t of c.tracks.slice(0, 12)) {
          console.log(`    ${t.name} (${t.ValueTypeName}, ${t.times.length} keys)`);
        }
      }
    }
  }
}

await inspectMap();
await inspectProps();
inspectCharDir('asha', path.join(ASSETS, 'chars/asha'), 'asha_fighting_idle.fbx');
inspectCharDir('vex', path.join(ASSETS, 'chars/vex'), 'vex_fighting_idle.fbx');
