#!/usr/bin/env node
import fs from 'fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

// Minimal polyfills for FBXLoader in Node
globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({}) };

const loader = new FBXLoader();

function inspectFbx(path, label) {
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const group = loader.parse(ab, '');
  group.updateMatrixWorld(true);

  let skinned = null;
  group.traverse(o => {
    if (o.isSkinnedMesh && !skinned) skinned = o;
  });
  const geom = skinned.geometry;
  const pos = geom.getAttribute('position');
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(skinned.matrixWorld);
    box.expandByPoint(v);
  }
  console.log(`\n=== ${label} (${path}) ===`);
  console.log(`Group scale: ${group.scale.toArray().map(n=>n.toFixed(4))}, SkinnedMesh scale: ${skinned.scale.toArray().map(n=>n.toFixed(4))}`);
  console.log(`Vertices: ${pos.count}, Index: ${geom.index ? geom.index.count : 'NONE'}, HasUV: ${!!geom.getAttribute('uv')}, HasNorm: ${!!geom.getAttribute('normal')}`);
  console.log(`World BBox: X[${box.min.x.toFixed(4)}..${box.max.x.toFixed(4)}] Y[${box.min.y.toFixed(4)}..${box.max.y.toFixed(4)}] Z[${box.min.z.toFixed(4)}..${box.max.z.toFixed(4)}]`);

  // Geometry local bbox
  geom.computeBoundingBox();
  const lb = geom.boundingBox;
  console.log(`Geom Local BBox: X[${lb.min.x.toFixed(4)}..${lb.max.x.toFixed(4)}] Y[${lb.min.y.toFixed(4)}..${lb.max.y.toFixed(4)}] Z[${lb.min.z.toFixed(4)}..${lb.max.z.toFixed(4)}]`);

  const bones = skinned.skeleton.bones;
  console.log(`Bones (${bones.length}):`);
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i];
    const wp = new THREE.Vector3();
    b.getWorldPosition(wp);
    if (!b.name.includes('Index') && !b.name.includes('Middle') && !b.name.includes('Ring') && !b.name.includes('Pinky') && !b.name.includes('Thumb')) {
      console.log(`  [${String(i).padStart(2)}] ${b.name.padEnd(26)} world=(${wp.x.toFixed(3)}, ${wp.y.toFixed(3)}, ${wp.z.toFixed(3)})`);
    }
  }
}

inspectFbx('/home/antigravity/asha-vs-vex/public/assets/fighter_rigged.fbx', 'ASHA');
inspectFbx('/home/antigravity/asha-vs-vex/public/assets/rival_rigged.fbx', 'VEX');
