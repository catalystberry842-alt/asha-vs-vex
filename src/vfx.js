import * as THREE from 'three';

function createBlobTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(0,0,0,0.68)');
  g.addColorStop(0.65, 'rgba(0,0,0,0.32)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createSparkTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pre-allocated zero-GC VFX pools:
 * - Hit sparks (36 pooled points -> 12 per burst + 0.25s additive flash)
 * - Special shockwave rings (2 pooled rings: ASHA amber+teal, VEX toxic-green+crimson)
 * - Fighter blob shadows (2 discs)
 */
export class CombatVFX {
  constructor(scene) {
    this.scene = scene;

    // 1. Pooled hit sparks (1 Points draw call)
    this.SPARK_POOL = 36;
    this.sparkPos = new Float32Array(this.SPARK_POOL * 3);
    this.sparkCol = new Float32Array(this.SPARK_POOL * 3);
    this.sparkVel = new Float32Array(this.SPARK_POOL * 3);
    this.sparkLife = new Float32Array(this.SPARK_POOL);
    this.sparkCursor = 0;

    for (let i = 0; i < this.SPARK_POOL; i++) {
      this.sparkPos[i * 3 + 1] = -999;
      this.sparkLife[i] = 0;
    }

    this.sparkGeom = new THREE.BufferGeometry();
    this.sparkGeom.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    this.sparkGeom.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    this.sparkMat = new THREE.PointsMaterial({
      size: 0.34,
      map: createSparkTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.Points(this.sparkGeom, this.sparkMat);
    this.sparkMesh.frustumCulled = false;
    scene.add(this.sparkMesh);

    // 2. Impact flash sprite (0.25s fade)
    this.flashMat = new THREE.SpriteMaterial({
      map: createSparkTexture(),
      color: 0xffb347,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.flashSprite = new THREE.Sprite(this.flashMat);
    this.flashSprite.scale.set(1.2, 1.2, 1);
    this.flashSprite.visible = false;
    this.flashTimer = 0;
    scene.add(this.flashSprite);

    // 3. Two pooled special shockwave rings (outer + inner accent)
    this.rings = [];
    const ringGeom = new THREE.RingGeometry(0.45, 0.72, 28);
    ringGeom.rotateX(-Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffb347 : 0x3fe0c5,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeom, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.rings.push({ mesh, mat, life: 0, maxLife: 0.45, maxScale: 4.0 });
    }

    // 4. Blob shadows for ASHA & VEX
    const blobTex = createBlobTexture();
    const blobGeom = new THREE.PlaneGeometry(1.15, 1.15);
    blobGeom.rotateX(-Math.PI / 2);
    const blobMat = new THREE.MeshBasicMaterial({
      map: blobTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    this.blobAsha = new THREE.Mesh(blobGeom, blobMat);
    this.blobVex = new THREE.Mesh(blobGeom, blobMat);
    this.blobAsha.position.set(0, 0.02, 0);
    this.blobVex.position.set(39, 0.02, 0);
    scene.add(this.blobAsha, this.blobVex);

    this._c1 = new THREE.Color();
    this._c2 = new THREE.Color();
  }

  /**
   * Spawn 12 additive sparks + 0.25s impact flash.
   * ASHA: amber #ffb347 & teal #3fe0c5 | VEX: toxic green #39ff6a & crimson #e03030
   */
  spawnHitSparks(x, y, z, isVex = false, heavy = false) {
    this._c1.setHex(isVex ? 0x39ff6a : 0xffb347);
    this._c2.setHex(isVex ? 0xd92626 : 0x3fe0c5);

    const speed = heavy ? 6.2 : 4.2;
    for (let n = 0; n < 12; n++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % this.SPARK_POOL;

      const ang = (n / 12) * Math.PI * 2 + Math.random() * 0.4;
      const elev = (Math.random() - 0.25) * 1.1;
      const sp = speed * (0.55 + Math.random() * 0.65);

      this.sparkPos[idx * 3] = x;
      this.sparkPos[idx * 3 + 1] = y;
      this.sparkPos[idx * 3 + 2] = z;

      this.sparkVel[idx * 3] = Math.cos(ang) * sp;
      this.sparkVel[idx * 3 + 1] = Math.sin(elev) * sp + 1.4;
      this.sparkVel[idx * 3 + 2] = Math.sin(ang) * sp * 0.55;

      const col = n % 2 === 0 ? this._c1 : this._c2;
      this.sparkCol[idx * 3] = col.r * 1.4;
      this.sparkCol[idx * 3 + 1] = col.g * 1.4;
      this.sparkCol[idx * 3 + 2] = col.b * 1.4;
      this.sparkLife[idx] = heavy ? 0.36 : 0.26;
    }

    this.sparkGeom.attributes.position.needsUpdate = true;
    this.sparkGeom.attributes.color.needsUpdate = true;

    this.flashSprite.position.set(x, y, z);
    this.flashMat.color.setHex(isVex ? 0x39ff6a : 0xffb347);
    this.flashSprite.scale.setScalar(heavy ? 1.85 : 1.15);
    this.flashMat.opacity = 0.95;
    this.flashSprite.visible = true;
    this.flashTimer = 0.25;
  }

  /**
   * Spawn dual-ring expanding shockwave on Special attack.
   */
  spawnShockwave(x, y, z, isVex = false) {
    const cOuter = isVex ? 0x39ff6a : 0xffb347;
    const cInner = isVex ? 0xc0392b : 0x3fe0c5;
    const colors = [cOuter, cInner];
    const scales = [4.6, 3.4];

    for (let i = 0; i < 2; i++) {
      const r = this.rings[i];
      r.mesh.position.set(x, y + 0.12 + i * 0.05, z);
      r.mesh.scale.setScalar(0.35);
      r.mat.color.setHex(colors[i]);
      r.mat.opacity = 0.92;
      r.mesh.visible = true;
      r.life = r.maxLife;
      r.maxScale = scales[i];
    }
  }

  updateBlobShadows(ashaPos, vexPos, vexVisible) {
    this.blobAsha.position.set(ashaPos.x, ashaPos.y + 0.025, ashaPos.z);
    this.blobVex.visible = vexVisible;
    if (vexVisible) {
      this.blobVex.position.set(vexPos.x, vexPos.y + 0.025, vexPos.z);
    }
  }

  update(dt) {
    let anySpark = false;
    for (let i = 0; i < this.SPARK_POOL; i++) {
      if (this.sparkLife[i] > 0) {
        this.sparkLife[i] -= dt;
        if (this.sparkLife[i] <= 0) {
          this.sparkPos[i * 3 + 1] = -999;
        } else {
          this.sparkVel[i * 3 + 1] -= 9.5 * dt;
          this.sparkPos[i * 3] += this.sparkVel[i * 3] * dt;
          this.sparkPos[i * 3 + 1] += this.sparkVel[i * 3 + 1] * dt;
          this.sparkPos[i * 3 + 2] += this.sparkVel[i * 3 + 2] * dt;
        }
        anySpark = true;
      }
    }
    if (anySpark) this.sparkGeom.attributes.position.needsUpdate = true;

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.flashSprite.visible = false;
      } else {
        const t = this.flashTimer / 0.25;
        this.flashMat.opacity = t * 0.95;
        this.flashSprite.scale.multiplyScalar(1 + dt * 1.4);
      }
    }

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (r.life > 0) {
        r.life -= dt;
        if (r.life <= 0) {
          r.mesh.visible = false;
        } else {
          const p = 1 - r.life / r.maxLife;
          const sc = 0.35 + p * r.maxScale;
          r.mesh.scale.set(sc, 1, sc);
          r.mat.opacity = (1 - p) * 0.88;
        }
      }
    }
  }
}
