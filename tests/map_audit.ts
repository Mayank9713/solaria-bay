import {
  distanceToSegment,
  generateCityData,
  getGroundHeight,
  getIslandSignedDist,
  isInInlandLake,
  ROADS,
} from '../src/world/cityLayout';

const city = generateCityData();
let badSlopes = 0;
let badWater = 0;
let badCross = 0;
let badSteps = 0;

console.log(`Auditing ${ROADS.length} roads across entire island...`);
for (const r of ROADS) {
  const dx = r.x2 - r.x1;
  const dz = r.z2 - r.z1;
  const len = Math.hypot(dx, dz);
  const nx = -dz / len;
  const nz = dx / len;
  const hw = r.width * 0.5;
  const steps = Math.max(16, Math.round(len / 4));
  let maxGrade = 0;
  let maxSd = -999;
  let minLake = 999;
  let maxCross = 0;
  let maxStep = 0;
  let prevY = getGroundHeight(r.x1, r.z1);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const cx = r.x1 + dx * t;
    const cz = r.z1 + dz * t;
    const y = getGroundHeight(cx, cz);
    const sd = getIslandSignedDist(cx, cz);
    const lake = isInInlandLake(cx, cz);
    if (sd > maxSd) maxSd = sd;
    if (lake < minLake) minLake = lake;

    const yL = getGroundHeight(cx + nx * (hw + 2.4), cz + nz * (hw + 2.4));
    const yR = getGroundHeight(cx - nx * (hw + 2.4), cz - nz * (hw + 2.4));
    const crossOver = Math.max(yL - y, yR - y);
    if (crossOver > maxCross) maxCross = crossOver;

    if (i > 0) {
      const ds = len / steps;
      const grade = Math.abs(y - prevY) / ds;
      if (grade > maxGrade) maxGrade = grade;
      const step = Math.abs(y - prevY);
      if (step > maxStep) maxStep = step;
    }
    prevY = y;
  }

  if (maxSd > -4 || minLake < 0.04) {
    console.warn(`⚠️ Road in water: ${r.id} sd=${maxSd.toFixed(1)} lake=${minLake.toFixed(2)}`);
    badWater++;
  }
  if (maxGrade > 0.14) {
    console.warn(`⚠️ Steep road: ${r.id} maxGrade=${(maxGrade * 100).toFixed(1)}%`);
    badSlopes++;
  }
  if (maxCross > 0.18) {
    console.warn(`⚠️ Cross-slope poke-through: ${r.id} maxCross=+${maxCross.toFixed(2)}m`);
    badCross++;
  }
  if (maxStep > 0.65) {
    console.warn(`⚠️ Vertical step: ${r.id} maxStep=${maxStep.toFixed(2)}m`);
    badSteps++;
  }
}

let propsOnRoad = 0;
const checkProp = (type: string, list: Array<{ x: number; z: number }>, minExtra: number) => {
  for (const p of list) {
    for (const r of ROADS) {
      const d = distanceToSegment(p.x, p.z, r.x1, r.z1, r.x2, r.z2);
      if (d < r.width * 0.5 + minExtra) {
        console.warn(`⚠️ ${type} too close to ${r.id}: dist=${d.toFixed(2)}m`);
        propsOnRoad++;
      }
    }
  }
};

checkProp('palm', city.palmPositions, 4.5);
checkProp('lamp', city.lampPositions, 2.5);
checkProp('umbrella', city.umbrellaPositions, 5.0);

// Audit EVERY single guardrail segment & post across ALL roads (including Y-merges, pier, airstrip, Mt. Solaria!)
let railsOnRoad = 0;
for (const w of city.guardrailWalls) {
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const px = w.x1 + (w.x2 - w.x1) * t;
    const pz = w.z1 + (w.z2 - w.z1) * t;
    for (const r of ROADS) {
      const d = distanceToSegment(px, pz, r.x1, r.z1, r.x2, r.z2);
      if (d < r.width * 0.5 + 0.5) {
        if (railsOnRoad < 12) {
          console.warn(`⚠️ Guardrail crosses ${r.id} at (${px.toFixed(1)}, ${pz.toFixed(1)}): dist=${d.toFixed(2)}m < ${(r.width * 0.5 + 0.5).toFixed(1)}m`);
        }
        railsOnRoad++;
      }
    }
  }
}

// Audit that Desert Airstrip never overlaps ANY highway or road!
let runwayOverlaps = 0;
const desertStrip = ROADS.find((r) => r.id === 'desert_airstrip');
if (desertStrip) {
  for (let s = 0; s <= 32; s++) {
    const t = s / 32;
    const px = desertStrip.x1 + (desertStrip.x2 - desertStrip.x1) * t;
    const pz = desertStrip.z1 + (desertStrip.z2 - desertStrip.z1) * t;
    for (const r of ROADS) {
      if (r.id === 'desert_airstrip') continue;
      const d = distanceToSegment(px, pz, r.x1, r.z1, r.x2, r.z2);
      if (d < (desertStrip.width + r.width) * 0.5 + 2) {
        console.warn(`⚠️ desert_airstrip overlaps ${r.id} at (${px.toFixed(1)}, ${pz.toFixed(1)}): dist=${d.toFixed(1)}m`);
        runwayOverlaps++;
      }
    }
  }
}

console.log(`Audit done: water=${badWater}, steep(>14%)=${badSlopes}, cross(>0.18m)=${badCross}, steps(>0.65m)=${badSteps}, propsOnRoad=${propsOnRoad}, railsOnRoad=${railsOnRoad}, runwayOverlaps=${runwayOverlaps}`);
console.log(`Counts: palms=${city.palmPositions.length}, lamps=${city.lampPositions.length}, umbrellas=${city.umbrellaPositions.length}, guardrailRuns=${city.guardrailRuns.length}, guardrailWalls=${city.guardrailWalls.length}`);

if (badWater + badSlopes + badCross + badSteps + propsOnRoad + railsOnRoad + runwayOverlaps > 0) {
  process.exit(1);
}
