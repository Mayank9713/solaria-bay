import { CAR_SPECS } from '../config';
import { CarTelemetry, ColliderBox, GameSettings, GuardrailWall } from '../types';
import { getGroundHeight, getNearestRoadSpawn, getSurfaceAt } from '../world/cityLayout';

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
  boost: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
}

export interface CollisionEvent {
  intensity: number; // 0..1
  x: number;
  z: number;
}

export interface TrafficCollider {
  x: number;
  z: number;
  radius: number;
  vx: number;
  vz: number;
}

/**
 * Calibrated 120 Hz fixed-timestep vehicle dynamics engine:
 * - True normal/tangential inelastic collision impulse (no sideways rubber-bouncing!)
 * - Impact-angle-dependent speed absorption & Coulomb scrape friction
 * - Multi-iteration AABB separation so car never wedges inside obstacles
 * - Smooth progressive acceleration, realistic engine braking, crisp ABS brakes
 * - Speed-dependent steering sensitivity with high road tire grip & angular damping
 * - Controlled handbrake drifting only when deliberately triggered
 * - Single authoritative velocity owner (no duplicate movement scripts)
 */
export class CarPhysics {
  public x = -100;
  public y = 0.79;
  public z = 740;
  public vx = 0;
  public vy = 0;
  public vz = 0;
  public headingRad = Math.PI;
  public yawRate = 0;

  public pitchRad = 0;
  public rollRad = 0;
  private pitchVel = 0;
  private rollVel = 0;

  public rpm = CAR_SPECS.idleRpm;
  public gear = 1; // -1=R, 0=N, 1..7
  private shiftCooldown = 0;
  public kersCharge = 1.0;
  public boostActive = false;

  public steeringVisual = 0;
  public wheelSpin: [number, number, number, number] = [0, 0, 0, 0];
  public wheelTravel: [number, number, number, number] = [0, 0, 0, 0];
  public slipRatio = 0;
  public isDrifting = false;
  public isAirborne = false;
  public aeroWingDeploy = 0;
  public airbrake = false;
  public maxSpeedKmh = 0;
  public recentCollisions = 0;
  public surface: CarTelemetry['surface'] = 'road';

  public lastThrottle = 0;
  public lastBrake = 0;
  public lastHandbrake = false;
  public headlightsOn = false;

  private prevSpeedMs = 0;
  private prevLatVel = 0;
  private collisionDecayTimer = 0;
  private postImpactDampTimer = 0;
  private reverseHoldTimer = 0;

  public resetTo(x: number, z: number, headingRad: number): void {
    this.x = x;
    this.z = z;
    const surf = getSurfaceAt(x, z);
    this.surface = surf;
    this.y = Math.max(0.32, Math.max(-0.55, getGroundHeight(x, z)) + (surf === 'road' ? 0.33 : 0.08));
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.headingRad = headingRad;
    this.yawRate = 0;
    this.pitchRad = 0;
    this.rollRad = 0;
    this.pitchVel = 0;
    this.rollVel = 0;
    this.rpm = CAR_SPECS.idleRpm;
    this.gear = 1;
    this.kersCharge = 1.0;
    this.boostActive = false;
    this.slipRatio = 0;
    this.isDrifting = false;
    this.recentCollisions = 0;
    this.postImpactDampTimer = 0;
    this.reverseHoldTimer = 0;
    this.prevSpeedMs = 0;
    this.prevLatVel = 0;
    this.steeringVisual = 0;
  }

  public resetToNearestRoad(): void {
    const spot = getNearestRoadSpawn(this.x, this.z);
    this.resetTo(spot.x, spot.z, spot.headingRad);
  }

  public step(
    dt: number,
    input: CarInput,
    settings: GameSettings,
    colliders: ColliderBox[],
    traffic: TrafficCollider[],
    guardrails: GuardrailWall[] = []
  ): CollisionEvent | null {
    const clampedDt = Math.min(Math.max(dt, 0.0001), 0.025);
    let collisionEvent: CollisionEvent | null = null;

    this.shiftCooldown = Math.max(0, this.shiftCooldown - clampedDt);
    this.postImpactDampTimer = Math.max(0, this.postImpactDampTimer - clampedDt);
    this.collisionDecayTimer += clampedDt;
    if (this.collisionDecayTimer > 12) {
      this.collisionDecayTimer = 0;
      this.recentCollisions = Math.max(0, this.recentCollisions - 1);
    }

    // Smooth responsive steering input (faster center return for crisp control!)
    const steerRate = Math.abs(input.steer) > 0.01 ? 8.2 : 12.5;
    this.steeringVisual += (input.steer - this.steeringVisual) * Math.min(1, steerRate * clampedDt);

    // Authoritative right-handed Y-up vehicle frame:
    // Forward F = (sin(h), 0, cos(h))
    // Driver's Right R = F × UP = (-cos(h), 0, sin(h))
    const sinH = Math.sin(this.headingRad);
    const cosH = Math.cos(this.headingRad);
    const rightX = -cosH;
    const rightZ = sinH;

    let fwdSpeed = this.vx * sinH + this.vz * cosH;
    let latSpeed = this.vx * rightX + this.vz * rightZ;
    const absFwd = Math.abs(fwdSpeed);

    // Surface & wet traction
    this.surface = getSurfaceAt(this.x, this.z);
    let surfaceGrip = 1.0;
    let rollingRes = 0.018;
    if (this.surface === 'sand') {
      surfaceGrip = 0.72;
      rollingRes = 0.075;
    } else if (this.surface === 'grass') {
      surfaceGrip = 0.76;
      rollingRes = 0.062;
    } else if (this.surface === 'water') {
      surfaceGrip = 0.42;
      rollingRes = 0.25;
    } else if (this.surface === 'sidewalk') {
      surfaceGrip = 0.94;
      rollingRes = 0.024;
    }
    const rainPenalty = settings.weather === 'rain' ? 0.78 : settings.weather === 'haze' ? 0.96 : 1.0;
    const grip = surfaceGrip * rainPenalty;

    // Clean, natural Auto Reverse (must come to near stop first before engaging R!)
    let throttle = Math.max(0, Math.min(1, input.throttle));
    let brake = Math.max(0, Math.min(1, input.brake));

    if (settings.transmission === 'auto') {
      if (this.gear >= 1) {
        if (absFwd < 0.85 && brake > 0.2 && throttle < 0.1) {
          this.reverseHoldTimer += clampedDt;
          if (this.reverseHoldTimer >= 0.48) {
            this.gear = -1;
            this.reverseHoldTimer = 0;
          }
        } else {
          this.reverseHoldTimer = 0;
        }
      } else if (this.gear === -1) {
        if (throttle > 0.1 && fwdSpeed > -1.0) {
          this.gear = 1;
          this.reverseHoldTimer = 0;
        }
      }
      if (this.gear === -1) {
        const tmp = throttle;
        throttle = brake;
        brake = tmp;
      }
    } else {
      if (input.shiftUp && this.shiftCooldown <= 0 && this.gear < 7) {
        this.gear = this.gear === 0 ? 1 : this.gear + 1;
        this.shiftCooldown = 0.22;
      }
      if (input.shiftDown && this.shiftCooldown <= 0 && this.gear > -1) {
        this.gear = this.gear - 1;
        this.shiftCooldown = 0.22;
      }
    }

    this.lastThrottle = throttle;
    this.lastBrake = brake;
    this.lastHandbrake = input.handbrake;

    // Gear ratio & realistic RPM coupling
    const ratio =
      this.gear === -1
        ? CAR_SPECS.reverseRatio
        : this.gear === 0
        ? 0
        : CAR_SPECS.gearRatios[Math.max(0, Math.min(6, this.gear - 1))];

    const wheelOmega = absFwd / CAR_SPECS.wheelRadiusRear;
    const coupledRpm =
      ratio !== 0
        ? (wheelOmega * Math.abs(ratio) * CAR_SPECS.finalDrive * 60) / (Math.PI * 2)
        : CAR_SPECS.idleRpm;
    const idleBlendRpm = CAR_SPECS.idleRpm + throttle * 4600;
    const targetRpm = Math.max(
      CAR_SPECS.idleRpm,
      Math.min(
        CAR_SPECS.redlineRpm,
        this.gear === 0 || absFwd < 1.8 ? Math.max(coupledRpm, idleBlendRpm * 0.55) : coupledRpm
      )
    );
    this.rpm += (targetRpm - this.rpm) * Math.min(1, 14 * clampedDt);

    // 7-speed DCT Automatic Shifting
    if (settings.transmission === 'auto' && this.gear >= 1 && this.shiftCooldown <= 0) {
      if (this.rpm >= CAR_SPECS.shiftUpRpm && this.gear < 7 && throttle > 0.2) {
        this.gear++;
        this.shiftCooldown = 0.24;
      } else if (this.rpm <= 3800 && this.gear > 1) {
        this.gear--;
        this.shiftCooldown = 0.2;
      } else if (throttle > 0.85 && this.rpm < 4900 && this.gear > 2) {
        this.gear--;
        this.shiftCooldown = 0.22;
      }
    }

    // Snappy GTA-V supercar launch & progressive torque curve (0–100 km/h in ~2.8s!)
    const maxForwardMs = 97.2; // 350 km/h realistic top speed
    const maxReverseMs = 12.5; // 45 km/h controllable reverse

    const rpmNorm = Math.max(0, Math.min(1, (this.rpm - 1000) / (CAR_SPECS.redlineRpm - 1000)));
    const torqueCurve = 0.78 + 0.22 * Math.sin(rpmNorm * Math.PI * 0.88);
    // Crisp immediate throttle bite off the line (no sluggish 0→20 km/h lag!)
    const launchSmooth = 1.0;

    let accelMs2 = 0;
    this.boostActive = input.boost && this.kersCharge > 0.04 && throttle > 0.1 && this.gear >= 1;

    if (this.gear !== 0 && !this.isAirborne) {
      const wheelTorque =
        CAR_SPECS.engineMaxTorqueNm * torqueCurve * throttle * launchSmooth *
        ratio * CAR_SPECS.finalDrive * CAR_SPECS.drivetrainEfficiency;
      let driveForceN = wheelTorque / CAR_SPECS.wheelRadiusRear;

      if (this.boostActive) {
        driveForceN += 4200 * throttle; // Crisp controllable +2.65 m/s² HY-KERS electric surge
        this.kersCharge = Math.max(0, this.kersCharge - clampedDt * 0.22);
      } else if (brake > 0.15 && absFwd > 4) {
        this.kersCharge = Math.min(1, this.kersCharge + clampedDt * 0.28 * brake);
      } else if (throttle < 0.08 && absFwd > 8) {
        this.kersCharge = Math.min(1, this.kersCharge + clampedDt * 0.06);
      } else {
        this.kersCharge = Math.min(1, this.kersCharge + clampedDt * 0.018);
      }

      // Cap tire traction force so acceleration stays progressive & glued to road
      const maxTireDriveN = CAR_SPECS.mass * (this.boostActive ? 10.6 : 9.4) * grip;
      driveForceN = Math.max(-maxTireDriveN * 0.45, Math.min(maxTireDriveN, driveForceN));

      // Gentle speed-limit taper near top speed
      if (this.gear === -1) {
        const revFactor = Math.max(0, 1 - Math.max(0, -fwdSpeed - 8.5) / (maxReverseMs - 8.5));
        driveForceN = Math.max(-CAR_SPECS.mass * 4.8 * revFactor, Math.min(0, driveForceN));
      } else if (fwdSpeed > maxForwardMs - 10) {
        const topFactor = Math.max(0, (maxForwardMs - fwdSpeed) / 10);
        driveForceN *= topFactor;
      }

      accelMs2 += driveForceN / CAR_SPECS.mass;
    }

    // Effective, responsive ABS braking (~11.5 m/s² decel -> stops from 100 km/h in ~33m!)
    const isBrakingForward = brake > 0.01 && fwdSpeed > 0.05;
    const isBrakingReverse = brake > 0.01 && fwdSpeed < -0.05;
    if (!this.isAirborne && (isBrakingForward || isBrakingReverse)) {
      const brakeDecel = 11.8 * brake * (settings.abs ? grip : grip * 0.92);
      const maxStopDecel = absFwd / clampedDt;
      accelMs2 -= Math.sign(fwdSpeed) * Math.min(brakeDecel, maxStopDecel);
    }

    // Handbrake slows rear cleanly while allowing controlled drift
    if (!this.isAirborne && input.handbrake && absFwd > 0.1) {
      const hbDecel = 5.4 * grip;
      accelMs2 -= Math.sign(fwdSpeed) * Math.min(hbDecel, absFwd / clampedDt);
    }

    // Natural deceleration when accelerator is released (engine braking + rolling + aero drag!)
    const aeroDragN =
      0.5 * CAR_SPECS.airDensity * CAR_SPECS.dragCoeff * CAR_SPECS.frontalArea * fwdSpeed * Math.abs(fwdSpeed);
    const downforceN =
      0.5 * CAR_SPECS.airDensity * CAR_SPECS.downforceFactor * CAR_SPECS.frontalArea * fwdSpeed * fwdSpeed;
    const rollingDecel = 9.81 * rollingRes * (absFwd > 0.08 ? Math.sign(fwdSpeed) : 0);
    const engineBrakeDecel =
      throttle < 0.05 && brake < 0.05 && absFwd > 0.12
        ? Math.sign(fwdSpeed) * (2.6 + (absFwd / 60) * 1.4)
        : 0;

    // Realistic cornering scrub: sharp turns naturally bleed excess speed!
    const turnLoad = Math.abs(this.steeringVisual) * (Math.abs(latSpeed) * 0.18 + Math.min(1, absFwd / 28) * 1.65);
    const cornerScrubDecel = absFwd > 2.5 ? Math.sign(fwdSpeed) * turnLoad : 0;

    // Natural slope gravity along terrain gradient (pulls car downhill & resists steep climbs!)
    const gSinH = Math.sin(this.headingRad);
    const gCosH = Math.cos(this.headingRad);
    let slopeFwd = 0;
    if (!this.isAirborne) {
      const hA = Math.max(-0.55, getGroundHeight(this.x + gSinH * 2.2, this.z + gCosH * 2.2));
      const hB = Math.max(-0.55, getGroundHeight(this.x - gSinH * 2.2, this.z - gCosH * 2.2));
      slopeFwd = (hA - hB) / 4.4;
      const sinPitch = slopeFwd / Math.hypot(1, slopeFwd);
      accelMs2 -= 11.5 * sinPitch;
    }

    // Post-impact short settle damping prevents lingering sliding
    const postDamp = this.postImpactDampTimer > 0 ? 1.8 : 1.0;

    accelMs2 -= aeroDragN / CAR_SPECS.mass;
    accelMs2 -= (rollingDecel + engineBrakeDecel + cornerScrubDecel) * postDamp;

    // Integrate forward velocity cleanly
    fwdSpeed += accelMs2 * clampedDt;

    // Clean standstill clamp when barely creeping on flat ground or holding brake
    if (
      throttle < 0.04 &&
      Math.abs(fwdSpeed) < 0.14 &&
      (brake > 0.08 || (Math.abs(slopeFwd) < 0.08 && Math.abs(fwdSpeed) < 0.06))
    ) {
      fwdSpeed = 0;
    }
    if (this.gear >= 1 && fwdSpeed > maxForwardMs) fwdSpeed = maxForwardMs;
    if (this.gear === -1 && fwdSpeed < -maxReverseMs) fwdSpeed = -maxReverseMs;

    // Active Rear Aero Wing
    const targetWing =
      brake > 0.4 && fwdSpeed > 20 ? 1.0 : Math.max(0, Math.min(0.75, (absFwd - 22) / 38));
    this.aeroWingDeploy += (targetWing - this.aeroWingDeploy) * Math.min(1, 5.5 * clampedDt);
    this.airbrake = brake > 0.4 && fwdSpeed > 20;

    // Responsive GTA-V / Forza-calibrated speed-dependent steering!
    // Snappy instant city turns, silky planted highway carving, effortless drift recovery!
    const speedKmh = Math.hypot(this.vx, this.vz) * 3.6;
    const speedFactor = Math.min(1, absFwd / 3.8);
    const maxTurnRate =
      speedKmh < 35
        ? 2.25 // Crisp parking & instant 90° corners
        : speedKmh < 120
        ? 2.25 - ((speedKmh - 35) / 85) * 0.85 // 2.25 → 1.40 rad/s nimble GTA-V feel
        : Math.max(0.75, 1.4 - ((speedKmh - 120) / 200) * 0.65); // 1.40 → 0.75 rad/s planted highway turns

    const dirSign = fwdSpeed >= -0.25 ? 1 : -1;
    const handbrakeDrift = input.handbrake && absFwd > 6.0;
    const driftBoost = handbrakeDrift ? 1.05 : 1.0;

    // Positive steeringVisual = RIGHT => negative yawRate (decreases headingRad)
    const targetYawRate = -dirSign * this.steeringVisual * maxTurnRate * speedFactor * driftBoost;

    // Instant GTA-V turn-in and strong self-centering when keys released!
    const yawFollowRate = Math.abs(input.steer) > 0.01 ? 14.0 : 18.0;
    this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, yawFollowRate * clampedDt);
    if (Math.abs(input.steer) < 0.01 && Math.abs(this.yawRate) < 0.03) {
      this.yawRate = 0;
    }

    // High lateral tire grip: car tracks its heading cleanly with minimal unwanted sliding!
    if (!this.isAirborne) {
      if (handbrakeDrift) {
        // Controlled tail slide proportional to steering — fully recoverable on release!
        latSpeed *= Math.pow(0.22, clampedDt);
        latSpeed -= Math.sign(this.steeringVisual) * Math.min(2.2, absFwd * 0.08) * clampedDt;
      } else {
        // Strong Pacejka-inspired lateral tire restoration (glued to road!)
        const downforceBonus = 1 + Math.min(0.4, downforceN / 6000);
        const latStiffness = (settings.tcs ? 15.8 : 12.0) * grip * downforceBonus;
        latSpeed *= Math.exp(-latStiffness * clampedDt);
        if (Math.abs(latSpeed) < 0.02) latSpeed = 0;
      }
    }

    // Update heading
    this.headingRad += this.yawRate * clampedDt;
    const newSin = Math.sin(this.headingRad);
    const newCos = Math.cos(this.headingRad);
    const newRightX = -newCos;
    const newRightZ = newSin;

    // Reconstruct authoritative world velocity
    this.vx = newSin * fwdSpeed + newRightX * latSpeed;
    this.vz = newCos * fwdSpeed + newRightZ * latSpeed;

    // Integrate position
    this.x += this.vx * clampedDt;
    this.z += this.vz * clampedDt;

    // Soft ocean perimeter boundary across the full 2.3 × 3.0 km island
    const maxX = 960;
    const maxZ = 1440;
    if (this.x < -maxX) {
      this.x = -maxX;
      this.vx = Math.max(0, this.vx * 0.15);
      this.vz *= 0.72;
    } else if (this.x > maxX) {
      this.x = maxX;
      this.vx = Math.min(0, this.vx * 0.15);
      this.vz *= 0.72;
    }
    if (this.z < -maxZ) {
      this.z = -maxZ;
      this.vz = Math.max(0, this.vz * 0.15);
      this.vx *= 0.72;
    } else if (this.z > maxZ) {
      this.z = maxZ;
      this.vz = Math.min(0, this.vz * 0.15);
      this.vx *= 0.72;
    }

    // =========================================================================
    // REALISTIC TIGHT INELASTIC COLLISIONS (true 1.25m car clearance, NO invisible force field!)
    // =========================================================================
    const carRadius = 1.26; // Matches real LaFerrari 2.0m body width (half-width ≈ 1.0m)
    const skinGap = 0.02;

    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (this.y > (c.yBase ?? 0) + c.h + 1.0) continue;

        const minX = c.x - c.hw;
        const maxXBox = c.x + c.hw;
        const minZ = c.z - c.hd;
        const maxZBox = c.z + c.hd;

        const closestX = Math.max(minX, Math.min(this.x, maxXBox));
        const closestZ = Math.max(minZ, Math.min(this.z, maxZBox));
        let dx = this.x - closestX;
        let dz = this.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq >= carRadius * carRadius) continue;

        // Handle case where center accidentally penetrated deep inside AABB
        let nx = 0;
        let nz = 0;
        let pen = 0;
        if (distSq < 1e-6) {
          const dLeft = Math.abs(this.x - minX);
          const dRight = Math.abs(maxXBox - this.x);
          const dTop = Math.abs(this.z - minZ);
          const dBot = Math.abs(maxZBox - this.z);
          const m = Math.min(dLeft, dRight, dTop, dBot);
          if (m === dLeft) nx = -1;
          else if (m === dRight) nx = 1;
          else if (m === dTop) nz = -1;
          else nz = 1;
          pen = m + carRadius + skinGap;
        } else {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
          pen = carRadius - dist + skinGap;
        }

        // Separate cleanly out of wall
        this.x += nx * pen;
        this.z += nz * pen;

        // Decompose velocity into Normal (into wall) and Tangential (along wall)
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          const totalSpd = Math.hypot(this.vx, this.vz);
          const headOnRatio = totalSpd > 0.1 ? impactSpeed / totalSpd : 1.0;

          // Tangent unit vector
          const tx = -nz;
          const tz = nx;
          let vt = this.vx * tx + this.vz * tz;

          // Near-zero restitution (real cars crumple/absorb energy instead of bouncing sideways!)
          const restitution = impactSpeed > 10 ? 0.015 : 0.035;
          const newVn = impactSpeed * restitution;

          // Strong Coulomb friction along wall + heavy energy loss on direct hits!
          const scrapeFriction = Math.min(0.86, 0.24 + headOnRatio * 0.56 + impactSpeed * 0.009);
          vt *= 1 - scrapeFriction;

          // Direct head-on crash absorbs extra forward speed cleanly
          if (headOnRatio > 0.68 && impactSpeed > 4.0) {
            vt *= 0.22;
          }

          this.vx = nx * newVn + tx * vt;
          this.vz = nz * newVn + tz * vt;

          // Kill residual rotational whip immediately on collision!
          this.yawRate *= 0.12;
          this.postImpactDampTimer = 0.28;

          const intensity = Math.min(1, impactSpeed / 24);
          if (iter === 0 && intensity > 0.08) {
            collisionEvent = { intensity, x: closestX, z: closestZ };
            this.recentCollisions++;
          }
        }
      }
    }

    // Solid Highway Guardrail Segment Collision (prevents passing through ANY curved or straight rail!)
    if (guardrails.length > 0) {
      const railCarRadius = 1.24;
      const railRadiusSq = railCarRadius * railCarRadius;
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < guardrails.length; i++) {
          const g = guardrails[i];
          if (this.x < g.minX || this.x > g.maxX || this.z < g.minZ || this.z > g.maxZ) continue;
          const sdx = g.x2 - g.x1;
          const sdz = g.z2 - g.z1;
          const lenSq = sdx * sdx + sdz * sdz;
          if (lenSq < 1e-6) continue;
          let t = ((this.x - g.x1) * sdx + (this.z - g.z1) * sdz) / lenSq;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          const cx = g.x1 + sdx * t;
          const cz = g.z1 + sdz * t;
          const dx = this.x - cx;
          const dz = this.z - cz;
          const distSq = dx * dx + dz * dz;
          if (distSq >= railRadiusSq) continue;

          let nx = 0;
          let nz = 0;
          let pen = 0;
          if (distSq < 1e-6) {
            const len = Math.sqrt(lenSq);
            nx = -sdz / len;
            nz = sdx / len;
            pen = railCarRadius + 0.04;
          } else {
            const dist = Math.sqrt(distSq);
            nx = dx / dist;
            nz = dz / dist;
            pen = railCarRadius - dist + 0.025;
          }

          // Push car firmly back off the rail so it can NEVER tunnel or pass through!
          this.x += nx * pen;
          this.z += nz * pen;

          // Real highway guardrail scrape: near-zero bounce, smooth glide along curved tangent!
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            const impactSpeed = -vn;
            const totalSpd = Math.hypot(this.vx, this.vz);
            const headOnRatio = totalSpd > 0.1 ? impactSpeed / totalSpd : 1.0;
            const tx = -nz;
            const tz = nx;
            let vt = this.vx * tx + this.vz * tz;

            const restitution = impactSpeed > 10 ? 0.04 : 0.06;
            const newVn = impactSpeed * restitution;
            const scrapeFriction = Math.min(0.84, 0.18 + headOnRatio * 0.56 + impactSpeed * 0.008);
            vt *= 1 - scrapeFriction;
            if (headOnRatio > 0.65 && impactSpeed > 4.0) {
              vt *= 0.28;
            }

            this.vx = nx * newVn + tx * vt;
            this.vz = nz * newVn + tz * vt;
            this.yawRate *= 0.22;
            this.postImpactDampTimer = 0.2;

            const intensity = Math.min(1, impactSpeed / 24);
            if (pass === 0 && intensity > 0.08 && (!collisionEvent || intensity > collisionEvent.intensity)) {
              collisionEvent = { intensity, x: cx, z: cz };
              this.recentCollisions++;
            }
          }
        }
      }
    }

    // True door-to-door traffic box collision (NO phantom air gap on the sides of cars!)
    // Uses exact half-width (0.94m) vs traffic vehicle's own width/length oriented frame!
    for (let i = 0; i < traffic.length; i++) {
      const t = traffic[i];
      const tSpeed = Math.hypot(t.vx, t.vz);
      // Determine traffic heading from velocity (fallback to axis-aligned box)
      const isBus = t.radius > 3.5;
      const tDirX = tSpeed > 0.5 ? t.vx / tSpeed : 0;
      const tDirZ = tSpeed > 0.5 ? t.vz / tSpeed : 1;
      const tRightX = -tDirZ;
      const tRightZ = tDirX;

      const tHalfLen = isBus ? 4.4 : 2.18;
      const tHalfWid = isBus ? 1.18 : 0.94;
      const myHalfWid = 0.96;

      const relX = this.x - t.x;
      const relZ = this.z - t.z;
      // Project player center into traffic car's local forward/side coordinates
      const localFwd = relX * tDirX + relZ * tDirZ;
      const localSide = relX * tRightX + relZ * tRightZ;

      const clampedFwd = Math.max(-tHalfLen, Math.min(tHalfLen, localFwd));
      const clampedSide = Math.max(-tHalfWid, Math.min(tHalfWid, localSide));
      const diffFwd = localFwd - clampedFwd;
      const diffSide = localSide - clampedSide;
      const dSq = diffFwd * diffFwd + diffSide * diffSide;

      if (dSq < myHalfWid * myHalfWid) {
        let nx = 0, nz = 0, overlap = 0;
        if (dSq < 1e-6) {
          nx = tRightX * (localSide >= 0 ? 1 : -1);
          nz = tRightZ * (localSide >= 0 ? 1 : -1);
          overlap = myHalfWid + 0.05;
        } else {
          const d = Math.sqrt(dSq);
          const lnx = diffFwd / d;
          const lnz = diffSide / d;
          nx = tDirX * lnx + tRightX * lnz;
          nz = tDirZ * lnx + tRightZ * lnz;
          overlap = myHalfWid - d + 0.02;
        }

        this.x += nx * overlap;
        this.z += nz * overlap;

        const rvx = this.vx - t.vx;
        const rvz = this.vz - t.vz;
        const rvn = rvx * nx + rvz * nz;
        if (rvn < 0) {
          const impactSpeed = -rvn;
          const tx = -nz;
          const tz = nx;
          const rvt = rvx * tx + rvz * tz;

          const restitution = 0.04;
          const impulseN = -(1 + restitution) * rvn * 0.62;
          this.vx += impulseN * nx;
          this.vz += impulseN * nz;

          const dampT = rvt * 0.42;
          this.vx -= dampT * tx;
          this.vz -= dampT * tz;

          const speedDrop = Math.max(0.32, 1 - Math.min(0.65, impactSpeed * 0.022));
          this.vx *= speedDrop;
          this.vz *= speedDrop;

          this.yawRate *= 0.18;
          this.postImpactDampTimer = 0.22;

          const intensity = Math.min(1, impactSpeed / 22);
          if (intensity > 0.08) {
            collisionEvent = { intensity, x: t.x, z: t.z };
            this.recentCollisions++;
          }
        }
      }
    }

    // Re-sync post-collision forward/lateral speed for clean telemetry & suspension
    const postFwd = this.vx * newSin + this.vz * newCos;
    const postLat = this.vx * newRightX + this.vz * newRightZ;

    // Ground contact, full 3D terrain slope sampling & crisp GTA-V gravity!
    const groundCenter = Math.max(-0.55, getGroundHeight(this.x, this.z));
    const slopeAhead = Math.max(-0.55, getGroundHeight(this.x + newSin * 2.2, this.z + newCos * 2.2));
    const slopeBehind = Math.max(-0.55, getGroundHeight(this.x - newSin * 2.2, this.z - newCos * 2.2));
    // Local +X is LEFT side of car (newLeftX = newCos, newLeftZ = -newSin)
    const slopeLeft = Math.max(-0.55, getGroundHeight(this.x + newCos * 1.15, this.z - newSin * 1.15));
    const slopeRight = Math.max(-0.55, getGroundHeight(this.x - newCos * 1.15, this.z + newSin * 1.15));

    // Exact right-handed Euler slopes matching laferrari.ts (X pitch: nose up = negative; Z roll: left up = positive!)
    const rawTerrainPitch = Math.max(-0.78, Math.min(0.78, -Math.atan2(slopeAhead - slopeBehind, 4.4)));
    const rawTerrainRoll = Math.max(-0.78, Math.min(0.78, Math.atan2(slopeLeft - slopeRight, 2.3)));

    // Anti-clip lift along steep mountain faces so the car's sills & rear diffuser never bury into slopes!
    const tiltMag = Math.min(0.82, Math.hypot(rawTerrainPitch, rawTerrainRoll));
    const slopeLift = this.surface === 'road' ? 0 : Math.sin(tiltMag) * 0.42;
    const roadOffset = this.surface === 'road' ? 0.33 : 0.08;
    const targetY = Math.max(0.32, groundCenter + roadOffset + slopeLift);

    if (this.y < targetY) {
      this.y = targetY;
      this.vy = 0;
      this.isAirborne = false;
    } else if (this.y > targetY + 0.14) {
      // Heavy realistic arcade gravity (24.5 m/s² — punchy crisp landings, zero float!)
      this.isAirborne = true;
      this.vy -= 24.5 * clampedDt;
      this.y += this.vy * clampedDt;
      if (this.y <= targetY) {
        this.y = targetY;
        this.vy = 0;
        this.isAirborne = false;
      }
    } else {
      // Stay firmly planted over small bumps and crests!
      this.isAirborne = false;
      this.y = targetY;
      this.vy = 0;
    }

    // Subtle lateral downhill gravity pull on steep mountain side-slopes (>18%)
    if (!this.isAirborne && this.surface !== 'road') {
      const sinRoll = Math.sin(rawTerrainRoll);
      if (Math.abs(sinRoll) > 0.18) {
        // Positive roll = left side higher -> gravity pulls RIGHT (-newLeftX = -newCos, -newLeftZ = +newSin)
        this.vx -= newCos * sinRoll * 4.5 * clampedDt;
        this.vz += newSin * sinRoll * 4.5 * clampedDt;
      }
    }

    // Per-wheel terrain sample for grounded visual wheel travel
    const hw = CAR_SPECS.trackFront * 0.5;
    const hf = CAR_SPECS.wheelbase * 0.5;
    const sampleY = (lx: number, lz: number) =>
      Math.max(-0.55, getGroundHeight(this.x + newSin * lz + newRightX * lx, this.z + newCos * lz + newRightZ * lx)) -
      groundCenter;
    const corners: [number, number][] = [
      [hw, hf],
      [-hw, hf],
      [hw, -hf],
      [-hw, -hf],
    ];
    for (let i = 0; i < 4; i++) {
      const targetTravel = Math.max(-0.07, Math.min(0.07, sampleY(corners[i][0], corners[i][1])));
      this.wheelTravel[i] += (targetTravel - this.wheelTravel[i]) * Math.min(1, 18 * clampedDt);
    }

    // Smooth critically-damped 3D chassis alignment + weight transfer (pitch & roll)
    const speedDelta = Math.max(-25, Math.min(25, (postFwd - this.prevSpeedMs) / clampedDt));
    const latAccel = Math.max(-22, Math.min(22, (postLat - this.prevLatVel) / clampedDt + postFwd * this.yawRate));
    this.prevSpeedMs = postFwd;
    this.prevLatVel = postLat;

    const airPitch = Math.max(-0.42, Math.min(0.42, -Math.atan2(this.vy, Math.max(8, Math.abs(postFwd)))));
    const targetPitch = this.isAirborne
      ? airPitch
      : rawTerrainPitch + Math.max(-0.042, Math.min(0.042, -speedDelta * 0.0024));
    const targetRoll = this.isAirborne
      ? 0
      : rawTerrainRoll + Math.max(-0.052, Math.min(0.052, -latAccel * 0.0018));

    const springK = 140;
    const dampC = 21.5; // crisp, critically damped terrain hug — zero lag & zero oscillation!
    this.pitchVel += ((targetPitch - this.pitchRad) * springK - this.pitchVel * dampC) * clampedDt;
    this.pitchRad += this.pitchVel * clampedDt;
    this.rollVel += ((targetRoll - this.rollRad) * springK - this.rollVel * dampC) * clampedDt;
    this.rollRad += this.rollVel * clampedDt;

    // Wheel spin matching true ground speed
    const dSpinF = (postFwd / CAR_SPECS.wheelRadiusFront) * clampedDt;
    const dSpinR = (postFwd / CAR_SPECS.wheelRadiusRear) * clampedDt;
    this.wheelSpin[0] += dSpinF;
    this.wheelSpin[1] += dSpinF;
    this.wheelSpin[2] += input.handbrake ? 0 : dSpinR;
    this.wheelSpin[3] += input.handbrake ? 0 : dSpinR;

    // Tire slip readout for smoke/screech (only during real drift/handbrake!)
    const lateralSlip = Math.min(1, Math.abs(postLat) / 8.5);
    const handbrakeSlip = input.handbrake && Math.abs(postFwd) > 6 ? 0.9 : 0;
    this.slipRatio = Math.max(lateralSlip, handbrakeSlip);
    this.isDrifting = this.slipRatio > 0.36 && Math.abs(postFwd) > 6;

    const kmh = Math.hypot(this.vx, this.vz) * 3.6;
    if (kmh > this.maxSpeedKmh) this.maxSpeedKmh = kmh;

    return collisionEvent;
  }

  public getTelemetry(): CarTelemetry {
    const speedMs = Math.hypot(this.vx, this.vz);
    return {
      speedMs,
      speedKmh: speedMs * 3.6,
      rpm: this.rpm,
      redline: CAR_SPECS.redlineRpm,
      gear: this.gear,
      throttle: this.lastThrottle,
      brake: this.lastBrake,
      steering: this.steeringVisual,
      handbrake: this.lastHandbrake,
      boostActive: this.boostActive,
      kersCharge: this.kersCharge,
      slipRatio: this.slipRatio,
      isAirborne: this.isAirborne,
      isDrifting: this.isDrifting,
      headingRad: this.headingRad,
      pitchRad: this.pitchRad,
      rollRad: this.rollRad,
      aeroWingDeploy: this.aeroWingDeploy,
      airbrake: this.airbrake,
      headlightsOn: this.headlightsOn,
      x: this.x,
      y: this.y,
      z: this.z,
      vx: this.vx,
      vz: this.vz,
      wheelSpin: [...this.wheelSpin] as [number, number, number, number],
      wheelTravel: [...this.wheelTravel] as [number, number, number, number],
      surface: this.surface,
    };
  }
}
