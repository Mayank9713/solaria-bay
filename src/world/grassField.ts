import * as THREE from 'three';
import {
  distanceToSegment,
  getGroundHeight,
  getIslandSignedDist,
  isInInlandLake,
  ROADS,
} from './cityLayout';

/**
 * 2-Tier GPU-Instanced Golden-Amber Coastal Grass Field (CarX Street sunset meadow style):
 * - Near Hero Carpet: dense 66 × 66 fine tapering wheat-gold grass tufts (0..82m, full wind + car crush + wake!)
 * - Far Meadow Carpet: wide 56 × 56 sweeping meadow tufts (55..232m = 3× draw distance, 9× coverage area!)
 * - Only 2 draw calls total -> silky 60 FPS on phones, laptops & desktops!
 * - Exact terrain-grid bilinear height matching so tufts NEVER sink underground or float on steep hillsides!
 * - Oriented LaFerrari box footprint flattening so ZERO grass blades poke inside the hood, roof or engine bay!
 * - Matches warm golden-olive sunlit ground palette for seamless horizon transition (zero hard pop-in!).
 */
interface GrassTier {
  mesh: THREE.InstancedMesh;
  gridCols: number;
  cellSize: number;
  cellKeys: string[];
  lastCenterGx: number;
  lastCenterGz: number;
  scaleXZBase: number;
  scaleXZVar: number;
  scaleYBase: number;
  scaleYVar: number;
}

export class DynamicGrassField {
  public readonly mesh = new THREE.Group();
  private readonly matNear: THREE.ShaderMaterial;
  private readonly matFar: THREE.ShaderMaterial;
  private readonly nearTier: GrassTier;
  private readonly farTier: GrassTier;
  private readonly dummy = new THREE.Object3D();

  // Terrain mesh grid constants — MUST match SolariaCityBuilder.buildIslandTerrain exactly!
  private readonly terrW = 2200;
  private readonly terrD = 3000;
  private readonly terrSegX = 220;
  private readonly terrSegZ = 280;

  // Smoothed car wake state for natural grass rebound after car blasts past!
  private readonly prevCarVel = new THREE.Vector3();
  private smoothSpeed = 0;

  constructor() {
    const tex = this.createGoldenGrassTexture();
    // Lean 2-plane crossed geometry cuts fragment overdraw by >3× while staying dense & seamless!
    const geomNear = this.createCrossedTuftGeometry(3.85, 1.04, 2);
    const geomFar = this.createCrossedTuftGeometry(13.2, 1.22, 2);

    this.matNear = this.createGrassMaterial(tex, 0.0, 0.0, 58.0, 84.0, 0.3, true);
    this.matFar = this.createGrassMaterial(tex, 48.0, 74.0, 182.0, 236.0, 0.24, false);

    // 52×52 = 2,704 near + 38×38 = 1,444 far (3× draw distance = 236m!) -> 60 FPS friendly!
    this.nearTier = this.createTier(geomNear, this.matNear, 52, 3.05, 0.92, 0.52, 0.78, 0.52);
    this.farTier = this.createTier(geomFar, this.matFar, 38, 12.0, 0.96, 0.46, 0.80, 0.42);

    this.mesh.add(this.farTier.mesh, this.nearTier.mesh);
  }

  private createTier(
    geom: THREE.BufferGeometry,
    mat: THREE.ShaderMaterial,
    gridCols: number,
    cellSize: number,
    scaleXZBase: number,
    scaleXZVar: number,
    scaleYBase: number,
    scaleYVar: number
  ): GrassTier {
    const count = gridCols * gridCols;
    const mesh = new THREE.InstancedMesh(geom, mat, count);
    mesh.frustumCulled = false;
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    mesh.renderOrder = 1;
    return {
      mesh,
      gridCols,
      cellSize,
      cellKeys: new Array(count).fill(''),
      lastCenterGx: -99999,
      lastCenterGz: -99999,
      scaleXZBase,
      scaleXZVar,
      scaleYBase,
      scaleYVar,
    };
  }

  private createGrassMaterial(
    tex: THREE.CanvasTexture,
    inStart: number,
    inEnd: number,
    outStart: number,
    outEnd: number,
    alphaCut: number,
    isNear: boolean
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: tex },
        uTime: { value: 0 },
        uWindStrength: { value: 1.0 },
        uCarPos: { value: new THREE.Vector3(0, -100, 0) },
        uCarVel: { value: new THREE.Vector3(0, 0, 0) },
        uCarFwd: { value: new THREE.Vector2(0, -1) },
        uCarSpeed: { value: 0 },
        uPlayerCenter: { value: new THREE.Vector3(0, 0, 0) },
        uFadeInStart: { value: inStart },
        uFadeInEnd: { value: inEnd },
        uFadeOutStart: { value: outStart },
        uFadeOutEnd: { value: outEnd },
        uAlphaCut: { value: alphaCut },
        uIsNear: { value: isNear ? 1.0 : 0.0 },
        uSunColor: { value: new THREE.Color(0xffe6b8) },
        uAmbientColor: { value: new THREE.Color(0x7c8ca0) },
        uFogColor: { value: new THREE.Color(0xb8d4ea) },
        uFogDensity: { value: 0.00028 },
      },
      side: THREE.DoubleSide,
      alphaTest: alphaCut,
      transparent: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec3 uCarPos;
        uniform vec3 uCarVel;
        uniform vec2 uCarFwd;
        uniform float uCarSpeed;
        uniform vec3 uPlayerCenter;
        uniform float uFadeInStart;
        uniform float uFadeInEnd;
        uniform float uFadeOutStart;
        uniform float uFadeOutEnd;
        uniform float uIsNear;

        varying vec2 vUv;
        varying float vTip;
        varying float vSeed;
        varying float vFogDepth;
        varying vec2 vWorldXZ;

        float hash21(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          vUv = uv;
          vTip = uv.y;

          // Instance world origin
          vec4 instOrigin = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec2 wxz = instOrigin.xz;
          vSeed = hash21(floor(wxz * 0.42));

          // Smooth band fade so Near & Far tiers crossfade seamlessly to 236m (3× draw distance!)
          float distPlayer = distance(wxz, uPlayerCenter.xz);
          float fadeOut = 1.0 - smoothstep(uFadeOutStart, uFadeOutEnd, distPlayer);
          float fadeIn = uFadeInEnd > 0.5 ? smoothstep(uFadeInStart, uFadeInEnd, distPlayer) : 1.0;
          float distFade = fadeIn * fadeOut;

          vec3 localPos = position;
          float hFactor = uv.y * uv.y; // Anchor roots at ground, bend tips organically!

          // 1. Continuous ambient rolling coastal breeze waves
          float gust = sin(uTime * 1.15 + wxz.x * 0.055 + wxz.y * 0.045) * 0.5 + 0.5;
          float swayX =
            sin(uTime * (2.1 + vSeed * 0.9) + wxz.x * 0.22 + wxz.y * 0.12) * 0.20 +
            cos(uTime * 3.8 + wxz.x * 0.45) * 0.06;
          float swayZ =
            cos(uTime * (1.75 + vSeed * 0.8) + wxz.y * 0.19 - wxz.x * 0.11) * 0.17 +
            sin(uTime * 3.4 + wxz.y * 0.39) * 0.05;
          float windMul = (0.65 + gust * 0.78) * uWindStrength;
          vec3 disp = vec3(swayX, 0.0, swayZ) * windMul * hFactor;

          // 2. Smooth Tip Parting & Wake Wind (NEVER folds cards flat into diagonal X-strips!)
          if (uIsNear > 0.5) {
            vec2 relOrigin = wxz - uCarPos.xz;
            float dOrigin = length(relOrigin);
            vec2 pushDir = dOrigin > 0.001 ? relOrigin / dOrigin : vec2(1.0, 0.0);
            float partBand = 1.0 - smoothstep(1.2, 3.8, dOrigin);
            disp.xz += pushDir * partBand * 0.42 * hFactor;

            // 3. Aerodynamic Slipstream Wake Wind rippling roadside grass as car blasts past!
            if (uCarSpeed > 2.5 && dOrigin < 18.0) {
              float wakeBand = (1.0 - smoothstep(2.2, 18.0, dOrigin)) * clamp(uCarSpeed / 26.0, 0.0, 1.35);
              vec2 velDir = uCarSpeed > 0.1 ? uCarVel.xz / max(uCarSpeed, 0.1) : uCarFwd;
              float flutter = sin(uTime * 15.0 - dOrigin * 1.45 + vSeed * 6.2831);
              vec2 wakeVec = pushDir * (0.68 + 0.28 * flutter) + velDir * (0.46 + 0.22 * flutter);
              disp.xz += wakeVec * wakeBand * 0.85 * hFactor;
              localPos.y *= (1.0 - wakeBand * 0.22 * uv.y);
            }
          }

          // Smooth vertical scale fade (never snaps off in a visible hard ring!)
          localPos.y *= distFade;
          if (distFade < 0.02) {
            localPos = vec3(0.0);
          }

          vec4 worldPos = instanceMatrix * vec4(localPos, 1.0);
          worldPos.xyz += disp * distFade;
          vWorldXZ = worldPos.xz;

          vec4 mvPos = viewMatrix * worldPos;
          vFogDepth = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uAlphaCut;
        uniform float uIsNear;
        uniform vec3 uCarPos;
        uniform vec2 uCarFwd;
        uniform vec3 uSunColor;
        uniform vec3 uAmbientColor;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying vec2 vUv;
        varying float vTip;
        varying float vSeed;
        varying float vFogDepth;
        varying vec2 vWorldXZ;

        void main() {
          // Cleanly clip grass pixels inside the LaFerrari chassis footprint (zero folded X-strips!)
          if (uIsNear > 0.5) {
            vec2 rel = vWorldXZ - uCarPos.xz;
            float along = dot(rel, uCarFwd);
            vec2 rightV = vec2(-uCarFwd.y, uCarFwd.x);
            float side = dot(rel, rightV);
            vec2 boxDist = vec2(max(0.0, abs(side) - 1.08), max(0.0, abs(along) - 2.38));
            if (length(boxDist) < 0.14) discard;
          }

          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < uAlphaCut) discard;

          // Natural sunlit golden-wheat <-> warm olive meadow patch variation (Image 3!)
          vec3 patchTint = mix(vec3(0.92, 0.90, 0.62), vec3(1.22, 1.06, 0.68), vSeed);
          vec3 lit = tex.rgb * patchTint;

          // Keep sunset crimson light from crushing green into muddy brown -> lush glowing golden wheat!
          vec3 warmSun = mix(vec3(1.0, 0.93, 0.72), uSunColor, 0.38);
          vec3 light = uAmbientColor * 0.58 + warmSun * (0.64 + vTip * 0.62);
          // Warm backlit translucent wheat-tip sheen
          vec3 sss = vec3(0.24, 0.19, 0.04) * vTip * vTip;
          vec3 col = lit * light + sss;

          // Match scene exponential atmospheric fog seamlessly
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private createCrossedTuftGeometry(w: number, h: number, planeCount: number): THREE.BufferGeometry {
    const planes: THREE.BufferGeometry[] = [];
    for (let i = 0; i < planeCount; i++) {
      const ang = (i / planeCount) * Math.PI;
      const p = new THREE.PlaneGeometry(w, h, 1, 2);
      p.translate(0, h * 0.48, 0);
      p.rotateY(ang);
      planes.push(p);
    }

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

  private createGoldenGrassTexture(): THREE.CanvasTexture {
    // Realistic delicate golden-amber coastal wheat grass with slender blades & feathery seed plumes!
    // Matches Image 3 (CarX Street sunset meadow) — ZERO flat chunky yellow flower blobs!
    const w = 256;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    let seed = 445566;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Keep blades grounded tightly at y = 0 (without clipping off) while leaving soft airy gaps
    for (let i = 0; i < 185; i++) {
      const spread = (rand() - 0.5) * 2.0; // -1..1
      const edgeFade = 1 - Math.abs(spread) * 0.22;
      const baseX = w * 0.5 + spread * (w * 0.46);
      const bladeH = (86 + rand() * 165) * edgeFade;
      const bend = spread * 24 + (rand() - 0.5) * 44;
      const baseW = 2.0 + rand() * 3.1;

      const grad = ctx.createLinearGradient(baseX, h, baseX + bend, h - bladeH);
      const tone = rand();
      if (tone > 0.32) {
        // Warm golden-amber sunlit coastal wheat grass (Image 3!)
        grad.addColorStop(0.0, '#5a5020');
        grad.addColorStop(0.32, '#8b742a');
        grad.addColorStop(0.68, '#c8a238');
        grad.addColorStop(1.0, '#f4d464');
      } else {
        // Soft sage-olive depth blades
        grad.addColorStop(0.0, '#4c461d');
        grad.addColorStop(0.45, '#726928');
        grad.addColorStop(0.85, '#a89236');
        grad.addColorStop(1.0, '#d6b64e');
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - baseW * 0.5, h);
      ctx.quadraticCurveTo(
        baseX + bend * 0.35 - baseW * 0.16,
        h - bladeH * 0.58,
        baseX + bend,
        h - bladeH
      );
      ctx.quadraticCurveTo(
        baseX + bend * 0.35 + baseW * 0.16,
        h - bladeH * 0.58,
        baseX + baseW * 0.5,
        h
      );
      ctx.closePath();
      ctx.fill();

      // Delicate feathery seed plumes on ~22% of tallest blades (signature wild grass look!)
      if (bladeH > 165 && rand() < 0.22) {
        const tx = baseX + bend;
        const ty = h - bladeH;
        const dx = bend * 0.12;
        ctx.fillStyle = rand() > 0.4 ? '#ead078' : '#d2a94a';
        for (let k = 0; k < 5; k++) {
          const f = k / 5;
          ctx.beginPath();
          ctx.ellipse(tx - dx * f, ty + f * 18, 1.8 - f * 0.3, 4.2, bend * 0.008, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  /**
   * Bilinearly samples the EXACT rendered terrain triangle height (220×280 PlaneGeometry - 0.12m offset)
   * so grass tufts sit FLUSH on steep hillsides — NEVER buried underground or floating!
   */
  private sampleRenderedTerrainY(wx: number, wz: number): number {
    const stepX = this.terrW / this.terrSegX;
    const stepZ = this.terrD / this.terrSegZ;
    const gx = Math.floor((wx + this.terrW * 0.5) / stepX);
    const gz = Math.floor((wz + this.terrD * 0.5) / stepZ);
    const fx = (wx + this.terrW * 0.5) / stepX - gx;
    const fz = (wz + this.terrD * 0.5) / stepZ - gz;

    const x0 = gx * stepX - this.terrW * 0.5;
    const z0 = gz * stepZ - this.terrD * 0.5;
    const x1 = x0 + stepX;
    const z1 = z0 + stepZ;

    const h00 = getGroundHeight(x0, z0) - 0.12;
    const h10 = getGroundHeight(x1, z0) - 0.12;
    const h01 = getGroundHeight(x0, z1) - 0.12;
    const h11 = getGroundHeight(x1, z1) - 0.12;

    // Match Three.js PlaneGeometry diagonal triangle split (top-left -> bottom-right)
    if (fx + fz <= 1.0) {
      return h00 + fx * (h10 - h00) + fz * (h01 - h00);
    }
    return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
  }

  private hashCell(gx: number, gz: number): number {
    let n = (gx * 374761393 + gz * 668265263) ^ 0x5bf03635;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  private isValidGrassSpot(wx: number, wz: number, marginExtra = 0): boolean {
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
      const hw = r.width * 0.5 + 3.4 + marginExtra;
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

  private updateTier(tier: GrassTier, carX: number, carZ: number, roadExtraMargin: number): void {
    const cgx = Math.floor(carX / tier.cellSize);
    const cgz = Math.floor(carZ / tier.cellSize);
    if (cgx === tier.lastCenterGx && cgz === tier.lastCenterGz) return;
    tier.lastCenterGx = cgx;
    tier.lastCenterGz = cgz;

    const n = tier.gridCols;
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
        if (tier.cellKeys[idx] === key) continue;
        tier.cellKeys[idx] = key;
        dirty = true;

        const r1 = this.hashCell(wxCell, wzCell);
        const r2 = this.hashCell(wxCell + 17, wzCell - 31);
        const r3 = this.hashCell(wxCell - 43, wzCell + 59);
        const wx = (wxCell + 0.14 + r1 * 0.72) * tier.cellSize;
        const wz = (wzCell + 0.14 + r2 * 0.72) * tier.cellSize;

        if (!this.isValidGrassSpot(wx, wz, roadExtraMargin)) {
          this.dummy.scale.set(0, 0, 0);
          this.dummy.position.set(wx, -50, wz);
        } else {
          // Sample exact rendered terrain triangle plane -> ZERO buried tufts on steep hillsides!
          const gy = this.sampleRenderedTerrainY(wx, wz) - 0.04;
          const scXZ = tier.scaleXZBase + r3 * tier.scaleXZVar;
          const scY = tier.scaleYBase + r1 * tier.scaleYVar;
          this.dummy.position.set(wx, gy, wz);
          this.dummy.rotation.set(0, r2 * Math.PI * 2, 0);
          this.dummy.scale.set(scXZ, scY, scXZ);
        }
        this.dummy.updateMatrix();
        tier.mesh.setMatrixAt(idx, this.dummy.matrix);
      }
    }

    if (dirty) {
      tier.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public update(
    dt: number,
    timeSec: number,
    carX: number,
    carY: number,
    carZ: number,
    carVx: number,
    carVz: number,
    carHeadingRad: number,
    weather: string,
    sunColor: THREE.Color,
    ambientColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number
  ): void {
    const windStr = weather === 'rain' ? 1.85 : weather === 'overcast' ? 1.25 : 0.95;
    const instSpeed = Math.hypot(carVx, carVz);
    const lerpK = 1 - Math.exp(-5.5 * dt);
    this.prevCarVel.x += (carVx - this.prevCarVel.x) * lerpK;
    this.prevCarVel.z += (carVz - this.prevCarVel.z) * lerpK;
    this.smoothSpeed += (instSpeed - this.smoothSpeed) * lerpK;

    const sinH = Math.sin(carHeadingRad);
    const cosH = Math.cos(carHeadingRad);

    for (const mat of [this.matNear, this.matFar]) {
      mat.uniforms.uTime.value = timeSec;
      mat.uniforms.uWindStrength.value = windStr;
      mat.uniforms.uCarPos.value.set(carX, carY, carZ);
      mat.uniforms.uPlayerCenter.value.set(carX, carY, carZ);
      mat.uniforms.uCarVel.value.copy(this.prevCarVel);
      mat.uniforms.uCarFwd.value.set(sinH, cosH);
      mat.uniforms.uCarSpeed.value = this.smoothSpeed;
      mat.uniforms.uSunColor.value.copy(sunColor);
      mat.uniforms.uAmbientColor.value.copy(ambientColor);
      mat.uniforms.uFogColor.value.copy(fogColor);
      mat.uniforms.uFogDensity.value = fogDensity;
    }

    this.updateTier(this.nearTier, carX, carZ, 0.0);
    this.updateTier(this.farTier, carX, carZ, 2.5);
  }
}
