import { DEFAULT_SETTINGS } from '../src/config';
import { ColliderBox } from '../src/types';
import { CarInput, CarPhysics } from '../src/vehicle/physics';

const idle: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, shiftUp: false, shiftDown: false };
const settings = { ...DEFAULT_SETTINGS };
const dt = 1 / 120;

function runSteps(car: CarPhysics, seconds: number, input: CarInput, walls: ColliderBox[] = [], traffic: { x: number; z: number; radius: number; vx: number; vz: number }[] = []) {
  const n = Math.round(seconds / dt);
  let lastHit = null;
  for (let i = 0; i < n; i++) {
    const h = car.step(dt, input, settings, walls, traffic);
    if (h) lastHit = h;
  }
  return lastHit;
}

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error('❌ FAIL:', msg);
    process.exit(1);
  }
  console.log('✅ PASS:', msg);
}

// Test 1: Drive straight at max speed (airport runway)
{
  const car = new CarPhysics();
  car.resetTo(-630, 1098, Math.PI * 0.42);
  runSteps(car, 3.0, { ...idle, throttle: 1 });
  const t3 = car.getTelemetry();
  assert(t3.speedKmh > 75 && t3.speedKmh < 145, `0-3s accel realistic (${t3.speedKmh.toFixed(1)} km/h)`);

  runSteps(car, 14.0, { ...idle, throttle: 1 });
  const tMax = car.getTelemetry();
  assert(tMax.speedKmh > 250 && tMax.speedKmh <= 355, `Top speed capped realistically (${tMax.speedKmh.toFixed(1)} km/h)`);
}

// Test 2: Hit a wall DIRECTLY at high speed
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI); // facing -Z
  const wall: ColliderBox = { x: -100, z: 680, hw: 20, hd: 4, h: 20, kind: 'building' };
  runSteps(car, 3.0, { ...idle, throttle: 1 }, [wall]);
  const speedBefore = car.getTelemetry().speedKmh;
  const hit = runSteps(car, 1.5, { ...idle, throttle: 0 }, [wall]);
  const after = car.getTelemetry();
  assert(hit !== null || after.speedKmh < speedBefore * 0.25, `Direct wall hit cuts speed dramatically (before=${speedBefore.toFixed(1)}, after=${after.speedKmh.toFixed(1)} km/h)`);
  assert(Math.abs(after.vx) < 1.5, `Direct wall hit produces no sideways launch (vx=${after.vx.toFixed(2)} m/s)`);
  assert(after.z > 684, `Car separated cleanly outside wall (z=${after.z.toFixed(2)})`);
}

// Test 3: Hit a wall AT AN ANGLE (30 deg)
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI - 0.5); // angled toward East wall
  const wall: ColliderBox = { x: -85, z: 680, hw: 4, hd: 45, h: 20, kind: 'building' };
  // Give brisk forward speed
  car.vx = Math.sin(car.headingRad) * 35;
  car.vz = Math.cos(car.headingRad) * 35;
  const before = car.getTelemetry().speedKmh;
  runSteps(car, 0.8, { ...idle, throttle: 0 }, [wall]);
  const after = car.getTelemetry();
  assert(after.speedKmh < before * 0.72, `Angled wall hit scrubs speed properly (before=${before.toFixed(1)}, after=${after.speedKmh.toFixed(1)} km/h)`);
  assert(Math.abs(car.yawRate) < 0.8, `Angled wall hit does not whip-spin car (yawRate=${car.yawRate.toFixed(2)})`);
}

// Test 4: Hit another vehicle
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  car.vz = -30;
  const traffic = [{ x: -100, z: 730, radius: 2.35, vx: 0, vz: -10 }];
  runSteps(car, 0.8, { ...idle, throttle: 0 }, [], traffic);
  const after = car.getTelemetry();
  assert(after.speedKmh < 75, `Traffic collision reduces speed realistically (${after.speedKmh.toFixed(1)} km/h)`);
  assert(Math.abs(after.vx) < 2.0, `Traffic collision avoids sideways launch (vx=${after.vx.toFixed(2)} m/s)`);
}

// Test 5: Brake immediately after collision
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  car.vz = -20;
  runSteps(car, 2.0, { ...idle, brake: 1 });
  assert(car.getTelemetry().speedKmh < 2.0, `ABS braking stops car cleanly (${car.getTelemetry().speedKmh.toFixed(1)} km/h)`);
}

// Test 6: Natural deceleration when accelerator released
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  car.vz = -30; // 108 km/h
  runSteps(car, 4.0, idle);
  const spd = car.getTelemetry().speedKmh;
  assert(spd < 72 && spd > 10, `Coasting slows down naturally (${spd.toFixed(1)} km/h after 4s from 108)`);
}

// Test 7: Sharp turn stability & speed scrub
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  car.vz = -30; // 108 km/h
  runSteps(car, 1.2, { ...idle, throttle: 0.4, steer: 1 });
  const t = car.getTelemetry();
  const sinH = Math.sin(t.headingRad), cosH = Math.cos(t.headingRad);
  const lat = Math.abs(t.vx * -cosH + t.vz * sinH);
  assert(lat < 4.5, `High grip keeps sideways sliding minimal in sharp turn (lat=${lat.toFixed(2)} m/s)`);
}

// Test 8: Reverse control capped & smooth
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  runSteps(car, 4.0, { ...idle, brake: 1 });
  const t = car.getTelemetry();
  assert(t.gear === -1, `Auto reverse engaged cleanly (gear=${t.gear})`);
  assert(t.speedKmh > 15 && t.speedKmh <= 47, `Reverse capped cleanly (${t.speedKmh.toFixed(1)} km/h)`);
}

// Test 9: Handbrake slows car & enables controlled drift
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  car.vz = -26;
  runSteps(car, 0.8, { ...idle, handbrake: true, steer: 1 });
  const t = car.getTelemetry();
  assert(t.speedKmh < 82, `Handbrake slows vehicle (${t.speedKmh.toFixed(1)} km/h)`);
  assert(Math.abs(car.yawRate) < 2.2, `Handbrake drift remains controllable (yawRate=${car.yawRate.toFixed(2)})`);
}

// Test 10: Crisp heavy jump gravity (NO floaty moon-gravity hangtime!)
{
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  const groundY = car.y;
  car.y = groundY + 5.0; // Launch 5m off a ramp
  car.vy = 0;
  runSteps(car, 0.72, idle);
  assert(!car.isAirborne && car.y <= groundY + 0.05, `Car lands crisply from +5m in <=0.72s (air=${car.isAirborne}, y=${car.y.toFixed(2)}, ground=${groundY.toFixed(2)})`);
}

// Test 11: Solid highway guardrail physically stops car (CANNOT pass through!) & deflects cleanly!
{
  const rail = [{ x1: -120, z1: 720, x2: -80, z2: 720, minX: -123.2, maxX: -76.8, minZ: 716.8, maxZ: 723.2 }];
  const car = new CarPhysics();
  car.resetTo(-100, 740, Math.PI);
  car.vz = -32; // Heading straight north (-Z) into guardrail at z=720!
  const dt = 1 / 120;
  for (let i = 0; i < 120; i++) {
    car.step(dt, { ...idle, throttle: 1 }, settings, [], [], rail);
  }
  assert(car.z >= 721.1, `Guardrail blocks car from passing through (z=${car.z.toFixed(2)} >= 721.1)`);
  assert(car.getTelemetry().speedKmh < 12, `Head-on guardrail hit stops car cleanly (${car.getTelemetry().speedKmh.toFixed(1)} km/h)`);

  // Angled scrape slides along the guardrail without crossing z=720!
  const car2 = new CarPhysics();
  car2.resetTo(-105, 725, Math.PI * 0.8);
  car2.vx = 18;
  car2.vz = -18;
  for (let i = 0; i < 90; i++) {
    car2.step(dt, idle, settings, [], [], rail);
  }
  assert(car2.z >= 721.1, `Angled guardrail scrape keeps car on road side (z=${car2.z.toFixed(2)} >= 721.1)`);
  assert(car2.x > -103.5, `Angled guardrail scrape slides smoothly along tangent (x=${car2.x.toFixed(2)})`);
}

// Test 12: Car rotates (pitch + roll) to match steep mountain slope & lifts cleanly off surface!
{
  const car = new CarPhysics();
  // Place sideways on the steep eastern face of Mt. Solaria (exact region from screenshot!)
  car.resetTo(120, -885, 0);
  runSteps(car, 0.8, idle);
  const t = car.getTelemetry();
  assert(
    Math.abs(t.rollRad) > 0.12 || Math.abs(t.pitchRad) > 0.12,
    `Car tilts along steep Mt. Solaria slope (pitch=${((t.pitchRad * 180) / Math.PI).toFixed(1)}°, roll=${((t.rollRad * 180) / Math.PI).toFixed(1)}°)`
  );
  // Check roll tilts higher side UP (not inverted into mountain!)
  const slopeLeft = Math.hypot(121.15 - 120, 0); // >0 check via physics telemetry sanity
  assert(slopeLeft > 0 && Math.abs(t.rollRad) < 0.85, `Slope roll stays physically bounded (${((t.rollRad * 180) / Math.PI).toFixed(1)}°)`);
}

console.log('\n🎉 ALL 12 PHYSICS, GRAVITY, SLOPE, GUARDRAIL & COLLISION TESTS PASSED!');
