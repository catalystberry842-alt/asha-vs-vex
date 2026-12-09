import * as THREE from 'three';

let _gradMap = null;

/**
 * 4-step Arcane cel-shading gradient map (NearestFilter, values 70, 120, 190, 255).
 */
export function getToonGradientMap() {
  if (_gradMap) return _gradMap;
  const data = new Uint8Array([
    70, 70, 70, 255,
    120, 120, 120, 255,
    190, 190, 190, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  _gradMap = tex;
  return tex;
}

/**
 * Weld vertices by spatial position while preserving skinIndex & skinWeight,
 * then compute smooth vertex normals for clean cel-shading and inverted-hull outlines.
 */
export function weldAndComputeNormals(geom, precision = 1e4) {
  const pos = geom.getAttribute('position');
  const sIdx = geom.getAttribute('skinIndex');
  const sWgt = geom.getAttribute('skinWeight');
  const srcIdx = geom.index ? geom.index.array : null;
  const count = srcIdx ? srcIdx.length : pos.count;

  const map = new Map();
  const newPos = [];
  const newSIdx = [];
  const newSWgt = [];
  const indices = new Uint32Array(count);

  for (let i = 0; i < count; i++) {
    const vi = srcIdx ? srcIdx[i] : i;
    const x = pos.getX(vi);
    const y = pos.getY(vi);
    const z = pos.getZ(vi);
    const key = `${Math.round(x * precision)},${Math.round(y * precision)},${Math.round(z * precision)}`;
    let ni = map.get(key);
    if (ni === undefined) {
      ni = newPos.length / 3;
      map.set(key, ni);
      newPos.push(x, y, z);
      if (sIdx && sWgt) {
        newSIdx.push(sIdx.getX(vi), sIdx.getY(vi), sIdx.getZ(vi), sIdx.getW(vi));
        newSWgt.push(sWgt.getX(vi), sWgt.getY(vi), sWgt.getZ(vi), sWgt.getW(vi));
      }
    }
    indices[i] = ni;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  if (newSIdx.length) {
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(newSIdx, 4));
    out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(newSWgt, 4));
  }
  const vc = newPos.length / 3;
  out.setIndex(new THREE.BufferAttribute(vc <= 65535 ? new Uint16Array(indices) : indices, 1));
  out.computeVertexNormals();
  // Sanitize degenerate-triangle normals so normalize(vNormal) never yields NaN in bloom!
  const nAttr = out.getAttribute('normal');
  for (let i = 0; i < nAttr.count; i++) {
    const nx = nAttr.getX(i), ny = nAttr.getY(i), nz = nAttr.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-4) {
      nAttr.setXYZ(i, 0, 1, 0);
    } else {
      nAttr.setXYZ(i, nx / len, ny / len, nz / len);
    }
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/**
 * Create a MeshToonMaterial supporting per-vertex HDR emissive (`aEmissive`)
 * so gauntlets, pendant, and VEX's toxic-green arm core & tube bloom with 0 extra draw calls!
 */
export function createFighterToonMaterial() {
  const mat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    vertexColors: true,
    gradientMap: getToonGradientMap(),
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 aEmissive;\nvarying vec3 vVertEmissive;'
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvVertEmissive = aEmissive;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vVertEmissive;'
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vVertEmissive;'
      );
  };
  mat.customProgramCacheKey = () => 'arcane-fighter-toon-v1';
  return mat;
}

/**
 * Inverted-hull outline material: black-teal #04100f BackSide, extruded along normal by 0.006 (~1 cm at 1.75-1.82 scale).
 */
export function createOutlineMaterial() {
  const mat = new THREE.MeshBasicMaterial({
    color: 0x04100f,
    side: THREE.BackSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ntransformed += objectNormal * 0.006;'
    );
  };
  mat.customProgramCacheKey = () => 'arcane-outline-006';
  return mat;
}

/**
 * Paint vertex colors & per-vertex HDR emissive onto ASHA or VEX
 * using dominant skin bone + rest-pose WORLD coordinates (feet y=0, head y=1, left +X, front +Z).
 */
export function paintFighterVertices(skinnedMesh, who) {
  const geom = skinnedMesh.geometry;
  const pos = geom.getAttribute('position');
  const sIdx = geom.getAttribute('skinIndex');
  const sWgt = geom.getAttribute('skinWeight');
  const bones = skinnedMesh.skeleton.bones;
  const vc = pos.count;

  const colors = new Float32Array(vc * 3);
  const emissives = new Float32Array(vc * 3);
  const c = new THREE.Color();
  const em = new THREE.Color();
  const wp = new THREE.Vector3();
  const matWorld = skinnedMesh.matrixWorld;

  const setVert = (i, hex, emHex = 0x000000, emStr = 0) => {
    c.setHex(hex);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
    if (emStr > 0) {
      em.setHex(emHex);
      emissives[i * 3] = em.r * emStr;
      emissives[i * 3 + 1] = em.g * emStr;
      emissives[i * 3 + 2] = em.b * emStr;
    }
  };

  for (let i = 0; i < vc; i++) {
    // Find dominant bone
    let bestB = 0;
    let bestW = -1;
    for (let k = 0; k < 4; k++) {
      const w = k === 0 ? sWgt.getX(i) : k === 1 ? sWgt.getY(i) : k === 2 ? sWgt.getZ(i) : sWgt.getW(i);
      if (w > bestW) {
        bestW = w;
        bestB = k === 0 ? sIdx.getX(i) : k === 1 ? sIdx.getY(i) : k === 2 ? sIdx.getZ(i) : sIdx.getW(i);
      }
    }
    const bName = bones[bestB] ? bones[bestB].name : '';

    // Rest-pose world position: y in [0..1], left is +x, front is +z
    wp.fromBufferAttribute(pos, i).applyMatrix4(matWorld);
    const x = wp.x;
    const y = wp.y;
    const z = wp.z;
    const ax = Math.abs(x);

    if (who === 'asha') {
      // ASHA reference palette (fighter-front.png)
      if (bName.includes('Head')) {
        // Hair: deep violet #2a1840 on crown/back/upper sides; face warm skin #a8704f
        const isHair = (y > 0.925) || (z < 0.015 && y > 0.825) || (ax > 0.056 && y > 0.845);
        setVert(i, isHair ? 0x2a1840 : 0xa8704f);
      } else if (bName.includes('Neck')) {
        // Glowing amber pendant right at front throat/chest hollow
        if (z > 0.032 && ax < 0.022 && y < 0.815 && y > 0.765) {
          setVert(i, 0xffb347, 0xffb347, 1.8);
        } else {
          setVert(i, 0xa8704f);
        }
      } else if (bName.includes('Hand') || bName.includes('Thumb') || bName.includes('Index') || bName.includes('Middle') || bName.includes('Ring') || bName.includes('Pinky')) {
        // Cream hand bandages #d8cdb8 on wrist/palm, skin on fingertips
        const isBandage = y > 0.495;
        setVert(i, isBandage ? 0xd8cdb8 : 0xa8704f);
      } else if (bName.includes('ForeArm')) {
        // Upper forearm bare skin #a8704f, lower 72% brass gauntlet #b9812a with glowing amber stripe (intensity 1.6)
        if (y > 0.652) {
          setVert(i, 0xa8704f);
        } else {
          // Outer/front glowing amber core stripe along the gauntlet
          const isGlowStripe = y > 0.545 && y < 0.635 && (ax > 0.172 && z > -0.01);
          if (isGlowStripe) {
            setVert(i, 0xffb347, 0xffb347, 1.6);
          } else {
            setVert(i, 0xb9812a);
          }
        }
      } else if (bName.includes('Shoulder')) {
        // Cropped teal jacket collar & shoulders #1f7a73
        setVert(i, 0x1f7a73);
      } else if (bName.includes('Arm')) {
        // Rolled sleeve teal jacket #1f7a73 above mid-bicep, warm bronze skin below
        if (y > 0.708) {
          setVert(i, 0x1f7a73);
        } else if (y > 0.692) {
          // Rolled lighter cuff trim
          setVert(i, 0x9aa69e);
        } else {
          setVert(i, 0xa8704f);
        }
      } else if (bName.includes('Spine2')) {
        // Glowing amber pendant at center upper chest
        if (z > 0.036 && ax < 0.022 && y > 0.750 && y < 0.798) {
          setVert(i, 0xffb347, 0xffb347, 1.9);
        } else if (z > 0.020 && ax < 0.052 && y > 0.768) {
          // Upper chest / collarbone skin
          setVert(i, 0xa8704f);
        } else if (z > 0.015 && ax < 0.068) {
          // Dark brown leather corset vest #3a2418 with tiny brass clasps
          const isBuckle = ax < 0.015 && (Math.abs(y - 0.735) < 0.008 || Math.abs(y - 0.705) < 0.008);
          setVert(i, isBuckle ? 0xb8862b : 0x3a2418);
        } else {
          // Teal cropped jacket sides & back #1f7a73
          setVert(i, 0x1f7a73);
        }
      } else if (bName.includes('Spine1') || bName.includes('Spine')) {
        if (y < 0.625 && z > 0.025 && ax < 0.058) {
          // Brief midriff skin above belt
          setVert(i, 0xa8704f);
        } else if (z > 0.015 && ax < 0.068) {
          const isBuckle = ax < 0.016 && Math.abs(y - 0.672) < 0.009;
          setVert(i, isBuckle ? 0xb8862b : 0x3a2418);
        } else if (y > 0.655) {
          setVert(i, 0x1f7a73);
        } else {
          setVert(i, 0x3a2418);
        }
      } else if (bName.includes('Hips')) {
        // Brass belt & buckle #b8862b around waist y 0.56..0.605, amber hip vial on left side
        if (x > 0.095 && y > 0.53 && y < 0.585 && z > -0.02) {
          setVert(i, 0xffb347, 0xffb347, 1.5);
        } else if (y > 0.568 && y < 0.612) {
          const isBuckle = z > 0.045 && ax < 0.032;
          setVert(i, isBuckle ? 0xd9a43d : 0xb8862b);
        } else {
          setVert(i, 0x2b1f2a);
        }
      } else if (bName.includes('UpLeg')) {
        // Dark plum cargo trousers #2b1f2a, brass holster strap accents near top
        if (y > 0.555) {
          setVert(i, 0xb8862b);
        } else if (y < 0.345 && z > 0.015) {
          setVert(i, 0x3a2a22); // Knee pad
        } else {
          setVert(i, 0x2b1f2a);
        }
      } else if (bName.includes('Leg')) {
        if (y > 0.285 && z > 0.01) {
          setVert(i, 0x3a2a22); // Knee pad
        } else if (y < 0.215) {
          setVert(i, 0x3a2a22); // Tall leather boots #3a2a22
        } else {
          setVert(i, 0x2b1f2a);
        }
      } else if (bName.includes('Foot') || bName.includes('Toe')) {
        setVert(i, 0x3a2a22);
      } else {
        setVert(i, 0x3a2418);
      }
    } else {
      // VEX reference palette (rival-front.jpg)
      // Left side is +X (mixamorigLeftArm at x=+0.165, LeftForeArm at x=+0.222, LeftHand at x=+0.288)
      const isLeftFinger = bName.includes('LeftHand');

      if (bName.includes('Head')) {
        // Dark brown hair #2a1c14 on crown/upper back/sides; face skin #b07a5a
        const isHair = (y > 0.945) || (z < -0.008 && y > 0.878) || (ax > 0.058 && y > 0.91);
        setVert(i, isHair ? 0x2a1c14 : 0xb07a5a);
      } else if (bName.includes('Neck')) {
        setVert(i, y < 0.822 ? 0x1a1618 : 0xb07a5a);
      } else if (isLeftFinger) {
        // Mechanical brass & gunmetal left hand
        const isKnuckleBrass = (y > 0.495 || z > 0.025);
        setVert(i, isKnuckleBrass ? 0xb8862b : 0x4a4f55);
      } else if (bName.includes('LeftForeArm')) {
        // Mechanical brass housing + gunmetal elbow/wrist + TOXIC-GREEN CORE (emissive #39ff6a, intensity 2.0)
        const isGreenCore = y > 0.545 && y < 0.625 && (x > 0.225 || z > 0.015);
        if (isGreenCore) {
          setVert(i, 0x39ff6a, 0x39ff6a, 2.0);
        } else if (y > 0.620 || y < 0.545) {
          setVert(i, 0x4a4f55); // gunmetal elbow/wrist joint
        } else {
          setVert(i, 0xb8862b); // brass forearm plating
        }
      } else if (bName.includes('LeftArm')) {
        // Mechanical left upper arm: brass shoulder pauldron at top, gunmetal shaft, toxic green tube on inner/outer side
        const isTube = y > 0.635 && y < 0.720 && x > 0.125 && x < 0.215 && z > -0.035;
        if (isTube && x < 0.175) {
          setVert(i, 0x2fd65a, 0x39ff6a, 1.2);
        } else if (y > 0.742) {
          setVert(i, 0xb8862b); // brass shoulder pauldron
        } else {
          setVert(i, 0x4a4f55); // gunmetal bicep pistons
        }
      } else if (bName.includes('LeftShoulder')) {
        // Torn crimson jacket collar transitioning into brass mechanical pauldron
        if (x > 0.115) {
          setVert(i, 0xb8862b);
        } else {
          setVert(i, z > 0.015 && x < 0.045 ? 0x1a1618 : 0x8e1f1f);
        }
      } else if (bName.includes('RightHand')) {
        // Right hand: dark fingerless glove #1a1618 with skin fingertips #b07a5a
        setVert(i, y > 0.495 ? 0x1a1618 : 0xb07a5a);
      } else if (bName.includes('RightArm') || bName.includes('RightForeArm') || bName.includes('RightShoulder')) {
        // Crimson leather jacket sleeve #8e1f1f with darker folds #5a1414
        const fold = Math.sin(y * 75 + x * 40) < -0.25;
        setVert(i, fold ? 0x5a1414 : 0x8e1f1f);
      } else if (bName.includes('Spine2') || bName.includes('Spine1') || bName.includes('Spine')) {
        // Toxic-green tube running along outer left torso/hip between left arm & canister (emissive 1.2)
        const isLeftTube = x > 0.112 && y > 0.48 && y < 0.70 && z > -0.045;
        if (isLeftTube) {
          setVert(i, 0x2fd65a, 0x39ff6a, 1.2);
        } else if (z > 0.025 && ax < 0.072) {
          // Near-black tactical inner shirt #1a1618
          setVert(i, 0x1a1618);
        } else {
          // Crimson biker jacket #8e1f1f with darker fold creases #5a1414
          const fold = Math.sin(y * 60 + x * 35) < -0.35 || z < -0.06;
          setVert(i, fold ? 0x5a1414 : 0x8e1f1f);
        }
      } else if (bName.includes('Hips')) {
        // Left hip canister (brass caps + toxic-green glowing cylinder) + dark brown belt #2e211a + near-black trousers #1a1618
        if (x > 0.115 && y > 0.415 && y < 0.525 && z > -0.04) {
          const isCap = y > 0.505 || y < 0.435;
          if (isCap) {
            setVert(i, 0xb8862b); // brass canister cap
          } else {
            setVert(i, 0x2fd65a, 0x39ff6a, 1.3); // toxic green canister glow
          }
        } else if (y > 0.505 && y < 0.552) {
          setVert(i, ax < 0.03 && z > 0.04 ? 0x8a8f96 : 0x2e211a); // belt & buckle
        } else {
          setVert(i, 0x1a1618);
        }
      } else if (bName.includes('UpLeg')) {
        // Outer-left upper thigh canister overlap + near-black tactical trousers #1a1618
        if (x > 0.135 && y > 0.425 && y < 0.505 && z > -0.03) {
          setVert(i, 0x2fd65a, 0x39ff6a, 1.2);
        } else {
          setVert(i, 0x1a1618);
        }
      } else if (bName.includes('Leg')) {
        // Dark brown heavy boots #2e211a below y=0.20, near-black trousers above
        setVert(i, y < 0.205 ? 0x2e211a : 0x1a1618);
      } else if (bName.includes('Foot') || bName.includes('Toe')) {
        setVert(i, 0x2e211a);
      } else {
        setVert(i, 0x1a1618);
      }
    }
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('aEmissive', new THREE.BufferAttribute(emissives, 3));
}
