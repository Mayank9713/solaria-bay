import {
  BuildingFootprint,
  ColliderBox,
  DistrictId,
  GuardrailRunVertex,
  GuardrailWall,
  NPCProfile,
  RaceCourse,
  RoadSegment,
} from '../types';

/**
 * Full-scale original coastal island inspired by the classic Southern San Andreas
 * geography requested by the user (~2.3 km × 3.0 km playable island):
 * - Southern International Airport peninsula with 680 m straight runway
 * - South Harbor & Container Shipping Docks
 * - Downtown Glass Skyscraper Basin & West Beach Pier with Ferris Wheel
 * - Central Rolling Hills & Winding Canyon Roads
 * - Grand Desert Basin with Inland Salt Lake & Desert Airstrip
 * - Towering Northern Mountain Peak (+175 m) & Northern Cape Town
 * - Complete Continuous Island Ring Highway looping around the entire landmass!
 *
 * Single source of truth for heights, coastlines, roads, buildings, colliders & maps.
 */

export const WORLD_HALF_SIZE = 1550;
export const ISLAND_WATER_LEVEL = -0.35;

// Island outer coastline control points (clockwise, X East, Z South)
const COAST_POLY: Array<[number, number]> = [
  [-60, -1380],  // North Cape Town
  [180, -1240],
  [540, -960],
  [780, -560],
  [860, -120],
  [820, 320],
  [720, 740],
  [540, 1080],
  [360, 1210],   // East Harbor / Power Plant
  [120, 1295],   // South Harbor Docks (keeps harbor_pier_e fully inland!)
  [-190, 1280],  // South Harbor West (keeps harbor_pier_w fully inland!)
  [-470, 1340],  // Airport SW tip
  [-770, 1155],  // Airport West edge (keeps runway fully inland)
  [-700, 910],   // Airport Harbor bay (keeps ring_0 fully inland on dry land!)
  [-760, 700],   // West Beach Pier
  [-860, 340],
  [-890, -140],
  [-820, -560],
  [-640, -920],
  [-320, -1220],
];

// Signed distance approximation to island polygon (negative = inside land, positive = ocean)
export function getIslandSignedDist(x: number, z: number): number {
  let inside = false;
  let minDistSq = Infinity;
  const n = COAST_POLY.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi] = COAST_POLY[i];
    const [xj, zj] = COAST_POLY[j];
    const intersect = (zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
    if (intersect) inside = !inside;

    const dx = xj - xi;
    const dz = zj - zi;
    const lenSq = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / lenSq));
    const cx = xi + t * dx;
    const cz = zi + t * dz;
    const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (dSq < minDistSq) minDistSq = dSq;
  }
  const d = Math.sqrt(minDistSq);
  // Add gentle natural coastline wobble
  const wobble = Math.sin(x * 0.0085 + z * 0.0065) * 18 + Math.cos(z * 0.014 - x * 0.004) * 12;
  return (inside ? -d : d) + wobble;
}

// Inland Desert Lake (East-West curved salt sea in north-central basin)
export function isInInlandLake(x: number, z: number): number {
  const dx = (x - 50) / 310;
  const dz = (z + 495 + Math.sin((x - 50) * 0.008) * 35) / 105;
  return Math.hypot(dx, dz) - 1.0; // < 0 means inside lake water
}

// East shoreline helper kept for legacy audio / minimap consumers
export function getShorelineX(z: number): number {
  // Scan outward along +X from center to find coastline crossing
  const t = Math.max(0, Math.min(1, (z + 1380) / 2650));
  return 560 + Math.sin(t * Math.PI) * 310 + Math.sin(z * 0.009) * 18;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Smooth Catmull-Rom spline sampler (eliminates angular straight-segment kinks on highways & railings!)
function sampleCatmullRom(
  pts: Array<[number, number]>,
  closed: boolean,
  segsPerSpan: number
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const n = pts.length;
  const spans = closed ? n : n - 1;
  const get = (idx: number): [number, number] => {
    if (closed) return pts[((idx % n) + n) % n];
    return pts[Math.max(0, Math.min(n - 1, idx))];
  };
  for (let i = 0; i < spans; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    for (let s = 0; s < segsPerSpan; s++) {
      const t = s / segsPerSpan;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const z =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, z]);
    }
  }
  if (!closed) {
    out.push([pts[n - 1][0], pts[n - 1][1]]);
  }
  return out;
}

// Closed Continuous Coastal Ring Highway control points wrapping around the ENTIRE island!
const RING_HIGHWAY_POINTS: Array<[number, number]> = [
  [-560, 925],   // Airport / West Beach junction (inland!)
  [-690, 680],   // West Beach Pier
  [-740, 260],   // West Coastal Highway
  [-760, -160],  // West Bluff Bridge
  [-680, -560],  // West Mountains Pass
  [-470, -900],  // North-West Coast
  [-120, -1240], // North Cape Town
  [260, -1100],  // North-East Descent
  [540, -780],   // East Coast Highway
  [650, -340],   // East Desert Highway
  [680, 140],    // East Sierra Stretch
  [610, 600],    // South-East Freeway
  [440, 920],    // East City Approach
  [180, 1020],   // Harbor Expressway
  [-180, 1010],  // Airport Freeway
  [-420, 960],   // Airport North Gate
];

const SPINE_CTRL_POINTS: Array<[number, number]> = [
  [40, 460],
  [70, 220],
  [130, -20],
  [180, -240],
  [340, -340],
  [540, -480],
  [540, -780],
];

const DESERT_CTRL_POINTS: Array<[number, number]> = [
  [-700, -260],
  [-340, -270],
  [0, -245],
  [180, -240],
  [650, -340],
];

// Smooth curved centerlines (single source of truth for terrain flattening, physics, roads, AND curved guardrails!)
const RING_CURVE_XZ = sampleCatmullRom(RING_HIGHWAY_POINTS, true, 6);
const SPINE_CURVE_XZ = sampleCatmullRom(SPINE_CTRL_POINTS, false, 6);
const DESERT_CURVE_XZ = sampleCatmullRom(DESERT_CTRL_POINTS, false, 6);

function rectSmooth(px: number, pz: number, x1: number, z1: number, x2: number, z2: number, feather: number) {
  const dx = Math.max(x1 - px, 0, px - x2);
  const dz = Math.max(z1 - pz, 0, pz - z2);
  return 1 - smoothstep(0, feather, Math.hypot(dx, dz));
}

function getFlatBasinMask(x: number, z: number): number {
  const wDowntown = rectSmooth(x, z, -520, 420, 420, 1200, 180);
  const wAirport = rectSmooth(x, z, -750, 900, -160, 1320, 140);
  const wDesert = rectSmooth(x, z, -20, -370, 595, -115, 180);
  const wNorth = rectSmooth(x, z, -180, -1340, 150, -1140, 140);
  const wBeach = rectSmooth(x, z, -820, 260, -580, 820, 140);
  return Math.max(wDowntown, wAirport, wDesert, wNorth, wBeach);
}

// Pure sculpted elevation before road flattening (used to build smooth centerline road grades!)
function getRawSculptedElevation(x: number, z: number): number {
  const sd = getIslandSignedDist(x, z);
  if (sd >= 0) return 0;

  const flatMask = getFlatBasinMask(x, z);
  if (flatMask >= 0.999) return 0;

  // 1. Towering Northern Mountain Peak (Mt. Solaria, +175 m with rugged alpine spurs!)
  const dPeak = Math.hypot((x + 115) / 420, (z + 885) / 300);
  const dSpurW = Math.hypot((x + 310) / 260, (z + 860) / 220);
  const dSpurE = Math.hypot((x - 110) / 270, (z + 840) / 210);
  const ridgeDetail =
    0.82 +
    0.18 * Math.sin(x * 0.019 + z * 0.013) * Math.cos(z * 0.023 - x * 0.009) +
    0.09 * Math.sin(x * 0.042 - z * 0.036);
  let elev =
    Math.pow(Math.max(0, 1 - dPeak), 1.8) * 168 * ridgeDetail +
    Math.pow(Math.max(0, 1 - dSpurW), 1.9) * 105 * ridgeDetail +
    Math.pow(Math.max(0, 1 - dSpurE), 1.9) * 92 * ridgeDetail;

  // 2. Western Coastal Range (+92 m)
  const dWest = Math.hypot((x + 510) / 290, (z + 390) / 250);
  const westPeak = Math.max(0, 1 - dWest);
  elev += westPeak * westPeak * 92 * (0.85 + 0.15 * Math.sin(x * 0.022));

  // 3. Eastern Rolling Sierra Hills (+75 m)
  const dEast = Math.hypot((x - 560) / 300, (z - 140) / 480);
  const eastPeak = Math.max(0, 1 - dEast);
  elev += eastPeak * eastPeak * 76 * (0.86 + 0.14 * Math.cos(z * 0.016));

  // 4. Central Chaparral Foothills between Downtown & Desert (gentle rolling slopes!)
  if (z > -200 && z < 440 && x > -580 && x < 480) {
    const hillBlend = smoothstep(-200, 90, z) * (1 - smoothstep(210, 440, z));
    const wave =
      Math.sin(x * 0.0075) * 10 +
      Math.cos(z * 0.0085 + 1.2) * 11 +
      Math.sin((x + z) * 0.012) * 5 +
      16;
    elev += Math.max(0, wave) * hillBlend;
  }

  elev *= 1 - flatMask;
  const coastFade = smoothstep(0, -140, sd);
  elev *= coastFade;
  return elev;
}

// Smooth a highway polyline's centerline elevations with capped grade so roads flow naturally over hills!
function buildSmoothedPolylineY(pts: Array<[number, number]>, closed: boolean): number[] {
  const n = pts.length;
  let ys = pts.map(([px, pz]) => Math.min(16, getRawSculptedElevation(px, pz) * 0.2));
  // 5 passes of weighted smoothing along the curve
  for (let pass = 0; pass < 5; pass++) {
    const next = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) {
        next[i] = ys[i];
        continue;
      }
      const prev = ys[(i - 1 + n) % n];
      const curr = ys[i];
      const nxt = ys[(i + 1) % n];
      next[i] = prev * 0.25 + curr * 0.5 + nxt * 0.25;
    }
    ys = next;
  }
  // Enforce hard maximum grade of 8.5% between consecutive vertices!
  for (let pass = 0; pass < 4; pass++) {
    const spans = closed ? n : n - 1;
    for (let i = 0; i < spans; i++) {
      const j = (i + 1) % n;
      const dist = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      const maxDelta = dist * 0.085;
      const diff = ys[j] - ys[i];
      if (Math.abs(diff) > maxDelta) {
        const excess = (Math.abs(diff) - maxDelta) * 0.5 * Math.sign(diff);
        if (closed || i > 0) ys[i] += excess;
        if (closed || j < n - 1) ys[j] -= excess;
      }
    }
  }
  return ys;
}

const RING_CURVE_Y = buildSmoothedPolylineY(RING_CURVE_XZ, true);
const SPINE_CURVE_Y = buildSmoothedPolylineY(SPINE_CURVE_XZ, false);
const DESERT_CURVE_Y = buildSmoothedPolylineY(DESERT_CURVE_XZ, false);

// Match exact heights at junctions so spine/desert meet the ring & downtown with ZERO step!
const samplePolylineNearestY = (pts: Array<[number, number]>, ys: number[], closed: boolean, px: number, pz: number): number => {
  let bestD = Infinity;
  let bestY = 0;
  const spans = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < spans; i++) {
    const j = (i + 1) % pts.length;
    const dx = pts[j][0] - pts[i][0];
    const dz = pts[j][1] - pts[i][1];
    const lSq = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((px - pts[i][0]) * dx + (pz - pts[i][1]) * dz) / lSq));
    const d = Math.hypot(px - (pts[i][0] + dx * t), pz - (pts[i][1] + dz * t));
    if (d < bestD) {
      bestD = d;
      bestY = ys[i] + (ys[j] - ys[i]) * t;
    }
  }
  return bestY;
};

// Pin spine endpoints cleanly to Downtown (0) and Ring Highway junction height
SPINE_CURVE_Y[0] = 0;
SPINE_CURVE_Y[SPINE_CURVE_Y.length - 1] = samplePolylineNearestY(
  RING_CURVE_XZ,
  RING_CURVE_Y,
  true,
  SPINE_CURVE_XZ[SPINE_CURVE_XZ.length - 1][0],
  SPINE_CURVE_XZ[SPINE_CURVE_XZ.length - 1][1]
);
// Pin desert endpoints cleanly to Ring Highway heights
DESERT_CURVE_Y[0] = samplePolylineNearestY(
  RING_CURVE_XZ,
  RING_CURVE_Y,
  true,
  DESERT_CURVE_XZ[0][0],
  DESERT_CURVE_XZ[0][1]
);
DESERT_CURVE_Y[DESERT_CURVE_Y.length - 1] = samplePolylineNearestY(
  RING_CURVE_XZ,
  RING_CURVE_Y,
  true,
  DESERT_CURVE_XZ[DESERT_CURVE_XZ.length - 1][0],
  DESERT_CURVE_XZ[DESERT_CURVE_XZ.length - 1][1]
);

// Blend endpoints softly back in over 3 segments so junction transitions are silky-smooth
const pinSmoothEnds = (ys: number[]) => {
  const n = ys.length;
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < n - 1; i++) {
      ys[i] = ys[i - 1] * 0.22 + ys[i] * 0.56 + ys[i + 1] * 0.22;
    }
  }
};
pinSmoothEnds(SPINE_CURVE_Y);
pinSmoothEnds(DESERT_CURVE_Y);

  // Precomputed corridor table with tight AABB culling for ultra-fast O(1)-ish flattening!
  // Expanded 130m culling envelope supports gentle smoothstep(18, 125, d) embankments (zero cliff walls!).
interface CorridorSeg {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  y1: number;
  y2: number;
  dx: number;
  dz: number;
  lenSq: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
const SMOOTH_CORRIDORS: CorridorSeg[] = [];
const pushCorridorPolyline = (pts: Array<[number, number]>, ys: number[], closed: boolean) => {
  const spans = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < spans; i++) {
    const j = (i + 1) % pts.length;
    const x1 = pts[i][0], z1 = pts[i][1];
    const x2 = pts[j][0], z2 = pts[j][1];
    const dx = x2 - x1, dz = z2 - z1;
    SMOOTH_CORRIDORS.push({
      x1, z1, x2, z2, y1: ys[i], y2: ys[j], dx, dz,
      lenSq: Math.max(1e-6, dx * dx + dz * dz),
      minX: Math.min(x1, x2) - 130,
      maxX: Math.max(x1, x2) + 130,
      minZ: Math.min(z1, z2) - 130,
      maxZ: Math.max(z1, z2) + 130,
    });
  }
};
pushCorridorPolyline(RING_CURVE_XZ, RING_CURVE_Y, true);
pushCorridorPolyline(SPINE_CURVE_XZ, SPINE_CURVE_Y, false);
pushCorridorPolyline(DESERT_CURVE_XZ, DESERT_CURVE_Y, false);

// Exported continuous curved polylines for seamless ribbon road & W-beam guardrail rendering!
export const RING_SMOOTH_LOOP: Array<[number, number, number]> = RING_CURVE_XZ.map(([x, z], i) => [x, z, RING_CURVE_Y[i] + 0.65]);
export const SPINE_SMOOTH_PATH: Array<[number, number, number]> = SPINE_CURVE_XZ.map(([x, z], i) => [x, z, SPINE_CURVE_Y[i] + 0.65]);
export const DESERT_SMOOTH_PATH: Array<[number, number, number]> = DESERT_CURVE_XZ.map(([x, z], i) => [x, z, DESERT_CURVE_Y[i] + 0.65]);

// Smooth, C1-continuous, deterministic ground height queried by terrain, roads, cars, wheels & props!
// GUARANTEES: Zero shoreline cliffs, zero cross-slope poke-through on ANY road across the whole island!
export function getGroundHeight(x: number, z: number): number {
  const sd = getIslandSignedDist(x, z);
  if (sd > 65) return -12;

  // Continuous smooth shoreline taper: +0.65 inland (sd <= -45) -> 0.0 at waterline (sd = 0) -> -10.5 seabed (sd >= 55)
  if (sd >= 0) {
    return -10.5 * smoothstep(0, 55, sd);
  }
  const landBase = 0.65 * (1 - smoothstep(-45, 0, sd));

  // Inland Salt Sea lake depression (y = -4.6m inside lake, crisp smooth shoreline!)
  const lakeD = isInInlandLake(x, z);
  if (lakeD < 0.08) {
    const lt = 1 - smoothstep(-0.18, 0.08, lakeD);
    if (lt > 0.01) {
      return landBase * (1 - lt) + -4.6 * lt;
    }
  }

  let elev = getRawSculptedElevation(x, z);

  // Dead-flat lateral roadbed flattening to the EXACT pre-smoothed centerline elevation!
  // Within 18m of ANY curved highway centerline (road + shoulder), cross-slope === 0.00m!
  let wSum = 0;
  let wySum = 0;
  let maxW = 0;
  for (let i = 0; i < SMOOTH_CORRIDORS.length; i++) {
    const c = SMOOTH_CORRIDORS[i];
    if (x < c.minX || x > c.maxX || z < c.minZ || z > c.maxZ) continue;
    let t = ((x - c.x1) * c.dx + (z - c.z1) * c.dz) / c.lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const d = Math.hypot(x - (c.x1 + c.dx * t), z - (c.z1 + c.dz * t));
    if (d < 125) {
      // Gentle rolling 107m embankment shoulder (zero harsh vertical walls next to highways!)
      const w = 1 - smoothstep(18, 125, d);
      if (w > 0) {
        const ySeg = c.y1 + (c.y2 - c.y1) * t;
        // Smooth blend weights so intersecting roads & tight corners transition cleanly without bumps
        const ww = w * w * w + 1e-4;
        wSum += ww;
        wySum += ww * ySeg;
        if (w > maxW) maxW = w;
      }
    }
  }
  if (maxW > 0) {
    const targetElev = wySum / wSum;
    elev = elev * (1 - maxW) + targetElev * maxW;
  }

  return landBase + elev;
}

function buildRoads(): RoadSegment[] {
  const list: RoadSegment[] = [];

  // 1. Continuous Smooth Curved Island Ring Highway (4-lane coastal freeway!)
  for (let i = 0; i < RING_CURVE_XZ.length; i++) {
    const a = RING_CURVE_XZ[i];
    const b = RING_CURVE_XZ[(i + 1) % RING_CURVE_XZ.length];
    list.push({
      id: `ring_${i}`,
      x1: a[0],
      z1: a[1],
      x2: b[0],
      z2: b[1],
      width: 24,
      lanes: 4,
      twoWay: true,
      isHighway: true,
    });
  }

  // 2. Downtown Los-Santos-Style Grid Avenues (exact closed graph bounds, zero ugly dirt stubs!)
  const dtXs = [-380, -240, -100, 40, 180, 320];
  const dtZs = [460, 600, 740, 880];
  for (let ix = 0; ix < dtXs.length; ix++) {
    list.push({
      id: `dt_ns_${ix}`,
      x1: dtXs[ix],
      z1: 460,
      x2: dtXs[ix],
      z2: 880,
      width: 20,
      lanes: 4,
      twoWay: true,
    });
  }
  for (let iz = 0; iz < dtZs.length; iz++) {
    list.push({
      id: `dt_ew_${iz}`,
      x1: -380,
      z1: dtZs[iz],
      x2: 320,
      z2: dtZs[iz],
      width: 20,
      lanes: 4,
      twoWay: true,
    });
  }

  // 3. Central North-South Curved Highway Spine connecting Downtown -> Desert Lake -> North Coast!
  for (let i = 0; i < SPINE_CURVE_XZ.length - 1; i++) {
    list.push({
      id: `spine_${i}`,
      x1: SPINE_CURVE_XZ[i][0],
      z1: SPINE_CURVE_XZ[i][1],
      x2: SPINE_CURVE_XZ[i + 1][0],
      z2: SPINE_CURVE_XZ[i + 1][1],
      width: 22,
      lanes: 4,
      twoWay: true,
      isHighway: true,
    });
  }

  // 4. Curved Desert Cross-Road passing south of Inland Salt Lake!
  for (let i = 0; i < DESERT_CURVE_XZ.length - 1; i++) {
    list.push({
      id: `desert_${i}`,
      x1: DESERT_CURVE_XZ[i][0],
      z1: DESERT_CURVE_XZ[i][1],
      x2: DESERT_CURVE_XZ[i + 1][0],
      z2: DESERT_CURVE_XZ[i + 1][1],
      width: 18,
      lanes: 2,
      twoWay: true,
    });
  }

  // 5. Airport Main Drag-Strip Runway (wide 46m runway — hit 365 km/h in the LaFerrari!)
  list.push({
    id: 'airport_runway_main',
    x1: -660,
    z1: 1090,
    x2: -195,
    z2: 1215,
    width: 44,
    lanes: 4,
    twoWay: true,
    isHighway: true,
  });
  list.push({
    id: 'airport_runway_access',
    x1: -440,
    z1: 960,
    x2: -440,
    z2: 1150,
    width: 22,
    lanes: 2,
    twoWay: true,
  });

  // 6. Desert Airstrip (dedicated flat desert runway — zero overlap with highways!)
  list.push({
    id: 'desert_airstrip',
    x1: 245,
    z1: -170,
    x2: 565,
    z2: -170,
    width: 32,
    lanes: 2,
    twoWay: true,
  });

  // 7. South Harbor Dock Approaches
  list.push({
    id: 'harbor_pier_w',
    x1: -40,
    z1: 1010,
    x2: -40,
    z2: 1220,
    width: 20,
    lanes: 2,
    twoWay: true,
  });
  list.push({
    id: 'harbor_pier_e',
    x1: 220,
    z1: 1020,
    x2: 220,
    z2: 1220,
    width: 20,
    lanes: 2,
    twoWay: true,
  });

  return list;
}

export const ROADS: RoadSegment[] = buildRoads();
export const RING_ROAD_LOOP = RING_HIGHWAY_POINTS;
export const ISLAND_COAST_POLY = COAST_POLY;

export function getDistrict(x: number, z: number): DistrictId {
  if (x > -760 && x < -140 && z > 900) return 'coastal_bridge'; // Airport zone
  if (z > 980 && x >= -140) return 'marina'; // South Harbor Docks
  if (z < -620) return 'hillside'; // Northern Peak / Cape
  if (z < -115 && z >= -620) return 'beach'; // Desert Lake & Airstrip Basin
  if (x < -560 && z >= 200 && z <= 920) return 'ocean_drive'; // West Coast Beach & Pier
  return 'downtown';
}

export function getDistrictLabel(id: DistrictId): string {
  switch (id) {
    case 'downtown':
      return 'DOWNTOWN BASIN';
    case 'ocean_drive':
      return 'WEST BEACH & PIER';
    case 'coastal_bridge':
      return 'INTL. AIRPORT';
    case 'marina':
      return 'SOUTH HARBOR DOCKS';
    case 'beach':
      return 'DESERT & SALT LAKE';
    case 'hillside':
      return 'MT. SOLARIA & CAPE';
  }
}

export function distanceToSegment(
  px: number,
  pz: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number
): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - x1, pz - z1);
  let t = ((px - x1) * dx + (pz - z1) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
}

export function getSurfaceAt(
  x: number,
  z: number
): 'road' | 'sand' | 'grass' | 'sidewalk' | 'water' | 'wood' {
  // West Beach Pier boardwalk
  if (x <= -740 && x >= -960 && Math.abs(z - 680) <= 14) return 'wood';
  for (const r of ROADS) {
    if (distanceToSegment(x, z, r.x1, r.z1, r.x2, r.z2) <= r.width * 0.5 + 0.8) {
      return 'road';
    }
  }
  const sd = getIslandSignedDist(x, z);
  if (sd > 4 || isInInlandLake(x, z) < -0.04) return 'water';
  if (sd > -55 || (z > -390 && z < -110 && x > -40 && x < 540)) return 'sand';
  if (z > 380 && z < 980 && x > -500 && x < 400) return 'sidewalk';
  return 'grass';
}

export function getNearestRoadSpawn(x: number, z: number): { x: number; z: number; headingRad: number } {
  let bestDist = Infinity;
  let bestX = -100;
  let bestZ = 740;
  let bestHeading = Math.PI;
  for (const r of ROADS) {
    const dx = r.x2 - r.x1;
    const dz = r.z2 - r.z1;
    const lenSq = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - r.x1) * dx + (z - r.z1) * dz) / lenSq));
    const cx = r.x1 + t * dx;
    const cz = r.z1 + t * dz;
    const d = Math.hypot(x - cx, z - cz);
    if (d < bestDist) {
      bestDist = d;
      bestX = cx;
      bestZ = cz;
      bestHeading = Math.atan2(dx, dz);
    }
  }
  return { x: bestX, z: bestZ, headingRad: bestHeading };
}

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface CityData {
  buildings: BuildingFootprint[];
  colliders: ColliderBox[];
  guardrailRuns: GuardrailRunVertex[][];
  guardrailWalls: GuardrailWall[];
  palmPositions: Array<{ x: number; z: number; scale: number; lean: number; rotY: number }>;
  lampPositions: Array<{ x: number; z: number; rotY: number }>;
  umbrellaPositions: Array<{ x: number; z: number; color: number }>;
}

// UNIVERSAL GUARDRAIL GENERATOR (Single source of truth for BOTH 3D ribbons AND physics barrier walls!)
// Guarantees ZERO guardrails cross ANY road/merge/pier/airstrip AND EVERY guardrail physically blocks cars!
function buildGuardrailData(): {
  guardrailRuns: GuardrailRunVertex[][];
  guardrailWalls: GuardrailWall[];
} {
  const guardrailRuns: GuardrailRunVertex[][] = [];
  const guardrailWalls: GuardrailWall[] = [];

  // Returns true if (px, pz) intrudes onto ANY road outside ownerPrefix (or West Beach Pier opening!)
  const isBlockedByAnyRoad = (px: number, pz: number, ownerPrefix: string): boolean => {
    // West Beach Pier boardwalk entrance opening
    if (px < -715 && px > -970 && Math.abs(pz - 680) < 20) return true;
    // Downtown city basin block interior (avoids cutting across urban sidewalks & avenues)
    if (px > -425 && px < 355 && pz > 435 && pz < 915) return true;

    for (const r of ROADS) {
      if (r.id.startsWith(ownerPrefix)) continue;
      // Generous road half-width + 3.4m shoulder clearance prevents shallow Y-merges from crossing asphalt!
      if (distanceToSegment(px, pz, r.x1, r.z1, r.x2, r.z2) < r.width * 0.5 + 3.4) {
        return true;
      }
    }
    return false;
  };

  // Returns true if ANY sample along chord (ax, az) -> (bx, bz) crosses another road!
  const chordBlocked = (ax: number, az: number, bx: number, bz: number, ownerPrefix: string): boolean => {
    for (const t of [0.25, 0.5, 0.75]) {
      if (isBlockedByAnyRoad(ax + (bx - ax) * t, az + (bz - az) * t, ownerPrefix)) return true;
    }
    return false;
  };

  const addCurveGuardrails = (
    ctrlPts: Array<[number, number, number]>,
    width: number,
    closed: boolean,
    layerBias: number,
    ownerPrefix: string
  ) => {
    // Subdivide identically to cityBuilder.ts buildContinuousCurveRoad!
    const pts: Array<[number, number, number]> = [];
    const spans = closed ? ctrlPts.length : ctrlPts.length - 1;
    for (let i = 0; i < spans; i++) {
      const a = ctrlPts[i];
      const b = ctrlPts[(i + 1) % ctrlPts.length];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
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
    const railOff = hw + 1.1;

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
      const dot = Math.max(0.55, mx * nx2 + mz * nz2);
      const scale = Math.min(1.35, 1 / dot);
      normals.push([mx * scale, mz * scale]);
    }

    const ringVerts = closed ? n + 1 : n;
    for (const side of [-1, 1] as const) {
      let currentRun: GuardrailRunVertex[] = [];
      const flushRun = () => {
        if (currentRun.length >= 2) {
          guardrailRuns.push(currentRun);
          for (let j = 0; j < currentRun.length - 1; j++) {
            const a = currentRun[j];
            const b = currentRun[j + 1];
            guardrailWalls.push({
              x1: a.x,
              z1: a.z,
              x2: b.x,
              z2: b.z,
              minX: Math.min(a.x, b.x) - 3.2,
              maxX: Math.max(a.x, b.x) + 3.2,
              minZ: Math.min(a.z, b.z) - 3.2,
              maxZ: Math.max(a.z, b.z) + 3.2,
            });
          }
        }
        currentRun = [];
      };

      for (let i = 0; i < ringVerts; i++) {
        const k = i % n;
        const [cx, cz] = pts[k];
        const [nx, nz] = normals[k];
        const bx = cx + nx * railOff * side;
        const bz = cz + nz * railOff * side;
        const cy = Math.max(0.32, getGroundHeight(cx, cz) + layerBias + 0.14);

        if (isBlockedByAnyRoad(bx, bz, ownerPrefix)) {
          flushRun();
          continue;
        }
        if (currentRun.length > 0) {
          const prev = currentRun[currentRun.length - 1];
          if (chordBlocked(prev.x, prev.z, bx, bz, ownerPrefix)) {
            flushRun();
          }
        }
        currentRun.push({ x: bx, z: bz, y: cy, nx, nz, side });
      }
      flushRun();
    }
  };

  addCurveGuardrails(RING_SMOOTH_LOOP, 24, true, 0.21, 'ring_');
  addCurveGuardrails(SPINE_SMOOTH_PATH, 22, false, 0.2, 'spine_');

  // Straight South Harbor Pier guardrails using the exact same universal filter!
  for (const r of ROADS) {
    if (!r.id.startsWith('harbor_pier_')) continue;
    const dx = r.x2 - r.x1;
    const dz = r.z2 - r.z1;
    const len = Math.hypot(dx, dz);
    const steps = Math.max(12, Math.round(len / 8));
    const nx = -dz / len;
    const nz = dx / len;
    const hw = r.width * 0.5;
    const railOff = hw + 1.1;
    const isEW = Math.abs(dx) > Math.abs(dz);
    const layerBias = r.isHighway ? 0.21 : isEW ? 0.16 : 0.19;

    const linePts: Array<[number, number, number]> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = r.x1 + dx * t;
      const cz = r.z1 + dz * t;
      linePts.push([cx, cz, Math.max(0.32, getGroundHeight(cx, cz) + layerBias + 0.14)]);
    }

    for (const side of [-1, 1] as const) {
      let currentRun: GuardrailRunVertex[] = [];
      const flushRun = () => {
        if (currentRun.length >= 2) {
          guardrailRuns.push(currentRun);
          for (let j = 0; j < currentRun.length - 1; j++) {
            const a = currentRun[j];
            const b = currentRun[j + 1];
            guardrailWalls.push({
              x1: a.x,
              z1: a.z,
              x2: b.x,
              z2: b.z,
              minX: Math.min(a.x, b.x) - 3.2,
              maxX: Math.max(a.x, b.x) + 3.2,
              minZ: Math.min(a.z, b.z) - 3.2,
              maxZ: Math.max(a.z, b.z) + 3.2,
            });
          }
        }
        currentRun = [];
      };
      for (const [cx, cz, cy] of linePts) {
        const bx = cx + nx * railOff * side;
        const bz = cz + nz * railOff * side;
        if (isBlockedByAnyRoad(bx, bz, r.id)) {
          flushRun();
          continue;
        }
        currentRun.push({ x: bx, z: bz, y: cy, nx, nz, side });
      }
      flushRun();
    }
  }

  return { guardrailRuns, guardrailWalls };
}

export function generateCityData(): CityData {
  const rng = makeRng(5502026);
  const buildings: BuildingFootprint[] = [];
  const colliders: ColliderBox[] = [];
  const palmPositions: CityData['palmPositions'] = [];
  const lampPositions: CityData['lampPositions'] = [];
  const umbrellaPositions: CityData['umbrellaPositions'] = [];

  const decoColors = [0xf6dfd4, 0xe4f1ee, 0xf8ecc9, 0xede5f4, 0xf4e8de];
  const decoAccents = [0xff6b9d, 0x2de2e6, 0xffbe0b, 0xb28dff, 0xff8fab];
  const glassColors = [0x3c6e8f, 0x2e4f69, 0x436a73, 0x2b3e52];

  // Downtown Skyscraper Basin grid blocks
  const dtXs = [-380, -240, -100, 40, 180, 320];
  const dtZs = [460, 600, 740, 880];
  let bId = 0;

  for (let ix = 0; ix < dtXs.length - 1; ix++) {
    for (let iz = 0; iz < dtZs.length - 1; iz++) {
      const bx1 = dtXs[ix] + 24;
      const bx2 = dtXs[ix + 1] - 24;
      const bz1 = dtZs[iz] + 24;
      const bz2 = dtZs[iz + 1] - 24;

      // Central Plaza left open for skyline sightlines!
      if (ix === 2 && iz === 1) continue;

      const isCore = ix >= 1 && ix <= 3 && iz >= 1 && iz <= 2;
      const cellW = (bx2 - bx1) / 2;
      const cellD = (bz2 - bz1) / 2;

      for (let sx = 0; sx < 2; sx++) {
        for (let sz = 0; sz < 2; sz++) {
          const px = bx1 + cellW * (sx + 0.5);
          const pz = bz1 + cellD * (sz + 0.5);
          const w = Math.max(22, cellW - 14);
          const d = Math.max(22, cellD - 14);
          const style: BuildingFootprint['style'] =
            isCore ? 'skyscraper' : rng() > 0.45 ? 'art_deco' : 'tower';
          const h = isCore ? 68 + rng() * 140 : 24 + rng() * 48;
          const idx = Math.floor(rng() * decoColors.length);
          buildings.push({
            id: `b_${bId++}`,
            x: px,
            z: pz,
            w,
            d,
            h,
            rotY: 0,
            style,
            colorHex: style === 'skyscraper' ? glassColors[idx % glassColors.length] : decoColors[idx],
            accentHex: decoAccents[idx],
          });
          colliders.push({ x: px, z: pz, hw: Math.max(2, w * 0.5 - 0.15), hd: Math.max(2, d * 0.5 - 0.15), h, kind: 'building' });
        }
      }
    }
  }

  // Northern Cape Town buildings
  for (let i = 0; i < 8; i++) {
    const px = -140 + (i % 4) * 58;
    const pz = -1285 + Math.floor(i / 4) * 58;
    if (Math.abs(pz + 1240) < 28) continue;
    buildings.push({
      id: `north_${bId++}`,
      x: px,
      z: pz,
      w: 24,
      d: 22,
      h: 12 + rng() * 14,
      rotY: 0,
      style: 'art_deco',
      colorHex: decoColors[i % decoColors.length],
      accentHex: decoAccents[i % decoAccents.length],
    });
    colliders.push({ x: px, z: pz, hw: 12, hd: 11, h: 18, yBase: getGroundHeight(px, pz), kind: 'building' });
  }

  // Desert Oasis / Airstrip Hangars (parked cleanly alongside the new Desert Airstrip!)
  for (const [hx, hz, hw, hd, hh] of [
    [310, -132, 36, 22, 11],
    [415, -132, 36, 22, 11],
    [-460, 1020, 42, 26, 13], // Airport Hangar 1
    [-330, 1050, 42, 26, 13], // Airport Hangar 2
    [-255, 1110, 18, 18, 42], // Airport Control Tower!
  ]) {
    buildings.push({
      id: `hangar_${bId++}`,
      x: hx,
      z: hz,
      w: hw,
      d: hd,
      h: hh,
      rotY: 0,
      style: hh > 30 ? 'skyscraper' : 'garage',
      colorHex: 0xdedad0,
      accentHex: 0xffaa00,
    });
    colliders.push({ x: hx, z: hz, hw: hw * 0.5, hd: hd * 0.5, h: hh, yBase: getGroundHeight(hx, hz), kind: 'building' });
  }

  // Harbor Warehouses & Shipping Container Port Blocks
  for (const [wx, wz] of [
    [-110, 1120],
    [60, 1120],
    [140, 1120],
    [300, 1120],
  ]) {
    buildings.push({
      id: `dock_${bId++}`,
      x: wx,
      z: wz,
      w: 38,
      d: 26,
      h: 11,
      rotY: 0,
      style: 'garage',
      colorHex: 0x5c6f7e,
      accentHex: 0xf4a261,
    });
    colliders.push({ x: wx, z: wz, hw: 19, hd: 13, h: 11, kind: 'building' });
  }

  // Palms lining Downtown avenues & West Beachfront (safely outside curbs & intersections!)
  for (const ax of [-380, -240, -100, 40, 180, 320]) {
    for (let z = 490; z <= 860; z += 48) {
      if (dtZs.some((dz) => Math.abs(z - dz) < 20)) continue;
      palmPositions.push({
        x: ax + 16.2,
        z,
        scale: 0.95 + rng() * 0.35,
        lean: 0.08 + rng() * 0.1,
        rotY: rng() * Math.PI * 2,
      });
      lampPositions.push({ x: ax - 13.8, z, rotY: 0 });
    }
  }
  for (let z = 280; z <= 840; z += 40) {
    palmPositions.push({
      x: -748 + rng() * 6,
      z,
      scale: 1.0 + rng() * 0.35,
      lean: 0.12 + rng() * 0.12,
      rotY: Math.PI * 0.5 + (rng() - 0.5) * 0.6,
    });
    lampPositions.push({ x: -726, z, rotY: 0 });
  }
  // Desert palms around Salt Lake shoreline
  for (let a = 0; a < 14; a++) {
    const ang = (a / 14) * Math.PI * 2;
    const px = 50 + Math.cos(ang) * 320;
    const pz = -495 + Math.sin(ang) * 120;
    if (getGroundHeight(px, pz) > 0.2) {
      palmPositions.push({ x: px, z: pz, scale: 0.9 + rng() * 0.3, lean: 0.14, rotY: ang });
    }
  }

  // Beach umbrellas along West Beach (pushed comfortably seaward of Ring Highway!)
  const umbColors = [0xff595e, 0x1982c4, 0xffca3a, 0x2ec4b6, 0xf7f7f2, 0xff924c];
  for (let z = 300; z <= 800; z += 34) {
    if (Math.abs(z - 680) < 34) continue;
    umbrellaPositions.push({
      x: -775 - rng() * 14,
      z: z + (rng() - 0.5) * 10,
      color: umbColors[Math.floor(rng() * umbColors.length)],
    });
  }

  // Helper to push any prop safely away from the nearest road edge before checking!
  const pushClearOfRoads = (px: number, pz: number, extraMargin: number): { x: number; z: number } => {
    let x = px;
    let z = pz;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const r of ROADS) {
        const dx = r.x2 - r.x1;
        const dz = r.z2 - r.z1;
        const lenSq = Math.max(1e-6, dx * dx + dz * dz);
        const t = Math.max(0, Math.min(1, ((x - r.x1) * dx + (z - r.z1) * dz) / lenSq));
        const cx = r.x1 + dx * t;
        const cz = r.z1 + dz * t;
        const ox = x - cx;
        const oz = z - cz;
        const d = Math.hypot(ox, oz);
        const minR = r.width * 0.5 + extraMargin + 0.3;
        if (d < minR) {
          const ux = d > 1e-4 ? ox / d : -dz / Math.sqrt(lenSq);
          const uz = d > 1e-4 ? oz / d : dx / Math.sqrt(lenSq);
          x = cx + ux * minR;
          z = cz + uz * minR;
          moved = true;
        }
      }
      if (!moved) break;
    }
    return { x, z };
  };

  // STRICT UNIVERSAL ROAD-CLEARANCE FILTER:
  // Pushes West Beach/curb props gently off asphalt first, then rejects any remaining conflict!
  const clearOfAllRoads = (px: number, pz: number, extraMargin: number): boolean => {
    for (const r of ROADS) {
      if (distanceToSegment(px, pz, r.x1, r.z1, r.x2, r.z2) < r.width * 0.5 + extraMargin) {
        return false;
      }
    }
    return true;
  };

  const cleanPalms = palmPositions
    .map((p) => {
      const q = pushClearOfRoads(p.x, p.z, 5.2);
      return { ...p, x: q.x, z: q.z };
    })
    .filter((p) => clearOfAllRoads(p.x, p.z, 4.8) && getGroundHeight(p.x, p.z) > 0.15);
  const cleanLamps = lampPositions
    .map((l) => {
      const q = pushClearOfRoads(l.x, l.z, 3.1);
      return { ...l, x: q.x, z: q.z };
    })
    .filter((l) => clearOfAllRoads(l.x, l.z, 2.8) && getGroundHeight(l.x, l.z) > 0.15);
  const cleanUmbrellas = umbrellaPositions
    .map((u) => {
      const q = pushClearOfRoads(u.x, u.z, 5.8);
      return { ...u, x: q.x, z: q.z };
    })
    .filter((u) => clearOfAllRoads(u.x, u.z, 5.5) && getGroundHeight(u.x, u.z) > 0.05);

  const { guardrailRuns, guardrailWalls } = buildGuardrailData();

  return {
    buildings,
    colliders,
    guardrailRuns,
    guardrailWalls,
    palmPositions: cleanPalms,
    lampPositions: cleanLamps,
    umbrellaPositions: cleanUmbrellas,
  };
}

export const NPCS: NPCProfile[] = [
  {
    id: 'elena',
    name: 'Elena Vega',
    role: 'Coastal Photographer',
    accentColor: '#ff70a6',
    shirtColor: 0xff6b9d,
    x: -725,
    z: 668,
    rotY: Math.PI * 0.5,
    greetingNodeId: 'greet',
    nodes: {
      greet: {
        id: 'greet',
        speaker: 'Elena Vega',
        text: 'Welcome to the West Beach Pier! Your Bianco Fuji LaFerrari looks unreal against the ocean and the skyline behind you. Want golden hour light or a sprint around the island?',
        choices: [
          { label: 'Set golden sunset light', action: 'set_sunset', nextId: 'ok' },
          { label: 'Neon night mode', action: 'set_night', nextId: 'ok' },
          { label: 'Start Grand Island Tour', action: 'start_race_ocean' },
          { label: 'Just cruising', action: 'close' },
        ],
      },
      ok: {
        id: 'ok',
        speaker: 'Elena Vega',
        text: 'Locked in! Press P for Photo Mode anytime to capture that pearl-white shine.',
        choices: [{ label: 'Awesome', action: 'close' }],
      },
    },
  },
  {
    id: 'marco',
    name: 'Marco Bellini',
    role: 'Airport Tuner',
    accentColor: '#ffca3a',
    shirtColor: 0xe63946,
    x: -420,
    z: 1095,
    rotY: 0,
    greetingNodeId: 'greet',
    nodes: {
      greet: {
        id: 'greet',
        speaker: 'Marco Bellini',
        text: (ctx) =>
          `This 680-meter airport runway is built for 365 km/h! Best speed today: ${Math.round(ctx.maxSpeedKmh)} km/h. Ready to recharge HY-KERS and let that V12 scream?`,
        choices: [
          { label: 'Polish & full HY-KERS charge', action: 'repair_car', nextId: 'ok' },
          { label: 'Start Airport Sprint', action: 'start_race_downtown' },
          { label: 'Switch to rain storm', action: 'set_rain' },
          { label: 'See you later', action: 'close' },
        ],
      },
      ok: {
        id: 'ok',
        speaker: 'Marco Bellini',
        text: 'All tuned! Hold Shift with W down the runway for instant electric boost.',
        choices: [{ label: 'Let’s fly!', action: 'close' }],
      },
    },
  },
  {
    id: 'dante',
    name: 'Dante Cruz',
    role: 'Mountain Runner',
    accentColor: '#2de2e6',
    shirtColor: 0x1d3557,
    x: 110,
    z: -245,
    rotY: -Math.PI * 0.5,
    greetingNodeId: 'greet',
    nodes: {
      greet: {
        id: 'greet',
        speaker: 'Dante Cruz',
        text: 'You made it out to the Salt Lake desert! The northern highway around Mt. Solaria is pure bliss at 280 km/h.',
        choices: [
          { label: 'Start Salt Lake Highway Run', action: 'start_race_bridge' },
          { label: 'Bright midday sun', action: 'set_noon' },
          { label: 'Keep exploring', action: 'close' },
        ],
      },
    },
  },
];

export const RACE_COURSES: Record<'ocean' | 'bridge' | 'downtown', RaceCourse> = {
  ocean: {
    id: 'ocean',
    name: 'Grand Island Ring',
    subtitle: 'Full lap around the entire coastal highway!',
    startHeadingRad: Math.PI,
    checkpoints: [
      { x: -740, z: 260, radius: 22 },
      { x: -760, z: -160, radius: 22 },
      { x: -680, z: -560, radius: 22 },
      { x: -470, z: -900, radius: 22 },
      { x: -120, z: -1240, radius: 24 },
      { x: 540, z: -780, radius: 24 },
      { x: 680, z: 140, radius: 24 },
      { x: 440, z: 920, radius: 24 },
      { x: -180, z: 1010, radius: 24 },
    ],
  },
  bridge: {
    id: 'bridge',
    name: 'Desert Salt Lake Run',
    subtitle: 'Desert airstrip to Mt. Solaria cape!',
    startHeadingRad: Math.PI * 0.5,
    checkpoints: [
      { x: 405, z: -170, radius: 24 },
      { x: 540, z: -480, radius: 22 },
      { x: 540, z: -780, radius: 22 },
      { x: 260, z: -1100, radius: 22 },
      { x: -120, z: -1240, radius: 24 },
    ],
  },
  downtown: {
    id: 'downtown',
    name: 'Airport to Skyline',
    subtitle: 'Max-speed runway pull straight into Downtown Basin!',
    startHeadingRad: Math.PI * 0.42,
    checkpoints: [
      { x: -195, z: 1215, radius: 26 },
      { x: -180, z: 1010, radius: 22 },
      { x: -100, z: 740, radius: 20 },
      { x: 40, z: 460, radius: 20 },
      { x: -380, z: 460, radius: 22 },
    ],
  },
};
