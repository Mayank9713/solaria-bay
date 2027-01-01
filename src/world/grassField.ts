import * as THREE from 'three';
import {
  distanceToSegment,
  getGroundHeight,
  getIslandSignedDist,
  isInInlandLake,
  ROADS,
} from './cityLayout';

/**
 * GPU-Instanced Living Golden-Green Wildflower Grass System (CarX Street style):
 * - Single InstancedMesh draw call (~5,400 crossed-blade tufts = 60 FPS on phones & laptops!)
 * - Seamless infinite wrapping carpet following the player across the entire 2.3 × 3.0 km island
 * - Multi-octave ambient coastal wind waves (roots anchored, tips sway organically!)
 * - Real-time car body bending & flattening when driving through grass
 * - Real-time aerodynamic slipstream wake wind rippling nearby roadside grass as you blast past!
 * - Zero grass on roads, shoulders, airstrips, desert sand, water, or skyscraper blocks
 */
export class DynamicGrassField {
  public readonly mesh: THREE.InstancedMesh;
  private readonly mat: THREE.ShaderMaterial;

  // Grid wraps cleanly inside a 156m × 156m carpet around the player
  private readonly gridCols = 74; // 74 × 74 = 5,476 tufts in 1 draw call!
  private readonly cellSize = 2.15;
  private readonly halfSpan: number;

  // Track wrapped cell world keys so we only recompute terrain/road mask when a tuft moves to a new cell!
  private readonly cellKeys: string[];
  private readonly dummy = new THREE.Object3D();
  private lastCenterGx = -99999;
  private lastCenterGz = -99999;

  // Smoothed car wake state for natural grass rebound after car passes!
  private readonly prevCarVel = new THREE.Vector3();
  private smoothSpeed = 0;

  constructor() {
    this.halfSpan = this.gridCols * this.cellSize * 0.5;
    const count = this.gridCols * this.gridCols;
    this.cellKeys = new Array(count).fill('');

    const tex = this.createWildflowerGrassTexture();
    const geom = this.createCrossedTuftGeometry();

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: tex },
        uTime: { value: 0 },
        uWindStrength: { value: 1.0 },
        uCarPos: { value: new THREE.Vector3(0, -100, 0) },
        uCarVel: { value: new THREE.Vector3(0, 0, 0) },
        uCarSpeed: { value: 0 },
        uPlayerCenter: { value: new THREE.Vector3(0, 0, 0) },
        uFadeStart: { value: 52.0 },
        uFadeEnd: { value: 76.0 },
        uSunColor: { value: new THREE.Color(0xfff0cf) },
        uAmbientColor: { value: new THREE.Color(0x7ca2c8) },
        uFogColor: { value: new THREE.Color(0xb8d4ea) },
        uFogDensity: { value: 0.00028 },
      },
      side: THREE.DoubleSide,
      alphaTest: 0.36,
      transparent: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uCarPos;
        uniform vec3 uCarVel;
        uniform float uCarSpeed;
        uniform vec3 uPlayerCenter;
        uniform float uFadeStart;
        uniform float uFadeEnd;

        varying vec2 vUv;
        varying float vTip;
        varying float vSeed;
        varying float vFogDepth;

        float hash21(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          vUv = uv;
          vTip = uv.y;

          // Instance world origin
          vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec2 wxz = instOrigin.xz;
          vSeed = hash21(floor(wxz * 0.65));

          // Smooth distance fade so tufts emerge seamlessly from hills (zero pop-in!)
          float distPlayer = distance(wxz, uPlayerCenter.xz);
          float distFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, distPlayer);

          vec3 localPos = position * distFade;
          float hFactor = uv.y * uv.y; // Anchor roots at ground, bend tips smoothly!

          // 1. Continuous ambient rolling coastal breeze waves
          float gust = sin(uTime * 1.15 + wxz.x * 0.08 + wxz.y * 0.06) * 0.5 + 0.5;
          float swayX =
            sin(uTime * (2.2 + vSeed * 0.8) + wxz.x * 0.28 + wxz.y * 0.14) * 0.22 +
            cos(uTime * 4.1 + wxz.x * 0.55) * 0.07;
          float swayZ =
            cos(uTime * (1.85 + vSeed * 0.7) + wxz.y * 0.24 - wxz.x * 0.12) * 0.18 +
            sin(uTime * 3.6 + wxz.y * 0.48) * 0.06;
          float windMul = (0.7 + gust * 0.75) * uWindStrength;
          vec3 disp = vec3(swayX, 0.0, swayZ) * windMul * hFactor;

          // 2. Real-time Car Body Contact Push-Down & Outward Parting
          vec2 toGrass = wxz - uCarPos.xz;
          float dCar = length(toGrass);
          vec2 pushDir = dCar > 0.001 ? toGrass / dCar : vec2(1.0, 0.0);

          // Direct tire/chassis crush under and right around the LaFerrari
          float crush = 1.0 - smoothstep(0.65, 2.95, dCar);
          disp.xz += pushDir * crush * 1.25 * hFactor;
          localPos.y *= (1.0 - crush * 0.72 * uv.y);

          // 3. Aerodynamic Slipstream / Wake Wind as car passes nearby (dist 1.8m .. 15m!)
          if (uCarSpeed > 2.5 && dCar < 16.0) {
            float wakeBand = (1.0 - smoothstep(2.0, 16.0, dCar)) * clamp(uCarSpeed / 26.0, 0.0, 1.35);
            vec2 velDir = uCarSpeed > 0.1 ? uCarVel.xz / max(uCarSpeed, 0.1) : vec2(0.0, 1.0);
            float flutter = sin(uTime * 14.0 - dCar * 1.6 + vSeed * 6.2831);
            // Push grass outward sideways AND whip forward with car slipstream + rapid flutter!
            vec2 wakeVec = pushDir * (0.68 + 0.28 * flutter) + velDir * (0.45 + 0.22 * flutter);
            disp.xz += wakeVec * wakeBand * 0.85 * hFactor;
            localPos.y *= (1.0 - wakeBand * 0.26 * uv.y);
          }

          vec4 worldPos = instanceMatrix * vec4(localPos, 1.0);
          worldPos.xyz += disp * distFade;

          vec4 mvPos = viewMatrix * worldPos;
          vFogDepth = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uSunColor;
        uniform vec3 uAmbientColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying vec2 vUv;
        varying float vTip;
        varying float vSeed;
        varying float vFogDepth;

        void main() {
          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < 0.36) discard;

          // Subtle organic patch variation (emerald meadow <-> sunlit golden wildflower!)
          vec3 patchTint = mix(vec3(0.84, 0.96, 0.72), vec3(1.12, 1.04, 0.74), vSeed);
          vec3 lit = tex.rgb * patchTint;

          // Soft root blending matching ground meadow color + sunlit golden wildflower glow at tips!
          vec3 light = uAmbientColor * 0.72 + uSunColor * (0.58 + vTip * 0.42);
          vec3 col = lit * light;

          // Match scene exponential atmospheric fog cleanly
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.InstancedMesh(geom, this.mat, count);
    this.mesh.frustumCulled = false; // Wrapping carpet around player stays always visible
    this.mesh.receiveShadow = false;
    this.mesh.castShadow = false;
    this.mesh.renderOrder = 1;
  }

  private createCrossedTuftGeometry(): THREE.BufferGeometry {
    // 3 wider fanning grass planes per tuft -> seamless continuous meadow carpet (still 12 tris/tuft, 1 draw call!)
    const planes: THREE.BufferGeometry[] = [];
    const w = 2.75;
    const h = 1.12;
    const angles = [0, Math.PI / 3, (2 * Math.PI) / 3];

    for (const ang of angles) {
      const p = new THREE.PlaneGeometry(w, h, 1, 2);
      p.translate(0, h * 0.48, 0);
      p.rotateY(ang);
      planes.push(p);
    }

    // Merge into one compact static BufferGeometry
    const posArr: number[] = [];
    const uvArr: number[] = [];
    const idxArr: number[] = [];
    let vertOffset = 0;

    for (const g of planes) {
      const pos = g.attributes.position as THREE.BufferAttribute;
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const idx = g.index!;
      for (let i = 0; i < pos.count; i++) {
        posArr.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        uvArr.push(uv.getX(i), uv.getY(i));
      }
      for (let i = 0; i < idx.count; i++) {
        idxArr.push(idx.getX(i) + vertOffset);
      }
      vertOffset += pos.count;
      g.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
    merged.setIndex(idxArr);
    return merged;
  }

  private createWildflowerGrassTexture(): THREE.CanvasTexture {
    // Rich CarX Street-inspired golden-yellow wildflower & lush green meadow tuft!
    const w = 256;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Deterministic RNG for consistent lush foliage
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Draw 78 layered fanning meadow blades with ground-matched olive roots (ZERO boxy black edges!)
    for (let i = 0; i < 78; i++) {
      const spread = (rand() - 0.5) * 2.0; // -1..1
      const edgeFade = 1 - Math.abs(spread) * 0.42; // naturally rounded clump silhouette!
      const baseX = w * 0.5 + spread * (w * 0.42);
      const bladeH = (96 + rand() * 145) * edgeFade;
      const bend = spread * 46 + (rand() - 0.5) * 64;
      const baseW = 5.5 + rand() * 6.5;

      const grad = ctx.createLinearGradient(baseX, h, baseX + bend, h - bladeH);
      const tone = rand();
      if (tone > 0.32) {
        // Warm olive-meadow roots matching terrain seamlessly -> glowing golden-yellow tips!
        grad.addColorStop(0.0, '#507224');
        grad.addColorStop(0.38, '#72942a');
        grad.addColorStop(0.76, '#c8c42e');
        grad.addColorStop(1.0, '#f2e64b');
      } else {
        // Softer sunlit meadow green depth blades
        grad.addColorStop(0.0, '#456720');
        grad.addColorStop(0.55, '#628a26');
        grad.addColorStop(1.0, '#a6ba32');
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - baseW * 0.5, h);
      ctx.quadraticCurveTo(baseX + bend * 0.35 - baseW * 0.25, h - bladeH * 0.55, baseX + bend, h - bladeH);
      ctx.quadraticCurveTo(baseX + bend * 0.35 + baseW * 0.25, h - bladeH * 0.55, baseX + baseW * 0.5, h);
      ctx.closePath();
      ctx.fill();
    }

    // Abundant sunlit golden-yellow wildflower blossoms across the rounded upper crown!
    const flowerCols = ['#f7ea3c', '#ecd62a', '#fff475', '#e4cd24', '#fae94e'];
    for (let f = 0; f < 135; f++) {
      const fx = 20 + rand() * (w - 40);
      const edgeNorm = Math.abs((fx - w * 0.5) / (w * 0.5));
      const fy = 26 + edgeNorm * 58 + rand() * 110;
      const r = 3.8 + rand() * 6.0;
      ctx.fillStyle = flowerCols[Math.floor(rand() * flowerCols.length)];
      ctx.beginPath();
      ctx.ellipse(fx, fy, r * 1.15, r * 0.85, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private hashCell(gx: number, gz: number): number {
    let n = (gx * 374761393 + gz * 668265263) ^ 0x5bf03635;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  private isValidGrassSpot(wx: number, wz: number): boolean {
    const sd = getIslandSignedDist(wx, wz);
    if (sd > -58) return false; // Stay off ocean & beach sand
    if (isInInlandLake(wx, wz) < 0.16) return false; // Stay out of Salt Lake water/shore

    const y = getGroundHeight(wx, wz);
    if (y < 0.55 || y > 92) return false; // Stay off seabed & bare rocky summit

    // Skip desert sand basin
    if (wz > -410 && wz < -95 && wx > -55 && wx < 600) return false;

    // Skip concrete Downtown blocks EXCEPT the lush Central Radial Park (-30, 670)!
    const inCentralPark = Math.abs(wx + 30) < 48 && Math.abs(wz - 670) < 48;
    if (!inCentralPark && wz > 370 && wz < 1030 && wx > -510 && wx < 420) return false;

    // Keep ALL roads, shoulders, airstrips, and runways 100% clear of grass!
    for (let i = 0; i < ROADS.length; i++) {
      const r = ROADS[i];
      const hw = r.width * 0.5 + 3.2;
      const minX = Math.min(r.x1, r.x2) - hw;
      const maxX = Math.max(r.x1, r.x2) + hw;
      if (wx < minX || wx > maxX) continue;
      const minZ = Math.min(r.z1, r.z2) - hw;
      const maxZ = Math.max(r.z1, r.z2) + hw;
      if (wz < minZ || wz > maxZ) continue;
      if (distanceToSegment(wx, wz, r.x1, r.z1, r.x2, r.z2) < hw) return false;
    }

    return true;
  }

  public update(
    dt: number,
    timeSec: number,
    carX: number,
    carY: number,
    carZ: number,
    carVx: number,
    carVz: number,
    weather: string,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ): void {
    // Update shader uniforms every frame (pure GPU, near zero CPU!)
    this.mat.uniforms.uTime.value = timeSec;
    this.mat.uniforms.uWindStrength.value = weather === 'rain' ? 1.85 : weather === 'overcast' ? 1.25 : 0.95;
    this.mat.uniforms.uCarPos.value.set(carX, carY, carZ);
    this.mat.uniforms.uPlayerCenter.value.set(carX, carY, carZ);

    // Smooth wake velocity so wind ripples linger naturally for ~0.4s after car speeds past!
    const instSpeed = Math.hypot(carVx, carVz);
    const lerpK = Math.min(1, 5.5 * dt);
    this.prevCarVel.x += (carVx - this.prevCarVel.x) * lerpK;
    this.prevCarVel.z += (carVz - this.prevCarVel.z) * lerpK;
    this.smoothSpeed += (instSpeed - this.smoothSpeed) * lerpK;

    this.mat.uniforms.uCarVel.value.copy(this.prevCarVel);
    this.mat.uniforms.uCarSpeed.value = this.smoothSpeed;
    this.mat.uniforms.uSunColor.value.copy(sunColor);
    this.mat.uniforms.uAmbientColor.value.copy(ambientColor);
    this.mat.uniforms.uFogColor.value.copy(fogColor);
    this.mat.uniforms.uFogDensity.value = fogDensity;

    // Only rebuild wrapped instance matrices when player crosses into a new grid cell!
    const cgx = Math.floor(carX / this.cellSize);
    const cgz = Math.floor(carZ / this.cellSize);
    if (cgx === this.lastCenterGx && cgz === this.lastCenterGz) return;
    this.lastCenterGx = cgx;
    this.lastCenterGz = cgz;

    const n = this.gridCols;
    const half = Math.floor(n / 2);
    let dirty = false;

    for (let iz = 0; iz < n; iz++) {
      const wzCell = cgz - half + iz;
      const slotZ = ((wzCell % n) + n) % n;
      for (let ix = 0; ix < n; ix++) {
        const wxCell = cgx - half + ix;
        const slotX = ((wxCell % n) + n) % n;
        const idx = slotZ * n + slotX;
        const key = `${wxCell},${wzCell}`;
        if (this.cellKeys[idx] === key) continue;
        this.cellKeys[idx] = key;
        dirty = true;

        const r1 = this.hashCell(wxCell, wzCell);
        const r2 = this.hashCell(wxCell + 17, wzCell - 31);
        const r3 = this.hashCell(wxCell - 43, wzCell + 59);
        const wx = (wxCell + 0.15 + r1 * 0.7) * this.cellSize;
        const wz = (wzCell + 0.15 + r2 * 0.7) * this.cellSize;

        if (!this.isValidGrassSpot(wx, wz)) {
          this.dummy.scale.set(0, 0, 0);
          this.dummy.position.set(wx, -50, wz);
        } else {
          const gy = getGroundHeight(wx, wz) - 0.12;
          const scXZ = 0.85 + r3 * 0.65;
          const scY = 0.78 + r1 * 0.68;
          this.dummy.position.set(wx, gy, wz);
          this.dummy.rotation.set(0, r2 * Math.PI * 2, 0);
          this.dummy.scale.set(scXZ, scY, scXZ);
        }
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(idx, this.dummy.matrix);
      }
    }

    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
