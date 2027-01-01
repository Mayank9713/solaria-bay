import * as THREE from 'three';
import { ProceduralTextureSet } from '../textures';
import { WeatherType } from '../types';
import {
  CityData,
  DESERT_SMOOTH_PATH,
  getGroundHeight,
  getIslandSignedDist,
  isInInlandLake,
  RING_SMOOTH_LOOP,
  ROADS,
  SPINE_SMOOTH_PATH,
} from './cityLayout';

/**
 * Upgraded natural open-world 3D environment:
 * - High-resolution sculpted island terrain with organic multi-octave biome transitions
 * - Curved-roof hangars, multi-tier setback skyscrapers with spires & glowing accents
 * - Art Deco coastal buildings with layered cornices, fins & warm facade lighting
 * - 240+ instanced layered coastal pine/cypress trees & 140+ sculpted natural boulders
 * - Crisp road ribbons with subtle gravel shoulders, runway markings & edge lights
 * - West Beach Pier with animated rotating Ferris wheel & South Harbor cargo cranes
 */
export class SolariaCityBuilder {
  public readonly group = new THREE.Group();
  public readonly roadMaterials: THREE.MeshStandardMaterial[] = [];
  public readonly nightEmissiveMats: Array<{ mat: THREE.MeshStandardMaterial; dayVal: number; nightVal: number }> = [];
  public readonly ferrisWheelRim: THREE.Group;
  public readonly yachts: Array<{ mesh: THREE.Group; baseY: number; phase: number }> = [];
  public readonly palmCrowns: Array<{ mesh: THREE.Group; phase: number }> = [];
  public readonly checkpointArch: THREE.Group;
  public readonly checkpointBeamMat: THREE.MeshBasicMaterial;
  private readonly lampBulbMat: THREE.MeshStandardMaterial;
  private readonly localStreetLight: THREE.PointLight;
  private readonly lampPositions: CityData['lampPositions'];
  private readonly helicopters: Array<{ group: THREE.Group; rotor: THREE.Mesh; radius: number; height: number; speed: number; phase: number }> = [];
  private readonly trafficLightSets: Array<{
    redNs: THREE.MeshBasicMaterial;
    yellowNs: THREE.MeshBasicMaterial;
    greenNs: THREE.MeshBasicMaterial;
    redEw: THREE.MeshBasicMaterial;
    yellowEw: THREE.MeshBasicMaterial;
    greenEw: THREE.MeshBasicMaterial;
  }> = [];
  public nsGreen = true; // Exposed for AI traffic stopping cleanly at red lights!
  public ewGreen = false;

  constructor(city: CityData, textures: ProceduralTextureSet) {
    this.lampPositions = city.lampPositions;

    // 1. High-resolution sculpted multi-biome terrain
    this.buildIslandTerrain(textures);

    // 2. Smooth asphalt roads, road shoulders & painted airport runway markings
    this.buildRoads(city, textures);

    // 3. Detailed anti-box architecture + iconic twisting/tapered/cylindrical landmark towers!
    this.buildBuildings(city, textures);
    this.buildLandmarkTowers(textures);

    // 3b. Central Radial Green Park (matching uploaded 3D island reference!) & Traffic Lights!
    this.buildCentralRadialPark(textures);
    this.buildTrafficLights();
    this.buildNeonArenaAndHelicopters();

    // 4. Organic instanced coastal pines, cypress trees & sculpted boulders/rocks (with solid physics colliders!)
    this.buildNaturalVegetationAndRocks(city);

    // 5. West Beach Pier + Animated Ferris Wheel
    this.ferrisWheelRim = this.buildWestBeachPier(textures);

    // 6. South Harbor Shipping Cranes & Cargo Ships
    this.buildHarborCranesAndShips();

    // 7. Downtown Glowing Billboards
    this.buildBillboards();

    // 8. Instanced Swaying Palm Trees, Streetlamps & Beach Umbrellas
    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff3d1,
      emissive: 0xffd27a,
      emissiveIntensity: 0.2,
      roughness: 0.2,
    });
    this.nightEmissiveMats.push({ mat: this.lampBulbMat, dayVal: 0.15, nightVal: 3.4 });
    this.buildProps(city, textures);

    this.localStreetLight = new THREE.PointLight(0xffd08a, 0, 62, 1.5);
    this.group.add(this.localStreetLight);

    // 9. Race Checkpoint Arch
    this.checkpointArch = new THREE.Group();
    this.checkpointBeamMat = new THREE.MeshBasicMaterial({
      color: 0x2de2e6,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x162230,
      emissive: 0x2de2e6,
      emissiveIntensity: 1.5,
    });
    for (const side of [-12, 12]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.3, 12, 1.3), pMat);
      p.position.set(side, 6, 0);
      this.checkpointArch.add(p);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(25.2, 1.0, 1.0), pMat);
    bar.position.set(0, 12, 0);
    this.checkpointArch.add(bar);
    const field = new THREE.Mesh(new THREE.PlaneGeometry(23, 11.2), this.checkpointBeamMat);
    field.position.set(0, 5.6, 0);
    this.checkpointArch.add(field);
    this.checkpointArch.visible = false;
    this.group.add(this.checkpointArch);
  }

  private buildIslandTerrain(textures: ProceduralTextureSet): void {
    const width = 2200;
    const depth = 3000;
    // Crisp 220 × 280 terrain mesh (matches DynamicGrassField.sampleRenderedTerrainY 1:1 — zero sunk grass or cliffs!)
    const segX = 220;
    const segZ = 280;
    const geom = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geom.rotateX(-Math.PI / 2);

    const pos = geom.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    const cDeepSand = new THREE.Color(0x8c7b52);
    const cBeach = new THREE.Color(0xdec68c);
    const cDesert = new THREE.Color(0xc9a86d);
    // Warm sunlit golden-amber & olive meadow ground matching Image 3 (CarX Street!) seamlessly behind far grass!
    const cDryGrass = new THREE.Color(0x9a7d34);
    const cLushGrass = new THREE.Color(0x695d24);
    const cRock = new THREE.Color(0x524c48);
    const cPeak = new THREE.Color(0x7c756c);
    const cUrban = new THREE.Color(0x686e76);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = getGroundHeight(x, z);
      pos.setY(i, y - 0.12);

      const sd = getIslandSignedDist(x, z);
      const lakeD = isInInlandLake(x, z);
      const noise = 0.5 + 0.5 * (Math.sin(x * 0.025 + z * 0.018) * Math.cos(z * 0.031 - x * 0.012));

      if (y < -0.25) {
        tmp.copy(cDeepSand);
      } else if (sd > -58 || (lakeD < 0.24 && lakeD > -0.1)) {
        tmp.copy(cBeach);
      } else if (z > 370 && z < 1030 && x > -510 && x < 420) {
        tmp.copy(cUrban);
      } else if (z > -410 && z < -90 && x > -60 && x < 580) {
        tmp.copy(cDesert).lerp(cDryGrass, noise * 0.3);
      } else if (y > 95) {
        tmp.copy(cRock).lerp(cPeak, Math.min(1, (y - 95) / 65));
      } else if (y > 32) {
        const t = Math.min(1, (y - 32) / 58);
        tmp.copy(cDryGrass).lerp(cRock, t);
      } else {
        tmp.copy(cLushGrass).lerp(cDryGrass, noise * 0.65);
      }

      // Natural tonal variation eliminating flat plastic look
      const macro = 0.88 + 0.22 * noise;
      colors[i * 3] = tmp.r * macro;
      colors[i * 3 + 1] = tmp.g * macro;
      colors[i * 3 + 2] = tmp.b * macro;
    }

    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      map: textures.sandMap,
    });
    const terrain = new THREE.Mesh(geom, mat);
    terrain.receiveShadow = true;
    this.group.add(terrain);
  }

  private buildRoads(city: CityData, textures: ProceduralTextureSet): void {
    const shoulderMat = new THREE.MeshStandardMaterial({
      color: 0x5c5b57,
      roughness: 0.95,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: 0,
    });
    const railMetalMat = new THREE.MeshStandardMaterial({
      color: 0xd8dee8, // Bright galvanized highway W-beam steel guardrail
      metalness: 0.5,
      roughness: 0.34,
      emissive: 0x1e242d,
      emissiveIntensity: 0.35,
      side: THREE.DoubleSide,
    });
    const railCapMat = new THREE.MeshStandardMaterial({
      color: 0xe6ebf2,
      metalness: 0.45,
      roughness: 0.32,
      emissive: 0x222833,
      emissiveIntensity: 0.25,
      side: THREE.DoubleSide,
    });
    const railPostMat = new THREE.MeshStandardMaterial({
      color: 0x4c525c,
      metalness: 0.5,
      roughness: 0.55,
    });
    const embankMat = new THREE.MeshStandardMaterial({
      color: 0x52524c, // Clean sloped earth/gravel embankment skirt beneath EVERY road edge!
      roughness: 0.96,
      side: THREE.DoubleSide,
    });
    const railPostGeo = new THREE.BoxGeometry(0.2, 1.1, 0.2);
    const railPostPositions: THREE.Matrix4[] = [];
    const railDummy = new THREE.Object3D();

    // Helper: builds a seamless, miter-joined continuous CURVED road ribbon + shoulders + embankment skirts + 3D W-beam guardrails!
    const buildContinuousCurveRoad = (
      ctrlPts: Array<[number, number, number]>,
      width: number,
      closed: boolean,
      layerBias: number,
      offsetFactor: number,
      withGuardrails: boolean
    ) => {
      // Subdivide each spline segment to ~7m spacing for silky-smooth horizontal & vertical curvature!
      const pts: Array<[number, number, number]> = [];
      const spans = closed ? ctrlPts.length : ctrlPts.length - 1;
      let totalLen = 0;
      for (let i = 0; i < spans; i++) {
        const a = ctrlPts[i];
        const b = ctrlPts[(i + 1) % ctrlPts.length];
        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
        totalLen += segLen;
        const sub = Math.max(1, Math.round(segLen / 10));
        for (let s = 0; s < sub; s++) {
          const t = s / sub;
          pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
        }
      }
      if (!closed) {
        const last = ctrlPts[ctrlPts.length - 1];
        pts.push([last[0], last[1], last[2]]);
      }

      const n = pts.length;
      const hw = width * 0.5;
      const shW = hw + 2.4;
      const railOff = hw + 1.1;

      const positions: number[] = [];
      const shPositions: number[] = [];
      const embLPos: number[] = [];
      const embRPos: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      const roadTex = textures.asphaltMap.clone();
      roadTex.needsUpdate = true;
      roadTex.repeat.set(1, Math.max(1, Math.round(totalLen / 20)));
      const roughTex = textures.asphaltRoughness.clone();
      roughTex.needsUpdate = true;
      roughTex.repeat.set(1, Math.max(1, Math.round(totalLen / 20)));

      const mat = new THREE.MeshStandardMaterial({
        map: roadTex,
        roughnessMap: roughTex,
        roughness: 0.9,
        metalness: 0.0,
        envMapIntensity: 0.18,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: offsetFactor,
        polygonOffsetUnits: offsetFactor,
      });
      this.roadMaterials.push(mat);

      // Accumulate arc-length for clean uniform lane-dash UV stretching
      const arc: number[] = [0];
      for (let i = 1; i < n; i++) {
        arc.push(arc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      }
      const closeLen = closed
        ? arc[n - 1] + Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1])
        : arc[n - 1];

      // Compute smooth averaged miter normals at every vertex so curved roads & railings NEVER crack or kink!
      const normals: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        const prev = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
        const curr = pts[i];
        const next = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
        let dx1 = curr[0] - prev[0], dz1 = curr[1] - prev[1];
        const l1 = Math.hypot(dx1, dz1) || 1;
        let dx2 = next[0] - curr[0], dz2 = next[1] - curr[1];
        const l2 = Math.hypot(dx2, dz2) || 1;
        if (i === 0 && !closed) { dx1 = dx2; dz1 = dz2; }
        if (i === n - 1 && !closed) { dx2 = dx1; dz2 = dz1; }
        const nx1 = -dz1 / l1, nz1 = dx1 / l1;
        const nx2 = -dz2 / l2, nz2 = dx2 / l2;
        let mx = nx1 + nx2, mz = nz1 + nz2;
        const ml = Math.hypot(mx, mz) || 1;
        mx /= ml; mz /= ml;
        // Clamp miter length safely so even sharp bends never flare out
        const dot = Math.max(0.55, mx * nx2 + mz * nz2);
        const scale = Math.min(1.35, 1 / dot);
        normals.push([mx * scale, mz * scale]);
      }

      const ringVerts = closed ? n + 1 : n;
      for (let i = 0; i < ringVerts; i++) {
        const k = i % n;
        const [cx, cz] = pts[k];
        const [nx, nz] = normals[k];
        const cy = Math.max(0.32, getGroundHeight(cx, cz) + layerBias + 0.14);
        const vCoord = (i === n ? closeLen : arc[k]) / Math.max(1, closeLen);

        positions.push(cx + nx * hw, cy, cz + nz * hw);
        positions.push(cx - nx * hw, cy, cz - nz * hw);
        shPositions.push(cx + nx * shW, cy - 0.05, cz + nz * shW);
        shPositions.push(cx - nx * shW, cy - 0.05, cz - nz * shW);

        // Deep -4.5m sloped embankment skirts anchor EVERY curve firmly into the hills!
        embLPos.push(cx + nx * shW, cy - 0.05, cz + nz * shW);
        embLPos.push(cx + nx * (shW + 5.2), cy - 4.5, cz + nz * (shW + 5.2));
        embRPos.push(cx - nx * shW, cy - 0.05, cz - nz * shW);
        embRPos.push(cx - nx * (shW + 5.2), cy - 4.5, cz - nz * (shW + 5.2));

        uvs.push(0, vCoord);
        uvs.push(1, vCoord);

        if (i < ringVerts - 1) {
          const base = i * 2;
          indices.push(base, base + 2, base + 1);
          indices.push(base + 1, base + 2, base + 3);
        }
      }

      for (const eArr of [embLPos, embRPos]) {
        const eGeo = new THREE.BufferGeometry();
        eGeo.setAttribute('position', new THREE.Float32BufferAttribute(eArr, 3));
        eGeo.setIndex(indices);
        eGeo.computeVertexNormals();
        this.group.add(new THREE.Mesh(eGeo, embankMat));
      }

      const shGeo = new THREE.BufferGeometry();
      shGeo.setAttribute('position', new THREE.Float32BufferAttribute(shPositions, 3));
      shGeo.setIndex(indices);
      shGeo.computeVertexNormals();
      const shMesh = new THREE.Mesh(shGeo, shoulderMat);
      shMesh.receiveShadow = true;
      this.group.add(shMesh);

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geom.setIndex(indices);
      geom.computeVertexNormals();
      const mesh = new THREE.Mesh(geom, mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);

      if (withGuardrails) {
        for (const side of [-1, 1]) {
          // 3D curved W-beam guardrail: solid front+back steel face + crisp top cap ribbon!
          const beamPos: number[] = [];
          const beamIdx: number[] = [];
          const capPos: number[] = [];
          const capIdx: number[] = [];
          let vCount = 0;
          let prevValid = false;
          const beamThick = 0.22;

          for (let i = 0; i < ringVerts; i++) {
            const k = i % n;
            const [cx, cz] = pts[k];
            const [nx, nz] = normals[k];
            const bx = cx + nx * railOff * side;
            const bz = cz + nz * railOff * side;
            const cy = Math.max(0.32, getGroundHeight(cx, cz) + layerBias + 0.14);

            // Clean openings at West Beach Pier, Downtown cross-streets & Desert Airstrip!
            const skip =
              (Math.abs(bx + 735) < 42 && Math.abs(bz - 680) < 28) ||
              (bx > -425 && bx < 355 && bz > 435 && bz < 915) ||
              (Math.abs(bz + 265) < 28 && bx > -40 && bx < 460) ||
              (Math.abs(bx + 440) < 24 && Math.abs(bz - 960) < 26);

            if (skip) {
              prevValid = false;
              continue;
            }

            const ox = bx + nx * beamThick * side;
            const oz = bz + nz * beamThick * side;

            // Inner vertical beam face (0.44m..0.88m above roadbed)
            beamPos.push(bx, cy + 0.44, bz);
            beamPos.push(bx, cy + 0.88, bz);
            // Outer top-lip cap ribbon so the rail reads thick and solid from chase camera!
            capPos.push(bx, cy + 0.88, bz);
            capPos.push(ox, cy + 0.88, oz);

            if (prevValid) {
              const b = (vCount - 1) * 2;
              beamIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
              capIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
            }

            // Grounded steel I-posts spaced smoothly every vertex (~7–8m)
            if (i < n && i % 1 === 0) {
              const postX = bx + nx * 0.12 * side;
              const postZ = bz + nz * 0.12 * side;
              railDummy.position.set(postX, cy + 0.34, postZ);
              railDummy.rotation.set(0, 0, 0);
              railDummy.scale.set(1, 1, 1);
              railDummy.updateMatrix();
              railPostPositions.push(railDummy.matrix.clone());
            }

            vCount++;
            prevValid = true;
          }

          if (beamIdx.length > 0) {
            const bGeo = new THREE.BufferGeometry();
            bGeo.setAttribute('position', new THREE.Float32BufferAttribute(beamPos, 3));
            bGeo.setIndex(beamIdx);
            bGeo.computeVertexNormals();
            this.group.add(new THREE.Mesh(bGeo, railMetalMat));

            const cGeo = new THREE.BufferGeometry();
            cGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
            cGeo.setIndex(capIdx);
            cGeo.computeVertexNormals();
            this.group.add(new THREE.Mesh(cGeo, railCapMat));
          }
        }
      }
    };

    // Build ALL 3 major winding highways as seamless continuous curved ribbons (guardrails built below from city.guardrailRuns!)
    buildContinuousCurveRoad(RING_SMOOTH_LOOP, 24, true, 0.21, -4, false);
    buildContinuousCurveRoad(SPINE_SMOOTH_PATH, 22, false, 0.2, -3.5, false);
    buildContinuousCurveRoad(DESERT_SMOOTH_PATH, 18, false, 0.18, -2.5, false);

    for (const r of ROADS) {
      // Skip segments already built seamlessly by buildContinuousCurveRoad!
      if (r.id.startsWith('ring_') || r.id.startsWith('spine_') || r.id.startsWith('desert_') && !r.id.startsWith('desert_airstrip')) {
        continue;
      }
      const dx = r.x2 - r.x1;
      const dz = r.z2 - r.z1;
      const len = Math.hypot(dx, dz);
      // Finer 8m road segments so hill crests & valleys match physics smoothly (zero disappearing car!)
      const steps = Math.max(12, Math.round(len / 8));

      const isRunway = r.id === 'airport_runway_main' || r.id === 'desert_airstrip';
      let roadTex: THREE.Texture;
      if (isRunway) {
        const rc = document.createElement('canvas');
        rc.width = 512;
        rc.height = 1024;
        const rctx = rc.getContext('2d')!;
        rctx.fillStyle = '#2a2d33';
        rctx.fillRect(0, 0, 512, 1024);
        // Subtle asphalt grain
        rctx.fillStyle = 'rgba(255,255,255,0.03)';
        for (let g = 0; g < 1600; g++) {
          rctx.fillRect((g * 73) % 512, (g * 197) % 1024, 3, 4);
        }
        // Solid white runway edge lines
        rctx.fillStyle = 'rgba(242,244,248,0.88)';
        rctx.fillRect(24, 0, 10, 1024);
        rctx.fillRect(478, 0, 10, 1024);
        // White dashed centerline (NO double yellow street stripes!)
        for (let y = 110; y < 910; y += 90) {
          rctx.fillRect(250, y, 12, 52);
        }
        // Crisp piano-key threshold bars at both ends
        for (let i = 0; i < 6; i++) {
          const x = 66 + i * 68;
          rctx.fillRect(x, 22, 34, 62);
          rctx.fillRect(x, 940, 34, 62);
        }
        roadTex = new THREE.CanvasTexture(rc);
        roadTex.colorSpace = THREE.SRGBColorSpace;
        roadTex.anisotropy = 4;
      } else {
        roadTex = textures.asphaltMap.clone();
        roadTex.needsUpdate = true;
        roadTex.repeat.set(1, Math.max(1, Math.round(len / 20)));
      }
      const roughTex = textures.asphaltRoughness.clone();
      roughTex.needsUpdate = true;
      roughTex.repeat.set(1, isRunway ? 4 : Math.max(1, Math.round(len / 20)));

      // Eliminate intersection Z-fighting by subtly layering EW < NS < Highway!
      const isEW = Math.abs(dx) > Math.abs(dz);
      const layerBias = r.isHighway ? 0.21 : isEW ? 0.16 : 0.19;
      const offsetFactor = r.isHighway ? -4 : isEW ? -2 : -3;

      const mat = new THREE.MeshStandardMaterial({
        map: roadTex,
        roughnessMap: roughTex,
        roughness: 0.9,
        metalness: 0.0,
        envMapIntensity: 0.18, // Matte charcoal asphalt — zero blue sky glare!
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: offsetFactor,
        polygonOffsetUnits: offsetFactor,
      });
      this.roadMaterials.push(mat);

      const positions: number[] = [];
      const shPositions: number[] = [];
      const embLPos: number[] = [];
      const embRPos: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      const nx = -dz / len;
      const nz = dx / len;
      const hw = r.width * 0.5;
      const shW = hw + 2.4;

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = r.x1 + dx * t;
        const cz = r.z1 + dz * t;
        // Cleanly elevate ALL roads (+0.30..+0.35m) above terrain so grass NEVER pokes through ANY lane!
        const cy = Math.max(0.32, getGroundHeight(cx, cz) + layerBias + 0.14);

        positions.push(cx + nx * hw, cy, cz + nz * hw);
        positions.push(cx - nx * hw, cy, cz - nz * hw);
        shPositions.push(cx + nx * shW, cy - 0.05, cz + nz * shW);
        shPositions.push(cx - nx * shW, cy - 0.05, cz - nz * shW);

        // Continuous sloped embankment skirts seal BOTH road edges straight into the ground everywhere!
        embLPos.push(cx + nx * shW, cy - 0.05, cz + nz * shW);
        embLPos.push(cx + nx * (shW + 3.2), cy - 3.2, cz + nz * (shW + 3.2));
        embRPos.push(cx - nx * shW, cy - 0.05, cz - nz * shW);
        embRPos.push(cx - nx * (shW + 3.2), cy - 3.2, cz - nz * (shW + 3.2));

        uvs.push(0, t);
        uvs.push(1, t);

        if (i < steps) {
          const base = i * 2;
          indices.push(base, base + 2, base + 1);
          indices.push(base + 1, base + 2, base + 3);
        }
      }

      // Add embankment skirt meshes sealing the roadbed cleanly into EVERY hill & valley
      for (const eArr of [embLPos, embRPos]) {
        const eGeo = new THREE.BufferGeometry();
        eGeo.setAttribute('position', new THREE.Float32BufferAttribute(eArr, 3));
        eGeo.setIndex(indices);
        eGeo.computeVertexNormals();
        this.group.add(new THREE.Mesh(eGeo, embankMat));
      }

      // Guardrails for harbor piers & highways are rendered centrally below from city.guardrailRuns!

      const shGeo = new THREE.BufferGeometry();
      shGeo.setAttribute('position', new THREE.Float32BufferAttribute(shPositions, 3));
      shGeo.setIndex(indices);
      shGeo.computeVertexNormals();
      const shMesh = new THREE.Mesh(shGeo, shoulderMat);
      shMesh.receiveShadow = true;
      this.group.add(shMesh);

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geom.setIndex(indices);
      geom.computeVertexNormals();
      const mesh = new THREE.Mesh(geom, mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);

      // Runway edge marker lights along main Airport runway!
      if (r.id === 'airport_runway_main') {
        const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffe49e });
        for (let i = 1; i < 16; i++) {
          const t = i / 16;
          for (const side of [-1, 1]) {
            const lx = r.x1 + dx * t + nx * (hw + 0.8) * side;
            const lz = r.z1 + dz * t + nz * (hw + 0.8) * side;
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 6, 6), edgeMat);
            bulb.position.set(lx, Math.max(0.5, getGroundHeight(lx, lz) + 0.6), lz);
            this.group.add(bulb);
          }
        }
      }
    }

    // Build ALL 3D guardrails strictly from city.guardrailRuns (1:1 match with solid physics barrier walls!)
    const beamThick = 0.22;
    for (const run of city.guardrailRuns) {
      if (run.length < 2) continue;
      const beamPos: number[] = [];
      const capPos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i < run.length; i++) {
        const v = run[i];
        const ox = v.x + v.nx * beamThick * v.side;
        const oz = v.z + v.nz * beamThick * v.side;
        beamPos.push(v.x, v.y + 0.44, v.z);
        beamPos.push(v.x, v.y + 0.88, v.z);
        capPos.push(v.x, v.y + 0.88, v.z);
        capPos.push(ox, v.y + 0.88, oz);
        if (i > 0) {
          const b = (i - 1) * 2;
          idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
        // Grounded steel I-post
        railDummy.position.set(v.x + v.nx * 0.12 * v.side, v.y + 0.34, v.z + v.nz * 0.12 * v.side);
        railDummy.rotation.set(0, 0, 0);
        railDummy.scale.set(1, 1, 1);
        railDummy.updateMatrix();
        railPostPositions.push(railDummy.matrix.clone());
      }
      const bGeo = new THREE.BufferGeometry();
      bGeo.setAttribute('position', new THREE.Float32BufferAttribute(beamPos, 3));
      bGeo.setIndex(idx);
      bGeo.computeVertexNormals();
      this.group.add(new THREE.Mesh(bGeo, railMetalMat));

      const cGeo = new THREE.BufferGeometry();
      cGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
      cGeo.setIndex(idx);
      cGeo.computeVertexNormals();
      this.group.add(new THREE.Mesh(cGeo, railCapMat));
    }

    // Batch all guardrail support posts into 1 ultra-fast InstancedMesh draw call!
    if (railPostPositions.length > 0) {
      const postInst = new THREE.InstancedMesh(railPostGeo, railPostMat, railPostPositions.length);
      railPostPositions.forEach((m, i) => postInst.setMatrixAt(i, m));
      this.group.add(postInst);
    }
  }

  private buildBuildings(city: CityData, textures: ProceduralTextureSet): void {
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x383e46, roughness: 0.85 });
    const podiumMat = new THREE.MeshStandardMaterial({ color: 0x26313d, roughness: 0.45, metalness: 0.25 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd4, metalness: 0.72, roughness: 0.35 });

    const glassMats = textures.skyscraperGlass.map((map, i) => {
      const m = new THREE.MeshStandardMaterial({
        map,
        emissiveMap: textures.skyscraperEmissive[i],
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.15,
        metalness: 0.68,
        roughness: 0.16,
        envMapIntensity: 1.35,
      });
      this.nightEmissiveMats.push({ mat: m, dayVal: 0.08, nightVal: 1.4 });
      return m;
    });

    const decoMats = textures.artDecoFacade.map((map, i) => {
      const m = new THREE.MeshStandardMaterial({
        map,
        emissiveMap: textures.artDecoEmissive[i],
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.12,
        roughness: 0.56,
      });
      this.nightEmissiveMats.push({ mat: m, dayVal: 0.12, nightVal: 1.25 });
      return m;
    });

    city.buildings.forEach((b, idx) => {
      const g = new THREE.Group();
      const baseY = Math.max(0, getGroundHeight(b.x, b.z));
      g.position.set(b.x, baseY, b.z);
      g.rotation.y = b.rotY;

      if (b.style === 'skyscraper' || b.style === 'tower') {
        const mat = glassMats[idx % glassMats.length];

        // Ground-floor podium lobby with subtle overhang
        const podH = Math.min(9.5, b.h * 0.12);
        const podium = new THREE.Mesh(new THREE.BoxGeometry(b.w + 3.0, podH, b.d + 3.0), podiumMat);
        podium.position.y = podH * 0.5;
        podium.castShadow = false;
        podium.receiveShadow = true;
        g.add(podium);

        // Main glass tower shaft
        const shaftH = b.h * 0.72;
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(b.w, shaftH, b.d), mat);
        shaft.position.y = podH + shaftH * 0.5;
        shaft.castShadow = b.h > 85; // Only tallest hero skyscrapers cast shadows (huge FPS boost!)
        shaft.receiveShadow = true;
        g.add(shaft);

        // Architectural setback upper tier (eliminates boxy single-cube silhouettes!)
        const tierH = b.h * 0.22;
        const upper = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.74, tierH, b.d * 0.74), mat);
        upper.position.y = podH + shaftH + tierH * 0.5;
        upper.castShadow = false;
        g.add(upper);

        // Glowing crown ring & rooftop mechanical penthouse + spire on tallest towers
        const crownMat = new THREE.MeshStandardMaterial({
          color: b.accentHex,
          emissive: b.accentHex,
          emissiveIntensity: 0.35,
        });
        this.nightEmissiveMats.push({ mat: crownMat, dayVal: 0.18, nightVal: 2.5 });
        const trim = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.76, 0.9, b.d * 0.76), crownMat);
        trim.position.y = podH + shaftH + tierH - 0.3;
        g.add(trim);

        const cap = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.42, 4.2, b.d * 0.42), roofMat);
        cap.position.y = podH + shaftH + tierH + 2.1;
        g.add(cap);

        if (b.h > 110) {
          const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.8, 22, 8), steelMat);
          spire.position.y = podH + shaftH + tierH + 14;
          g.add(spire);
        } else if (idx % 3 === 0) {
          // Corner vertical facade fins
          for (const sx of [-b.w * 0.51, b.w * 0.51]) {
            const fin = new THREE.Mesh(new THREE.BoxGeometry(0.5, shaftH, 1.4), steelMat);
            fin.position.set(sx, podH + shaftH * 0.5, 0);
            g.add(fin);
          }
        }
      } else if (b.style === 'art_deco' || b.style === 'hotel') {
        const mat = decoMats[idx % decoMats.length];
        const main = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), mat);
        main.position.y = b.h * 0.5;
        main.castShadow = false;
        main.receiveShadow = true;
        g.add(main);

        // Stepped double cornice Art Deco crown
        const step1 = new THREE.Mesh(
          new THREE.BoxGeometry(b.w * 0.72, 4.2, b.d * 0.72),
          new THREE.MeshStandardMaterial({ color: b.colorHex, roughness: 0.55 })
        );
        step1.position.y = b.h + 2.1;
        g.add(step1);
        const step2 = new THREE.Mesh(
          new THREE.BoxGeometry(b.w * 0.42, 3.6, b.d * 0.42),
          new THREE.MeshStandardMaterial({ color: b.colorHex, roughness: 0.55 })
        );
        step2.position.y = b.h + 6.0;
        g.add(step2);

        const awning = new THREE.Mesh(
          new THREE.BoxGeometry(b.w + 0.6, 0.5, b.d + 0.6),
          new THREE.MeshStandardMaterial({ color: 0x2c343e, roughness: 0.5, metalness: 0.3 })
        );
        awning.position.y = 4.6;
        g.add(awning);
      } else {
        // Curved barrel-vault airport hangars & harbor structures!
        const wallH = b.h * 0.58;
        const base = new THREE.Mesh(
          new THREE.BoxGeometry(b.w, wallH, b.d),
          new THREE.MeshStandardMaterial({ color: b.colorHex, roughness: 0.68 })
        );
        base.position.y = wallH * 0.5;
        base.castShadow = false;
        base.receiveShadow = true;
        g.add(base);

        const archGeo = new THREE.CylinderGeometry(b.d * 0.5, b.d * 0.5, b.w + 0.4, 14, 1, false, 0, Math.PI);
        archGeo.rotateZ(Math.PI / 2);
        const arch = new THREE.Mesh(
          archGeo,
          new THREE.MeshStandardMaterial({ color: 0xbac2cb, metalness: 0.45, roughness: 0.42 })
        );
        arch.position.y = wallH;
        arch.scale.set(1, 0.55, 1);
        arch.castShadow = false;
        g.add(arch);

        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(b.w + 0.3, 0.8, b.d + 0.3),
          new THREE.MeshStandardMaterial({ color: b.accentHex, roughness: 0.35 })
        );
        stripe.position.y = wallH - 0.6;
        g.add(stripe);
      }

      this.group.add(g);
    });
  }

  private createTreeFoliageTexture(kind: 'pine' | 'broadleaf'): THREE.CanvasTexture {
    const w = 256;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    let seed = kind === 'pine' ? 314159 : 271828;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    if (kind === 'pine') {
      // Feathered irregular drooping coastal pine boughs (ZERO cartoon cone look!)
      ctx.strokeStyle = '#3c2e20';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h);
      ctx.lineTo(w * 0.5, 22);
      ctx.stroke();

      const palette = ['#21331a', '#2b4220', '#385124', '#4a5c24', '#5c6626'];
      for (let tier = 0; tier < 14; tier++) {
        const t = tier / 13; // 0 = top, 1 = bottom
        const cy = 22 + t * 204;
        const spread = 14 + t * 98 + (rand() - 0.5) * 18;
        const branches = 5 + Math.floor(t * 7);
        for (let b = 0; b < branches; b++) {
          const ang = (rand() - 0.5) * 2.0; // -1..1
          const bx = w * 0.5 + ang * spread;
          const by = cy + Math.abs(ang) * (8 + t * 14) + (rand() - 0.5) * 12;
          const rx = 10 + rand() * 16;
          const ry = 4.5 + rand() * 6.5;
          ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
          ctx.beginPath();
          ctx.ellipse(bx, by, rx, ry, ang * 0.35 + (rand() - 0.5) * 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Fine individual needle sprigs around outer edges for airy realistic silhouette!
      for (let i = 0; i < 160; i++) {
        const t = rand();
        const cy = 24 + t * 202;
        const maxR = 14 + t * 96;
        const side = rand() > 0.5 ? 1 : -1;
        const sx = w * 0.5 + side * (maxR * (0.4 + rand() * 0.72));
        const sy = cy + (rand() - 0.5) * 18;
        ctx.fillStyle = rand() > 0.35 ? '#4c5e28' : '#2a3d1c';
        ctx.beginPath();
        ctx.ellipse(sx, sy, 2.2 + rand() * 3.5, 6.5 + rand() * 5, (rand() - 0.5) * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Airy realistic golden-olive autumn deciduous broadleaf canopy (Image 3 style!)
      // Subtle internal branching twigs
      ctx.strokeStyle = '#473625';
      ctx.lineCap = 'round';
      for (let b = 0; b < 7; b++) {
        const ang = -Math.PI * 0.5 + (b - 3) * 0.28 + (rand() - 0.5) * 0.14;
        const len = 72 + rand() * 68;
        ctx.lineWidth = 4.5 - rand() * 1.5;
        ctx.beginPath();
        ctx.moveTo(w * 0.5, h - 18);
        ctx.quadraticCurveTo(
          w * 0.5 + Math.cos(ang) * len * 0.45,
          h - 18 + Math.sin(ang) * len * 0.55,
          w * 0.5 + Math.cos(ang) * len,
          h - 18 + Math.sin(ang) * len
        );
        ctx.stroke();
      }

      // Hundreds of tiny layered sunlit golden-olive / warm green leaves with airy sky gaps!
      const leafCols = ['#4d5422', '#646626', '#7b752a', '#96822f', '#ae8f34', '#3d481e'];
      for (let i = 0; i < 420; i++) {
        const a = rand() * Math.PI * 2;
        const r = Math.pow(rand(), 0.62);
        const cx = w * 0.5 + Math.cos(a) * r * 106;
        const cy = h * 0.46 + Math.sin(a) * r * 92;
        // Skip occasional small patches for realistic sunlit transparency gaps
        if (Math.hypot(cx - w * 0.5, cy - h * 0.46) > 108) continue;
        const rw = 4.5 + rand() * 7.2;
        const rh = 3.2 + rand() * 5.2;
        ctx.fillStyle = leafCols[Math.floor(rand() * leafCols.length)];
        ctx.beginPath();
        ctx.ellipse(cx, cy, rw, rh, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private buildCrossedCardGeometry(w: number, h: number, count: number): THREE.BufferGeometry {
    const planes: THREE.BufferGeometry[] = [];
    for (let i = 0; i < count; i++) {
      const p = new THREE.PlaneGeometry(w, h, 1, 1);
      p.translate(0, h * 0.5, 0);
      p.rotateY((i / count) * Math.PI);
      planes.push(p);
    }
    const posArr: number[] = [];
    const uvArr: number[] = [];
    const idxArr: number[] = [];
    let offset = 0;
    for (const g of planes) {
      const pos = g.attributes.position as THREE.BufferAttribute;
      const uv = g.attributes.uv as THREE.BufferAttribute;
      const idx = g.index!;
      for (let i = 0; i < pos.count; i++) {
        posArr.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        uvArr.push(uv.getX(i), uv.getY(i));
      }
      for (let i = 0; i < idx.count; i++) idxArr.push(idx.getX(i) + offset);
      offset += pos.count;
      g.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvArr, 2));
    merged.setIndex(idxArr);
    merged.computeVertexNormals();
    return merged;
  }

  private buildNaturalVegetationAndRocks(city: CityData): void {
    // Seeded placement for 380+ realistic alpha-cutout pines & broadleaf trees + safely cleared rocky outcrops!
    let s = 918273;
    const rng = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };

    const treeCoords: Array<[number, number, number]> = [];
    for (let i = 0; i < 1100 && treeCoords.length < 380; i++) {
      const x = (rng() - 0.5) * 1650;
      const z = (rng() - 0.5) * 2350;
      const y = getGroundHeight(x, z);
      const sd = getIslandSignedDist(x, z);
      if (sd > -75 || y < 1.8 || y > 86) continue;
      if (z > 350 && x > -520 && x < 440) continue;
      if (z > -410 && z < -110 && x > -50 && x < 540) continue;
      if (isInInlandLake(x, z) < 0.25) continue;

      let nearRoad = false;
      for (const r of ROADS) {
        const dx = r.x2 - r.x1, dz = r.z2 - r.z1;
        const lenSq = dx * dx + dz * dz;
        const t = Math.max(0, Math.min(1, ((x - r.x1) * dx + (z - r.z1) * dz) / lenSq));
        if (Math.hypot(x - (r.x1 + t * dx), z - (r.z1 + t * dz)) < r.width * 0.5 + 16) {
          nearRoad = true;
          break;
        }
      }
      if (!nearRoad) treeCoords.push([x, z, 0.9 + rng() * 0.95]);
    }

    const pineCoords = treeCoords.filter((_, i) => i % 2 === 0);
    const broadCoords = treeCoords.filter((_, i) => i % 2 === 1);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3826, roughness: 0.94 });
    const pineCardMat = new THREE.MeshStandardMaterial({
      map: this.createTreeFoliageTexture('pine'),
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.9,
      metalness: 0.0,
    });
    const broadCardMat = new THREE.MeshStandardMaterial({
      map: this.createTreeFoliageTexture('broadleaf'),
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
    });

    const dummy = new THREE.Object3D();

    // Realistic feathered coastal conifer pines (3 crossed foliage planes + slender bark trunk — ZERO toy cones!)
    const pTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.42, 9.2, 6), trunkMat, pineCoords.length);
    const pFoliage = new THREE.InstancedMesh(this.buildCrossedCardGeometry(11.5, 18.0, 3), pineCardMat, pineCoords.length);
    pineCoords.forEach(([x, z, sc], i) => {
      const y = getGroundHeight(x, z) - 0.35;
      const ry = rng() * Math.PI * 2;
      dummy.rotation.set(0, ry, 0);
      dummy.scale.setScalar(sc);
      dummy.position.set(x, y + 4.4 * sc, z); dummy.updateMatrix(); pTrunk.setMatrixAt(i, dummy.matrix);
      dummy.position.set(x, y + 2.4 * sc, z); dummy.updateMatrix(); pFoliage.setMatrixAt(i, dummy.matrix);
    });
    this.group.add(pTrunk, pFoliage);

    // Realistic airy golden-olive deciduous broadleaf trees (3 crossed leaf-cluster planes + tapered trunk — ZERO spheres!)
    const bTrunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.48, 6.4, 6), trunkMat, broadCoords.length);
    const bFoliage = new THREE.InstancedMesh(this.buildCrossedCardGeometry(12.2, 11.4, 3), broadCardMat, broadCoords.length);
    broadCoords.forEach(([x, z, sc], i) => {
      const y = getGroundHeight(x, z) - 0.35;
      const ry = rng() * Math.PI * 2;
      dummy.rotation.set(0, ry, 0);
      dummy.scale.setScalar(sc);
      dummy.position.set(x, y + 3.0 * sc, z); dummy.updateMatrix(); bTrunk.setMatrixAt(i, dummy.matrix);
      dummy.scale.set(sc * (0.95 + rng() * 0.25), sc * (0.9 + rng() * 0.3), sc * (0.95 + rng() * 0.25));
      dummy.position.set(x, y + 4.2 * sc, z); dummy.updateMatrix(); bFoliage.setMatrixAt(i, dummy.matrix);
    });
    this.group.add(bTrunk, bFoliage);

    // 130 Rugged Displaced Natural Boulders — strictly cleared from ALL roads & guardrails (r*1.5 margin)!
    const rockCoords: Array<[number, number, number, number]> = [];
    for (let i = 0; i < 650 && rockCoords.length < 130; i++) {
      const x = (rng() - 0.5) * 1650;
      const z = (rng() - 0.5) * 2350;
      const y = getGroundHeight(x, z);
      const sc = 2.0 + rng() * 5.2;
      if (getIslandSignedDist(x, z) > -26 || y < 0.8) continue;
      if (z > 360 && x > -510 && x < 430) continue;
      let nearRoad = false;
      for (const r of ROADS) {
        const dx = r.x2 - r.x1, dz = r.z2 - r.z1;
        const t = Math.max(0, Math.min(1, ((x - r.x1) * dx + (z - r.z1) * dz) / (dx * dx + dz * dz)));
        if (Math.hypot(x - (r.x1 + t * dx), z - (r.z1 + t * dz)) < r.width * 0.5 + 16 + sc * 1.65) {
          nearRoad = true;
          break;
        }
      }
      if (!nearRoad) rockCoords.push([x, z, sc, rng() * Math.PI]);
    }

    // Displace boulder vertices organically so they look like weathered coastal granite instead of smooth blobs!
    const rockGeo = new THREE.DodecahedronGeometry(1, 2);
    const rPos = rockGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const vx = rPos.getX(i), vy = rPos.getY(i), vz = rPos.getZ(i);
      const n = 0.84 + 0.16 * Math.sin(vx * 3.1 + vy * 2.4) * Math.cos(vz * 2.7 - vx * 1.9);
      rPos.setXYZ(i, vx * n, vy * (n * 0.82), vz * n);
    }
    rockGeo.computeVertexNormals();
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x625a52, roughness: 0.96, metalness: 0.04 });
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCoords.length);
    rockCoords.forEach(([x, z, sc, ry], i) => {
      const y = getGroundHeight(x, z);
      dummy.position.set(x, y - sc * 0.05, z);
      dummy.rotation.set(rng() * 0.4, ry, rng() * 0.4);
      dummy.scale.set(sc * 1.32, sc * 0.68, sc * 1.08);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);

      // Exact solid physics collider matching the displaced, rotated boulder (tight fit, zero phantom force field!)
      const rx = sc * 1.32 * 0.84;
      const rz = sc * 1.08 * 0.84;
      const cosR = Math.abs(Math.cos(ry));
      const sinR = Math.abs(Math.sin(ry));
      const hw = (cosR * rx + sinR * rz) * 0.86;
      const hd = (sinR * rx + cosR * rz) * 0.86;
      city.colliders.push({
        x,
        z,
        hw,
        hd,
        h: sc * 0.85 + 2.0,
        yBase: y - 1.5,
        kind: 'prop',
      });
    });
    this.group.add(rockInst);
  }

  private buildWestBeachPier(textures: ProceduralTextureSet): THREE.Group {
    const deckMat = new THREE.MeshStandardMaterial({ map: textures.woodDeckMap, roughness: 0.85 });
    const pilingMat = new THREE.MeshStandardMaterial({ color: 0x4f3f30, roughness: 0.92 });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(220, 1.2, 26), deckMat);
    deck.position.set(-850, 2.2, 680);
    deck.receiveShadow = true;
    deck.castShadow = true;
    this.group.add(deck);

    for (let x = -760; x >= -950; x -= 26) {
      for (const z of [669, 691]) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.7, 10, 8), pilingMat);
        pile.position.set(x, -2.5, z);
        this.group.add(pile);
      }
    }

    const wheelGroup = new THREE.Group();
    wheelGroup.position.set(-905, 22, 680);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.35 });
    for (const side of [-4.4, 4.4]) {
      const legA = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 23, 8), frameMat);
      legA.position.set(-5.5, -10, side);
      legA.rotation.z = -0.32;
      wheelGroup.add(legA);
      const legB = legA.clone();
      legB.position.set(5.5, -10, side);
      legB.rotation.z = 0.32;
      wheelGroup.add(legB);
    }
    const rim = new THREE.Group();
    const neonMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff6b9d,
      emissiveIntensity: 0.85,
    });
    this.nightEmissiveMats.push({ mat: neonMat, dayVal: 0.35, nightVal: 3.0 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(14.5, 0.5, 10, 32), neonMat);
    ring.rotation.y = Math.PI / 2;
    rim.add(ring);
    const cols = [0xff6b9d, 0xffd166, 0x2de2e6, 0xa78bfa];
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 29, 6), frameMat);
      spoke.rotation.x = ang;
      rim.add(spoke);
      const pod = new THREE.Mesh(
        new THREE.BoxGeometry(2.4, 2.0, 2.0),
        new THREE.MeshStandardMaterial({ color: cols[i % cols.length], roughness: 0.35 })
      );
      pod.position.set(0, Math.sin(ang) * 14.5, Math.cos(ang) * 14.5);
      rim.add(pod);
    }
    wheelGroup.add(rim);
    this.group.add(wheelGroup);
    return rim;
  }

  private buildHarborCranesAndShips(): void {
    const craneMat = new THREE.MeshStandardMaterial({ color: 0x1d4e89, roughness: 0.5, metalness: 0.4 });
    const containerCols = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d];

    for (let i = 0; i < 4; i++) {
      const cx = -30 + i * 75;
      const cz = 1235;
      const crane = new THREE.Group();
      crane.position.set(cx, 0, cz);
      const leg1 = new THREE.Mesh(new THREE.BoxGeometry(2.2, 34, 2.2), craneMat);
      leg1.position.set(-5, 17, 0);
      const leg2 = leg1.clone();
      leg2.position.set(5, 17, 0);
      const boom = new THREE.Mesh(new THREE.BoxGeometry(14, 2.4, 42), craneMat);
      boom.position.set(0, 32, 12);
      crane.add(leg1, leg2, boom);
      this.group.add(crane);

      for (let s = 0; s < 3; s++) {
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(4, 3.2, 12),
          new THREE.MeshStandardMaterial({ color: containerCols[(i + s) % containerCols.length], roughness: 0.72 })
        );
        box.position.set(cx - 12 + s * 6, 1.6, 1185);
        this.group.add(box);
      }

      const ship = new THREE.Group();
      ship.position.set(cx, 0.2, 1315);
      ship.rotation.y = Math.PI * 0.5;
      const hull = new THREE.Mesh(
        new THREE.BoxGeometry(12, 5.5, 48),
        new THREE.MeshStandardMaterial({ color: 0x1e2c3a, roughness: 0.6 })
      );
      hull.position.y = 2.0;
      const bridge = new THREE.Mesh(
        new THREE.BoxGeometry(10, 9, 9),
        new THREE.MeshStandardMaterial({ color: 0xf0eee8, roughness: 0.4 })
      );
      bridge.position.set(0, 8, -16);
      ship.add(hull, bridge);
      this.group.add(ship);
      this.yachts.push({ mesh: ship, baseY: 0.2, phase: i * 1.3 });
    }
  }

  private buildBillboards(): void {
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x272d36, metalness: 0.72, roughness: 0.4 });
    const labels = [
      { x: -100, z: 540, y: 24, ry: 0, bg: '#0c1d33', accent: '#2de2e6', text: 'WEST BEACH', sub: 'PIER & SKYLINE' },
      { x: 110, z: 740, y: 24, ry: -Math.PI * 0.5, bg: '#20102a', accent: '#ff6b9d', text: 'HY-KERS', sub: '950 HP HYBRID' },
    ];
    for (const b of labels) {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 192;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = b.bg;
      ctx.fillRect(0, 0, 512, 192);
      ctx.strokeStyle = b.accent;
      ctx.lineWidth = 10;
      ctx.strokeRect(8, 8, 496, 176);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 62px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(b.text, 256, 102);
      ctx.fillStyle = b.accent;
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText(b.sub, 256, 148);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.35,
        side: THREE.DoubleSide,
      });
      this.nightEmissiveMats.push({ mat, dayVal: 0.22, nightVal: 1.25 });

      const g = new THREE.Group();
      g.position.set(b.x, 0.65, b.z);
      g.rotation.y = b.ry;

      // Grounded steel overhead gantry support poles (zero floating signs!)
      const frame = new THREE.Mesh(new THREE.BoxGeometry(27, 10.5, 0.8), steelMat);
      frame.position.y = b.y;
      g.add(frame);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(26, 9.6), mat);
      board.position.set(0, b.y, 0.48);
      g.add(board);
      const boardBack = board.clone();
      boardBack.position.set(0, b.y, -0.48);
      boardBack.rotation.y = Math.PI;
      g.add(boardBack);

      for (const sx of [-12.2, 12.2]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.58, b.y + 4, 8), steelMat);
        leg.position.set(sx, (b.y + 4) * 0.5, 0);
        leg.castShadow = true;
        g.add(leg);
      }
      this.group.add(g);
    }
  }

  private buildProps(city: CityData, textures: ProceduralTextureSet): void {
    const trunkMat = new THREE.MeshStandardMaterial({ map: textures.palmBarkMap, roughness: 0.9 });
    const frondMat = new THREE.MeshStandardMaterial({
      map: textures.palmFrondMap,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.65,
    });
    const frondGeo = new THREE.PlaneGeometry(4.8, 2.2, 4, 1);
    const fPos = frondGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < fPos.count; i++) {
      const t = (fPos.getX(i) + 2.4) / 4.8;
      fPos.setY(i, fPos.getY(i) - t * t * 0.65);
    }
    frondGeo.translate(2.3, 0, 0);
    frondGeo.computeVertexNormals();

    city.palmPositions.forEach((p, idx) => {
      const tree = new THREE.Group();
      tree.position.set(p.x, Math.max(0, getGroundHeight(p.x, p.z)), p.z);
      tree.rotation.y = p.rotY;
      tree.scale.setScalar(p.scale);

      const h = 11;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, h, 7), trunkMat);
      trunk.position.y = h * 0.5;
      trunk.rotation.z = p.lean;
      tree.add(trunk);

      const crown = new THREE.Group();
      crown.position.set(-Math.sin(p.lean) * h * 0.5, h - 0.3, 0);
      for (let f = 0; f < 6; f++) {
        const frond = new THREE.Mesh(frondGeo, frondMat);
        frond.rotation.y = (f / 6) * Math.PI * 2;
        frond.rotation.z = -0.2;
        crown.add(frond);
      }
      tree.add(crown);
      this.group.add(tree);
      this.palmCrowns.push({ mesh: crown, phase: idx * 0.7 });
    });

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262c34, metalness: 0.7, roughness: 0.35 });
    const poleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.16, 7.6, 8), poleMat, city.lampPositions.length);
    const bulbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.2, 0.45), this.lampBulbMat, city.lampPositions.length);
    const dummy = new THREE.Object3D();

    city.lampPositions.forEach((lp, i) => {
      const y = Math.max(0, getGroundHeight(lp.x, lp.z));
      dummy.position.set(lp.x, y + 3.8, lp.z);
      dummy.rotation.set(0, lp.rotY, 0);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);
      dummy.position.set(lp.x, y + 7.55, lp.z);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
    });
    this.group.add(poleInst, bulbInst);

    const uPoleMat = new THREE.MeshStandardMaterial({ color: 0xded8c8, roughness: 0.7 });
    city.umbrellaPositions.forEach((u) => {
      const ug = new THREE.Group();
      ug.position.set(u.x, Math.max(0, getGroundHeight(u.x, u.z)), u.z);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.7, 6), uPoleMat);
      stick.position.y = 1.35;
      ug.add(stick);
      const top = new THREE.Mesh(
        new THREE.ConeGeometry(2.2, 0.75, 8),
        new THREE.MeshStandardMaterial({ color: u.color, roughness: 0.75 })
      );
      top.position.y = 2.6;
      ug.add(top);
      this.group.add(ug);
    });
  }

  private buildLandmarkTowers(textures: ProceduralTextureSet): void {
    // Inspired by the user's uploaded 3D coastal city reference:
    // 1. Twisting Glass Megatower
    // 2. Tapered Obelisk Glass Spire
    // 3. Sleek Cylindrical Bronze Tower
    const twistMat = new THREE.MeshStandardMaterial({
      map: textures.skyscraperGlass[0],
      emissiveMap: textures.skyscraperEmissive[0],
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.18,
      metalness: 0.72,
      roughness: 0.16,
      envMapIntensity: 1.35,
    });
    this.nightEmissiveMats.push({ mat: twistMat, dayVal: 0.12, nightVal: 1.5 });

    const twistTower = new THREE.Group();
    twistTower.position.set(-22, 0.65, 530);
    for (let s = 0; s < 10; s++) {
      const segW = 34 - s * 1.1;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(segW, 19, segW), twistMat);
      seg.position.y = 9.5 + s * 19;
      seg.rotation.y = s * 0.11;
      seg.castShadow = false;
      seg.receiveShadow = true;
      twistTower.add(seg);
    }
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x3ee8ff });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(12.5, 0.7, 8, 28), beaconMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 192;
    twistTower.add(ring);
    const spire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 1.1, 34, 8),
      new THREE.MeshStandardMaterial({ color: 0xd0d7e0, metalness: 0.85, roughness: 0.25 })
    );
    spire.position.y = 208;
    twistTower.add(spire);
    this.group.add(twistTower);

    // 2. Tapered Obelisk Glass Spire (downtown skyline icon)
    const obMat = new THREE.MeshStandardMaterial({
      map: textures.skyscraperGlass[1],
      emissiveMap: textures.skyscraperEmissive[1],
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.16,
      metalness: 0.7,
      roughness: 0.18,
    });
    this.nightEmissiveMats.push({ mat: obMat, dayVal: 0.1, nightVal: 1.4 });
    const obTower = new THREE.Group();
    obTower.position.set(-170, 0.65, 670);
    const obShaft = new THREE.Mesh(new THREE.CylinderGeometry(11, 20, 148, 8), obMat);
    obShaft.position.y = 74;
    obShaft.castShadow = false;
    obTower.add(obShaft);
    const obCrown = new THREE.Mesh(new THREE.ConeGeometry(11, 32, 8), obMat);
    obCrown.position.y = 164;
    obTower.add(obCrown);
    this.group.add(obTower);

    // 3. Cylindrical Warm Bronze Tower
    const bronzeMat = new THREE.MeshStandardMaterial({
      color: 0x6b4c3b,
      map: textures.skyscraperGlass[2],
      emissiveMap: textures.skyscraperEmissive[2],
      emissive: new THREE.Color(0xffdfa8),
      emissiveIntensity: 0.14,
      metalness: 0.78,
      roughness: 0.22,
    });
    this.nightEmissiveMats.push({ mat: bronzeMat, dayVal: 0.1, nightVal: 1.3 });
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(17, 19, 118, 24), bronzeMat);
    cyl.position.set(-30, 59.65, 810);
    cyl.castShadow = false;
    this.group.add(cyl);
  }

  private buildCentralRadialPark(textures: ProceduralTextureSet): void {
    // Lush radial green park with curved paved walkways & central Obelisk Monument
    // matching the center plaza of the user's 3D island screenshot!
    const px = -30;
    const pz = 670;
    const lawn = new THREE.Mesh(
      new THREE.BoxGeometry(108, 0.28, 108),
      new THREE.MeshStandardMaterial({ map: textures.grassMap, roughness: 0.92, color: 0x688c48 })
    );
    lawn.position.set(px, 0.72, pz);
    lawn.receiveShadow = true;
    this.group.add(lawn);

    const pathMat = new THREE.MeshStandardMaterial({ map: textures.sidewalkMap, roughness: 0.85, color: 0xdccbb6 });
    const ringPath = new THREE.Mesh(new THREE.RingGeometry(18, 27, 36), pathMat);
    ringPath.rotation.x = -Math.PI / 2;
    ringPath.position.set(px, 0.88, pz);
    ringPath.receiveShadow = true;
    this.group.add(ringPath);

    // 4 radial stone avenues crossing the green park
    for (let i = 0; i < 4; i++) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(8, 106), pathMat);
      strip.rotation.x = -Math.PI / 2;
      strip.rotation.z = (i * Math.PI) / 4;
      strip.position.set(px, 0.87, pz);
      this.group.add(strip);
    }

    // Central marble obelisk monument
    const marbleMat = new THREE.MeshStandardMaterial({ color: 0xedeae2, roughness: 0.45, metalness: 0.08 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(10, 2.2, 10), marbleMat);
    base.position.set(px, 1.8, pz);
    base.castShadow = true;
    this.group.add(base);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.2, 19, 4), marbleMat);
    shaft.rotation.y = Math.PI / 4;
    shaft.position.set(px, 12.2, pz);
    shaft.castShadow = true;
    this.group.add(shaft);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(1.1, 2.6, 4), new THREE.MeshStandardMaterial({ color: 0xf4c400, metalness: 0.85, roughness: 0.2 }));
    tip.rotation.y = Math.PI / 4;
    tip.position.set(px, 23, pz);
    this.group.add(tip);
  }

  private buildTrafficLights(): void {
    // Real cycling 3-aspect traffic signals at key Downtown intersections!
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x20262e, metalness: 0.72, roughness: 0.35 });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.65 });
    const intersections: Array<[number, number]> = [
      [-100, 740],
      [-100, 600],
      [40, 740],
      [40, 600],
    ];

    for (const [ix, iz] of intersections) {
      const redNs = new THREE.MeshBasicMaterial({ color: 0xff2233 });
      const yellowNs = new THREE.MeshBasicMaterial({ color: 0x332200 });
      const greenNs = new THREE.MeshBasicMaterial({ color: 0x00ff66 });
      const redEw = new THREE.MeshBasicMaterial({ color: 0xff2233 });
      const yellowEw = new THREE.MeshBasicMaterial({ color: 0x332200 });
      const greenEw = new THREE.MeshBasicMaterial({ color: 0x00ff66 });
      this.trafficLightSets.push({ redNs, yellowNs, greenNs, redEw, yellowEw, greenEw });

      for (const [ox, oz, ry, isNs] of [
        [12, 12, 0, true],
        [-12, -12, Math.PI, true],
        [-12, 12, Math.PI * 0.5, false],
      ] as Array<[number, number, number, boolean]>) {
        const g = new THREE.Group();
        g.position.set(ix + ox, 0.65, iz + oz);
        g.rotation.y = ry;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 6.8, 8), poleMat);
        post.position.y = 3.4;
        g.add(post);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.18, 0.18), poleMat);
        arm.position.set(-2.3, 6.6, 0);
        g.add(arm);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.45, 0.45), boxMat);
        head.position.set(-3.6, 6.1, 0);
        g.add(head);

        const rMat = isNs ? redNs : redEw;
        const yMat = isNs ? yellowNs : yellowEw;
        const gMat = isNs ? greenNs : greenEw;
        const bR = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), rMat);
        bR.position.set(-3.6, 6.55, 0.24);
        const bY = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), yMat);
        bY.position.set(-3.6, 6.1, 0.24);
        const bG = new THREE.Mesh(new THREE.CircleGeometry(0.16, 10), gMat);
        bG.position.set(-3.6, 5.65, 0.24);
        g.add(bR, bY, bG);
        this.group.add(g);
      }

      // Crisp painted white zebra crosswalks layered slightly above asphalt (zero Z-fighting!)
      const stripeMat = new THREE.MeshBasicMaterial({
        color: 0xeaecef,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -6,
      });
      for (const side of [-12, 12]) {
        for (let k = -8; k <= 8; k += 2.6) {
          const zNs = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 3.6), stripeMat);
          zNs.rotation.x = -Math.PI / 2;
          zNs.position.set(ix + k, 0.90, iz + side);
          this.group.add(zNs);

          const zEw = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.1), stripeMat);
          zEw.rotation.x = -Math.PI / 2;
          zEw.position.set(ix + side, 0.90, iz + k);
          this.group.add(zEw);
        }
      }
    }
  }

  private buildNeonArenaAndHelicopters(): void {
    // Faceted Geometric Neon Sports Arena (inspired by uploaded Vice-City Arena screenshot!)
    const arena = new THREE.Group();
    arena.position.set(420, 0.65, 690);
    const domeGeo = new THREE.CylinderGeometry(42, 48, 28, 12);
    const domeMat = new THREE.MeshStandardMaterial({
      color: 0x3b2626,
      roughness: 0.42,
      metalness: 0.35,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.y = 14;
    arena.add(dome);
    // Glowing coral/amber geometric facet edges
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(domeGeo),
      new THREE.LineBasicMaterial({ color: 0xff8c69 })
    );
    edges.position.y = 14;
    arena.add(edges);
    const roofCap = new THREE.Mesh(
      new THREE.ConeGeometry(42, 8, 12),
      new THREE.MeshStandardMaterial({ color: 0x24191a, roughness: 0.5 })
    );
    roofCap.position.y = 32;
    arena.add(roofCap);
    this.group.add(arena);

    // 2 Animated Flying Helicopters circling high over Downtown skyline (Images 3, 5, 7!)
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1a222c, roughness: 0.35, metalness: 0.6 });
    const rotorMat = new THREE.MeshBasicMaterial({ color: 0x99aabb, transparent: true, opacity: 0.65 });
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2244 });

    for (let i = 0; i < 2; i++) {
      const h = new THREE.Group();
      const fuselage = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 6.2), bodyMat);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.85, 6.5), bodyMat);
      tail.position.set(0, 0.3, -5.8);
      const rotor = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.14, 0.55), rotorMat);
      rotor.position.set(0, 1.5, 0.3);
      const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 8), beaconMat);
      strobe.position.set(0, -1.2, 0.2);
      h.add(fuselage, tail, rotor, strobe);
      this.group.add(h);
      this.helicopters.push({
        group: h,
        rotor,
        radius: i === 0 ? 290 : 420,
        height: i === 0 ? 155 : 195,
        speed: i === 0 ? 0.18 : -0.13,
        phase: i * 2.5,
      });
    }
  }

  public update(
    timeSec: number,
    dayFactor: number,
    weather: WeatherType,
    carX: number,
    carZ: number
  ): void {
    this.ferrisWheelRim.rotation.x = timeSec * 0.14;

    // Animate circling skyline helicopters!
    for (const hc of this.helicopters) {
      const ang = timeSec * hc.speed + hc.phase;
      const hx = -30 + Math.cos(ang) * hc.radius;
      const hz = 670 + Math.sin(ang) * hc.radius;
      hc.group.position.set(hx, hc.height + Math.sin(timeSec * 0.9 + hc.phase) * 3.5, hz);
      hc.group.rotation.y = -ang + (hc.speed > 0 ? 0 : Math.PI);
      hc.rotor.rotation.y = timeSec * 28;
    }

    // Synchronized 16-second traffic signal cycle (6s green, 2s yellow, 8s cross)
    const phase = timeSec % 16;
    const nsG = phase < 6;
    const nsY = phase >= 6 && phase < 8;
    const ewG = phase >= 8 && phase < 14;
    const ewY = phase >= 14;
    this.nsGreen = nsG;
    this.ewGreen = ewG;
    for (const s of this.trafficLightSets) {
      s.greenNs.color.setHex(nsG ? 0x22ff77 : 0x0a2214);
      s.yellowNs.color.setHex(nsY ? 0xffcc22 : 0x221a08);
      s.redNs.color.setHex(!nsG && !nsY ? 0xff2233 : 0x22080a);
      s.greenEw.color.setHex(ewG ? 0x22ff77 : 0x0a2214);
      s.yellowEw.color.setHex(ewY ? 0xffcc22 : 0x221a08);
      s.redEw.color.setHex(!ewG && !ewY ? 0xff2233 : 0x22080a);
    }

    for (const y of this.yachts) {
      y.mesh.position.y = y.baseY + Math.sin(timeSec * 1.1 + y.phase) * 0.18;
      y.mesh.rotation.z = Math.sin(timeSec * 0.9 + y.phase) * 0.025;
    }

    const windAmp = weather === 'rain' ? 0.12 : 0.04;
    for (let i = 0; i < this.palmCrowns.length; i++) {
      const pc = this.palmCrowns[i];
      pc.mesh.rotation.z = Math.sin(timeSec * 1.3 + pc.phase) * windAmp;
    }

    const nightAmt = Math.max(0, Math.min(1, 1 - dayFactor * 1.25));
    for (const item of this.nightEmissiveMats) {
      item.mat.emissiveIntensity = item.dayVal + (item.nightVal - item.dayVal) * nightAmt;
    }

    const targetRoadRough = weather === 'rain' ? 0.28 : 0.92;
    for (const m of this.roadMaterials) {
      m.roughness = targetRoadRough;
      m.envMapIntensity = weather === 'rain' ? 1.25 : 0.16;
    }

    if (nightAmt > 0.15 && this.lampPositions.length > 0) {
      let bestD = Infinity;
      let bestL = this.lampPositions[0];
      for (const lp of this.lampPositions) {
        const d = Math.hypot(lp.x - carX, lp.z - carZ);
        if (d < bestD) {
          bestD = d;
          bestL = lp;
        }
      }
      this.localStreetLight.position.set(bestL.x, Math.max(0, getGroundHeight(bestL.x, bestL.z)) + 7.5, bestL.z);
      this.localStreetLight.intensity = 65 * nightAmt;
    } else {
      this.localStreetLight.intensity = 0;
    }
  }
}
