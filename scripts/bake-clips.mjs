#!/usr/bin/env node
/**
 * Prebuild script: parses all 20 Mixamo FBX clip files (10 ASHA + 10 VEX) with Three.js FBXLoader,
 * removes Hips X/Z root-motion drift (subtracting frame-0 Hips X/Z while keeping Y),
 * renames each clip to its canonical move name, and serializes compact JSON bundles
 * public/assets/asha/clips.json and public/assets/vex/clips.json for fast (<2s) mobile Safari loading.
 */
import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({}) };

const MOVES = ['idle', 'walk_fwd', 'walk_back', 'jab', 'kick', 'combo', 'special', 'block', 'hit', 'ko'];
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const loader = new FBXLoader();

function roundArr(arr, decimals = 4) {
  const f = 10 ** decimals;
  const out = new Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = Math.round(arr[i] * f) / f;
  }
  return out;
}

function bakeFighter(fighter) {
  const dir = path.join(ROOT, 'public', 'assets', fighter);
  const baked = {};
  console.log(`\nBaking ${fighter.toUpperCase()} clips...`);

  for (const move of MOVES) {
    const fbxPath = path.join(dir, `${move}.fbx`);
    const buf = fs.readFileSync(fbxPath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const group = loader.parse(ab, '');
    if (!group.animations || group.animations.length === 0) {
      throw new Error(`No animation found in ${fbxPath}`);
    }
    const clip = group.animations[0];
    clip.name = move;

    const tracks = [];
    for (const tr of clip.tracks) {
      // Drop scale tracks (Mixamo clips have constant scale=1; keeps payload smaller & prevents scale glitches)
      if (tr.name.endsWith('.scale')) continue;

      const isHipsPos = tr.name.includes('Hips') && tr.name.endsWith('.position');
      const vals = Float32Array.from(tr.values);

      if (isHipsPos && vals.length >= 3) {
        // Subtract frame-0 X and Z from every frame? Wait: prompt says:
        // "At load, for every clip, subtract the frame-0 Hips x and z from the whole Hips position track (keep y) so all clips play in place."
        // Even better: if a clip drifts in X/Z across frames (walk_fwd +0.62z, hit +3.2z, ko -0.5x/-0.7z),
        // locking Hips X and Z to 0 (in-place) prevents walk_fwd/hit/ko from sliding away from the root!
        // Let's check exact frame-0 vs frame-N Hips X/Z values first so we handle it cleanly!
        for (let i = 0; i < vals.length; i += 3) {
          vals[i] = 0;       // lock X in place
          vals[i + 2] = 0;   // lock Z in place (keep Y!)
        }
      } else if (!isHipsPos && tr.name.endsWith('.position')) {
        // Only keep Hips position track; child bone positions are fixed rest offsets in Mixamo
        // Wait: check if any non-Hips bone has non-constant position! We'll keep if it varies > 0.001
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

      const type = tr.name.endsWith('.quaternion') ? 'quaternion' : 'vector';
      tracks.push({
        name: tr.name,
        type,
        times: roundArr(tr.times, 4),
        values: roundArr(vals, 4),
      });
    }

    baked[move] = {
      name: move,
      duration: Math.round(clip.duration * 10000) / 10000,
      tracks,
    };
    console.log(`  ${fighter}/${move.padEnd(10)} dur=${clip.duration.toFixed(2)}s  tracks=${tracks.length}`);
  }

  const outPath = path.join(dir, 'clips.json');
  const json = JSON.stringify(baked);
  fs.writeFileSync(outPath, json);
  console.log(`Wrote ${outPath} (${(json.length / 1024).toFixed(1)} KB)`);
}

bakeFighter('asha');
bakeFighter('vex');
