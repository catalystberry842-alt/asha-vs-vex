import * as THREE from 'three';
import * as CANNON from 'cannon-es';

const MAX_DYNAMIC_BODIES = 42;

function toXYZ(v, defX = 0, defY = 0, defZ = 0) {
  if (!v) return [defX, defY, defZ];
  if (Array.isArray(v)) return [v[0] ?? defX, v[1] ?? defY, v[2] ?? defZ];
  return [v.x ?? defX, v.y ?? defY, v.z ?? defZ];
}

/**
 * Rigid-body prop physics world powered by cannon-es.
 * Uses simple box & cylinder colliders only (never trimesh), sleeping bodies when at rest,
 * and an active dynamic body cap (~40) for locked 60fps+ at 1440p.
 */
export function createPhysicsWorld() {
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -18.5, 0),
  });
  world.allowSleep = true;
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.solver.iterations = 7;

  const groundMaterial = new CANNON.Material('ground');
  const propMaterial = new CANNON.Material('prop');

  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, propMaterial, {
      friction: 0.52,
      restitution: 0.22,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 3,
    })
  );

  world.addContactMaterial(
    new CANNON.ContactMaterial(propMaterial, propMaterial, {
      friction: 0.44,
      restitution: 0.26,
      contactEquationStiffness: 1e7,
      contactEquationRelaxation: 3,
    })
  );

  // Infinite flat ground plane at y = 0 (matches Street Zone + Rooftop Arena surface)
  const groundBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
  });
  groundBody.addShape(new CANNON.Plane());
  groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(groundBody);

  const dynamicEntries = [];
  const staticObstacles = [];

  // Scratch vectors to avoid per-impulse GC churn
  const _impVec = new CANNON.Vec3();
  const _relPt = new CANNON.Vec3();
  const _dirVec = new THREE.Vector3();
  const _outVec = new THREE.Vector3();

  function _enforceBodyCap() {
    while (dynamicEntries.length >= MAX_DYNAMIC_BODIES) {
      // Prefer recycling oldest debris body first; otherwise oldest sleeping body
      let victimIdx = dynamicEntries.findIndex((e) => e.isDebris);
      if (victimIdx === -1) {
        victimIdx = dynamicEntries.findIndex((e) => e.body.sleepState === CANNON.Body.SLEEPING);
      }
      if (victimIdx === -1) victimIdx = 0;

      const victim = dynamicEntries[victimIdx];
      dynamicEntries.splice(victimIdx, 1);
      world.removeBody(victim.body);
      if (victim.mesh && victim.mesh.parent && victim.isDebris) {
        victim.mesh.parent.remove(victim.mesh);
      }
      if (typeof victim.onRecycle === 'function') {
        victim.onRecycle(victim);
      }
    }
  }

  /**
   * Add a static box collider (walls, parapets, market stall counters, lamp bases).
   */
  function addStaticBox(pos, halfExtents, rotY = 0, obstacleMeta = null) {
    const [px, py, pz] = toXYZ(pos);
    const [hx, hy, hz] = toXYZ(halfExtents, 0.5, 0.5, 0.5);

    const body = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(Math.max(0.05, hx), Math.max(0.05, hy), Math.max(0.05, hz))));
    body.position.set(px, py, pz);
    if (rotY) {
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), rotY);
    }
    world.addBody(body);

    if (obstacleMeta !== false) {
      staticObstacles.push({
        x: px,
        y: py,
        z: pz,
        hx,
        hy,
        hz,
        rotY: rotY || 0,
        body,
        meta: obstacleMeta || null,
      });
    }

    return body;
  }

  /**
   * Add a dynamic rigid-body box (flower boxes, wooden crates, broken plank debris).
   */
  function addDynamicBox(opts = {}) {
    _enforceBodyCap();

    const {
      mesh = null,
      pos = { x: 0, y: 0.4, z: 0 },
      halfExtents = { x: 0.4, y: 0.4, z: 0.4 },
      mass = 15,
      rotY = 0,
      linearDamping = 0.24,
      angularDamping = 0.34,
      sleepSpeedLimit = 0.14,
      sleepTimeLimit = 0.45,
      startSleeping = true,
      isDebris = false,
      pivotOffsetY = 0,
      userData = null,
      onRecycle = null,
    } = opts;

    const [px, py, pz] = toXYZ(pos);
    const [hx, hy, hz] = toXYZ(halfExtents, 0.4, 0.4, 0.4);

    const body = new CANNON.Body({
      mass: Math.max(0.2, mass),
      material: propMaterial,
      linearDamping,
      angularDamping,
      allowSleep: true,
      sleepSpeedLimit,
      sleepTimeLimit,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(Math.max(0.04, hx), Math.max(0.04, hy), Math.max(0.04, hz))));
    body.position.set(px, py, pz);
    if (rotY) {
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), rotY);
    }
    body.userData = userData || {};

    if (startSleeping) {
      body.sleep();
    }

    world.addBody(body);

    const entry = {
      body,
      mesh,
      isDebris,
      pivotOffsetY,
      onRecycle,
      initialPos: new CANNON.Vec3(px, py, pz),
      initialQuat: body.quaternion.clone(),
      startSleeping,
    };
    dynamicEntries.push(entry);

    if (mesh) {
      mesh.position.set(px, py + pivotOffsetY, pz);
      mesh.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    }

    return body;
  }

  /**
   * Add a dynamic rigid-body upright cylinder (wooden barrels, copper oil drums).
   */
  function addDynamicCylinder(opts = {}) {
    _enforceBodyCap();

    const {
      mesh = null,
      pos = { x: 0, y: 0.45, z: 0 },
      radius = 0.42,
      radiusTop = null,
      radiusBottom = null,
      height = 0.9,
      segments = 12,
      mass = 30,
      rotY = 0,
      linearDamping = 0.18,
      angularDamping = 0.26,
      sleepSpeedLimit = 0.14,
      sleepTimeLimit = 0.5,
      startSleeping = true,
      isDebris = false,
      pivotOffsetY = 0,
      userData = null,
      onRecycle = null,
    } = opts;

    const [px, py, pz] = toXYZ(pos);
    const rTop = Math.max(0.05, radiusTop ?? radius);
    const rBot = Math.max(0.05, radiusBottom ?? radius);
    const h = Math.max(0.1, height);

    const body = new CANNON.Body({
      mass: Math.max(0.2, mass),
      material: propMaterial,
      linearDamping,
      angularDamping,
      allowSleep: true,
      sleepSpeedLimit,
      sleepTimeLimit,
    });
    // In cannon-es 0.20, CANNON.Cylinder is natively Y-up!
    body.addShape(new CANNON.Cylinder(rTop, rBot, h, segments));
    body.position.set(px, py, pz);
    if (rotY) {
      body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), rotY);
    }
    body.userData = userData || {};

    if (startSleeping) {
      body.sleep();
    }

    world.addBody(body);

    const entry = {
      body,
      mesh,
      isDebris,
      pivotOffsetY,
      onRecycle,
      initialPos: new CANNON.Vec3(px, py, pz),
      initialQuat: body.quaternion.clone(),
      startSleeping,
    };
    dynamicEntries.push(entry);

    if (mesh) {
      mesh.position.set(px, py + pivotOffsetY, pz);
      mesh.quaternion.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    }

    return body;
  }

  /**
   * Apply a combat / shockwave impulse to all dynamic bodies within `radius` of `origin`.
   * Combines outward radial blast with optional `dir` direction and slight upward & top-edge
   * leverage so flower boxes tip/topple and barrels roll dramatically!
   */
  function applyImpulse(origin, dir, force = 120, radius = 4.5) {
    const [ox, oy, oz] = toXYZ(origin);
    const r = Math.max(0.2, radius);
    const hasDir = !!(dir && (Math.abs(dir.x || 0) + Math.abs(dir.y || 0) + Math.abs(dir.z || 0) > 1e-4));
    if (hasDir) {
      _dirVec.set(dir.x || 0, dir.y || 0, dir.z || 0).normalize();
    }

    const impacted = [];

    for (let i = 0; i < dynamicEntries.length; i++) {
      const entry = dynamicEntries[i];
      const body = entry.body;
      const dx = body.position.x - ox;
      const dy = body.position.y - oy;
      const dz = body.position.z - oz;
      const dist = Math.hypot(dx, dy * 0.5, dz);
      if (dist > r) continue;

      const falloff = Math.max(0.18, 1.0 - dist / r);
      _outVec.set(dx, 0, dz);
      if (_outVec.lengthSq() < 1e-5) {
        _outVec.set(Math.sin(i * 1.7 + 0.3), 0, Math.cos(i * 1.7 + 0.3));
      } else {
        _outVec.normalize();
      }

      if (hasDir) {
        _outVec.lerp(_dirVec, 0.55).normalize();
      }

      const impulseMag = force * falloff;
      _impVec.set(
        _outVec.x * impulseMag,
        Math.max(0.28, (hasDir ? _dirVec.y * 0.5 : 0) + 0.36) * impulseMag,
        _outVec.z * impulseMag
      );

      // Apply slightly above center of mass for realistic topple/roll torque
      _relPt.set(-_outVec.x * 0.12, 0.22, -_outVec.z * 0.12);

      body.wakeUp();
      body.applyImpulse(_impVec, _relPt);
      impacted.push({ body, entry, dist, impulseMag });
    }

    return impacted;
  }

  function removeBody(body) {
    if (!body) return;
    world.removeBody(body);
    const idx = dynamicEntries.findIndex((e) => e.body === body);
    if (idx !== -1) {
      dynamicEntries.splice(idx, 1);
    }
    const sIdx = staticObstacles.findIndex((o) => o.body === body);
    if (sIdx !== -1) {
      staticObstacles.splice(sIdx, 1);
    }
  }

  function syncMeshes() {
    for (let i = 0; i < dynamicEntries.length; i++) {
      const e = dynamicEntries[i];
      if (!e.mesh) continue;
      e.mesh.position.set(
        e.body.position.x,
        e.body.position.y + e.pivotOffsetY,
        e.body.position.z
      );
      e.mesh.quaternion.set(
        e.body.quaternion.x,
        e.body.quaternion.y,
        e.body.quaternion.z,
        e.body.quaternion.w
      );
    }
  }

  function step(dt) {
    const clampedDt = Math.min(Math.max(dt || 0, 0), 0.05);
    if (clampedDt <= 0) return;

    world.step(1 / 60, clampedDt, 3);

    // Clamp runaway velocities & sleep anything that somehow leaves bounds
    for (let i = dynamicEntries.length - 1; i >= 0; i--) {
      const e = dynamicEntries[i];
      const b = e.body;
      if (b.position.y < -12) {
        if (e.isDebris) {
          world.removeBody(b);
          if (e.mesh && e.mesh.parent) e.mesh.parent.remove(e.mesh);
          dynamicEntries.splice(i, 1);
        } else {
          b.position.copy(e.initialPos);
          b.quaternion.copy(e.initialQuat);
          b.velocity.setZero();
          b.angularVelocity.setZero();
          b.sleep();
        }
        continue;
      }
      const speedSq = b.velocity.lengthSquared();
      if (speedSq > 484) {
        // cap at 22 m/s
        const s = 22 / Math.sqrt(speedSq);
        b.velocity.scale(s, b.velocity);
      }
    }

    syncMeshes();
  }

  function resetDynamicBodies() {
    for (let i = dynamicEntries.length - 1; i >= 0; i--) {
      const e = dynamicEntries[i];
      if (e.isDebris) {
        world.removeBody(e.body);
        if (e.mesh && e.mesh.parent) e.mesh.parent.remove(e.mesh);
        dynamicEntries.splice(i, 1);
      } else {
        e.body.position.copy(e.initialPos);
        e.body.quaternion.copy(e.initialQuat);
        e.body.velocity.setZero();
        e.body.angularVelocity.setZero();
        if (e.startSleeping) e.body.sleep();
        if (e.mesh) e.mesh.visible = true;
      }
    }
    syncMeshes();
  }

  function getStaticObstacles() {
    return staticObstacles;
  }

  return {
    world,
    step,
    addStaticBox,
    addDynamicBox,
    addDynamicCylinder,
    applyImpulse,
    removeBody,
    syncMeshes,
    getStaticObstacles,
    resetDynamicBodies,
  };
}
