import * as THREE from 'three';

/**
 * Capsule (radius 0.32, height 1.75) character controller against static MeshBVH + kinematic elevator platform.
 * Fixed 60 Hz with 3 substeps, step height 0.35, max slope 45 deg, ground snap 0.4, gravity 28, no jump.
 * Zero per-frame heap allocations inside step().
 */
export class WorldPhysics {
  constructor(bvh, elevatorCar) {
    this.bvh = bvh;
    this.elevatorCar = elevatorCar;

    // Capsule parameters
    this.radius = 0.32;
    this.height = 1.75;
    this.stepHeight = 0.35;
    this.maxSlopeCos = Math.cos((45 * Math.PI) / 180); // ~0.7071
    this.groundSnap = 0.40;
    this.gravity = 28.0;

    // Kinematic elevator platform: x 55.5..59.0, z -4.5..-1.5, y in [0..15]
    this.elevMinX = 55.5;
    this.elevMaxX = 59.0;
    this.elevMinZ = -4.5;
    this.elevMaxZ = -1.5;
    this.elevY = 0;
    this.elevTargetY = 0;
    this.elevSpeed = 3.0; // m/s
    this.elevDwell = 0;
    this.elevMoving = false;
    this.elevCooldown = 0;
    this.elevBaseCarY = elevatorCar ? elevatorCar.position.y : 0;

    // Scratch objects (zero GC allocations)
    this._tempBox = new THREE.Box3();
    this._tempSeg = new THREE.Line3();
    this._triPt = new THREE.Vector3();
    this._capPt = new THREE.Vector3();
    this._delta = new THREE.Vector3();
    this._normal = new THREE.Vector3();
    this._ray = new THREE.Ray();
    this._rayOrig = new THREE.Vector3();
    this._rayDir = new THREE.Vector3();
    this._e1 = new THREE.Vector3();
    this._e2 = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
  }

  isInsideElevatorFootprint(x, z, margin = 0) {
    return (
      x >= this.elevMinX + margin &&
      x <= this.elevMaxX - margin &&
      z >= this.elevMinZ + margin &&
      z <= this.elevMaxZ - margin
    );
  }

  /**
   * Update kinematic elevator state based on player position; returns deltaY applied this tick.
   */
  updateElevator(dt, playerPos, enabled = true) {
    const prevY = this.elevY;
    if (!enabled) return 0;

    if (this.elevCooldown > 0) this.elevCooldown = Math.max(0, this.elevCooldown - dt);

    const onCar =
      this.isInsideElevatorFootprint(playerPos.x, playerPos.z, 0.1) &&
      Math.abs(playerPos.y - this.elevY) < 0.6;

    if (!this.elevMoving) {
      if (onCar && this.elevCooldown <= 0) {
        this.elevDwell += dt;
        if (this.elevDwell >= 0.4) {
          this.elevMoving = true;
          this.elevTargetY = this.elevY < 7.5 ? 15.0 : 0.0;
          this.elevDwell = 0;
        }
      } else {
        this.elevDwell = 0;
      }
    } else {
      const diff = this.elevTargetY - this.elevY;
      const step = this.elevSpeed * dt;
      if (Math.abs(diff) <= step) {
        this.elevY = this.elevTargetY;
        this.elevMoving = false;
        this.elevCooldown = 1.6;
      } else {
        this.elevY += Math.sign(diff) * step;
      }
    }

    const dy = this.elevY - prevY;
    if (this.elevatorCar) {
      this.elevatorCar.position.y = this.elevBaseCarY + this.elevY;
    }
    // Carry player smoothly with elevator platform
    if (onCar && dy !== 0) {
      playerPos.y += dy;
    }
    return dy;
  }

  resetElevator(y = 0) {
    this.elevY = y;
    this.elevTargetY = y;
    this.elevMoving = false;
    this.elevDwell = 0;
    this.elevCooldown = 0;
    if (this.elevatorCar) {
      this.elevatorCar.position.y = this.elevBaseCarY + y;
    }
  }

  /**
   * Downward raycast against static BVH + kinematic elevator platform.
   * Returns highest walkable floor Y below yStart (within maxDist), or -Infinity.
   */
  sampleFloorY(x, z, yStart, maxDist = 2.0) {
    let bestY = -Infinity;

    // 1. Check kinematic elevator platform
    if (this.isInsideElevatorFootprint(x, z, -this.radius * 0.5)) {
      if (this.elevY <= yStart + 0.05 && this.elevY >= yStart - maxDist) {
        bestY = this.elevY;
      }
    }

    // 2. Downward raycast against BVH
    this._rayOrig.set(x, yStart, z);
    this._rayDir.set(0, -1, 0);
    this._ray.set(this._rayOrig, this._rayDir);

    const minY = yStart - maxDist;
    this.bvh.shapecast({
      intersectsBounds: (box) => {
        return (
          x >= box.min.x - 0.02 && x <= box.max.x + 0.02 &&
          z >= box.min.z - 0.02 && z <= box.max.z + 0.02 &&
          box.max.y >= minY && box.min.y <= yStart + 0.05
        );
      },
      intersectsTriangle: (tri) => {
        // Compute triangle normal Y
        this._e1.subVectors(tri.b, tri.a);
        this._e2.subVectors(tri.c, tri.a);
        this._normal.crossVectors(this._e1, this._e2);
        const len = this._normal.length();
        if (len < 1e-8) return false;
        const ny = Math.abs(this._normal.y) / len;
        if (ny < this.maxSlopeCos) return false; // steeper than 45 degrees is wall, not floor

        // Barycentric XZ test
        const hit = this._ray.intersectTriangle(tri.a, tri.b, tri.c, false, this._triPt);
        const hit2 = hit || this._ray.intersectTriangle(tri.a, tri.c, tri.b, false, this._triPt);
        if (hit2) {
          const hy = this._triPt.y;
          if (hy <= yStart + 0.05 && hy >= minY && hy > bestY) {
            bestY = hy;
          }
        }
        return false;
      },
    });

    return bestY;
  }

  /**
   * Resolve capsule vs static BVH walls/ceilings/floors (1 substep).
   */
  _resolveCapsuleBVH(pos, velY) {
    const r = this.radius;
    const segBotY = pos.y + r;
    const segTopY = pos.y + this.height - r;

    this._tempSeg.start.set(pos.x, segBotY, pos.z);
    this._tempSeg.end.set(pos.x, segTopY, pos.z);

    this._tempBox.min.set(pos.x - r - 0.05, pos.y - 0.05, pos.z - r - 0.05);
    this._tempBox.max.set(pos.x + r + 0.05, pos.y + this.height + 0.05, pos.z + r + 0.05);

    let grounded = false;
    let outVelY = velY;

    this.bvh.shapecast({
      intersectsBounds: (box) => box.intersectsBox(this._tempBox),
      intersectsTriangle: (tri) => {
        const dist = tri.closestPointToSegment(this._tempSeg, this._triPt, this._capPt);
        if (dist < r) {
          const depth = r - dist;
          this._delta.subVectors(this._capPt, this._triPt);
          const dLen = this._delta.length();
          if (dLen > 1e-6) {
            this._delta.divideScalar(dLen);
          } else {
            this._e1.subVectors(tri.b, tri.a);
            this._e2.subVectors(tri.c, tri.a);
            this._delta.crossVectors(this._e1, this._e2).normalize();
          }

          // Check triangle slope
          this._e1.subVectors(tri.b, tri.a);
          this._e2.subVectors(tri.c, tri.a);
          this._normal.crossVectors(this._e1, this._e2);
          const nLen = this._normal.length();
          const ny = nLen > 1e-8 ? Math.abs(this._normal.y) / nLen : 0;

          if (ny >= this.maxSlopeCos && this._delta.y > 0.25) {
            // Walkable floor / stair slope: push vertically only so we don't slide backward on stairs
            const pushY = Math.max(depth, this._triPt.y - pos.y);
            if (pushY > 0 && pushY <= this.stepHeight + 0.25) {
              pos.y += pushY;
              if (outVelY < 0) outVelY = 0;
              grounded = true;
            }
          } else if (this._delta.y < -0.5) {
            // Ceiling push down
            pos.y += this._delta.y * depth;
          } else {
            // Wall push horizontally only (ignore tiny step lips <= stepHeight below foot + stepHeight)
            if (this._triPt.y > pos.y + this.stepHeight * 0.9) {
              const hx = this._delta.x;
              const hz = this._delta.z;
              const hLen = Math.hypot(hx, hz);
              if (hLen > 1e-5) {
                pos.x += (hx / hLen) * depth;
                pos.z += (hz / hLen) * depth;
              }
            }
          }

          // Update segment & box after resolution
          this._tempSeg.start.set(pos.x, pos.y + r, pos.z);
          this._tempSeg.end.set(pos.x, pos.y + this.height - r, pos.z);
          this._tempBox.min.set(pos.x - r - 0.05, pos.y - 0.05, pos.z - r - 0.05);
          this._tempBox.max.set(pos.x + r + 0.05, pos.y + this.height + 0.05, pos.z + r + 0.05);
        }
        return false;
      },
    });

    // Resolve elevator car kinematic floor + elevator side walls (open West at y=0, open East at y=15)
    if (this.isInsideElevatorFootprint(pos.x, pos.z, -r * 0.4)) {
      if (pos.y <= this.elevY + 0.06 && pos.y >= this.elevY - 0.45 && outVelY <= 0) {
        pos.y = this.elevY;
        outVelY = 0;
        grounded = true;
      }
    }

    return { grounded, velY: outVelY };
  }

  /**
   * Fixed 60 Hz step with 3 substeps. Mutates state { pos, velY, grounded, lastSafe }.
   */
  stepPlayer(state, moveX, moveZ, dt) {
    const substeps = 3;
    const subDt = dt / substeps;
    let grounded = false;

    for (let s = 0; s < substeps; s++) {
      // Horizontal move
      state.pos.x += moveX * subDt;
      state.pos.z += moveZ * subDt;

      // Vertical gravity
      if (!state.grounded) {
        state.velY -= this.gravity * subDt;
      }
      state.pos.y += state.velY * subDt;

      // Step-up & slope floor probe (probe from foot + stepHeight + 0.1 down to foot - groundSnap)
      const probeTop = state.pos.y + this.stepHeight + 0.12;
      const probeDist = this.stepHeight + 0.12 + (state.grounded ? this.groundSnap : 0.15);
      const floorY = this.sampleFloorY(state.pos.x, state.pos.z, probeTop, probeDist);

      if (floorY > -Infinity) {
        const dy = floorY - state.pos.y;
        if (dy >= -this.groundSnap && dy <= this.stepHeight + 0.12) {
          if (state.grounded || state.velY <= 0) {
            state.pos.y = floorY;
            state.velY = 0;
            grounded = true;
          }
        }
      }

      // Capsule BVH wall/slope/ceiling resolution
      const res = this._resolveCapsuleBVH(state.pos, state.velY);
      state.velY = res.velY;
      if (res.grounded) grounded = true;
    }

    state.grounded = grounded;
    if (grounded && state.pos.y > -10) {
      state.lastSafe.copy(state.pos);
    }

    // Respawn if somehow below y = -12
    if (state.pos.y < -12) {
      state.pos.copy(state.lastSafe);
      state.velY = 0;
      state.grounded = true;
    }
  }

  /**
   * Pull explore camera in front of walls using BVH raycast.
   */
  resolveCameraObstruction(target, desiredPos, outPos) {
    this._camDir.subVectors(desiredPos, target);
    const fullDist = this._camDir.length();
    if (fullDist < 0.01) {
      outPos.copy(desiredPos);
      return;
    }
    this._camDir.divideScalar(fullDist);
    this._ray.set(target, this._camDir);

    let closest = fullDist;
    this.bvh.shapecast({
      intersectsBounds: (box) => this._ray.intersectsBox(box),
      intersectsTriangle: (tri) => {
        const h1 = this._ray.intersectTriangle(tri.a, tri.b, tri.c, false, this._triPt);
        const h2 = h1 || this._ray.intersectTriangle(tri.a, tri.c, tri.b, false, this._triPt);
        if (h2) {
          const d = target.distanceTo(this._triPt);
          if (d > 0.35 && d < closest) closest = d;
        }
        return false;
      },
    });

    const finalDist = Math.max(0.85, closest - 0.32);
    outPos.copy(target).addScaledVector(this._camDir, finalDist);
  }
}
