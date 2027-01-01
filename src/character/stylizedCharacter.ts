import * as THREE from 'three';

/**
 * Custom Original Stylized Tactical-Jacket Character (inspired by user reference):
 * - Spiky jet-black hair with layered bangs, side locks & amber-gold eyes
 * - Low rear ponytail with gold metallic clasp + twin flowing black ribbons (real spring-damper physics!)
 * - Cropped matte charcoal-black tactical jacket with raised collar, chest pockets, rolled cuffs & silver back harness emblem
 * - Pale silver-white high-neck undershirt with gold dog-tag pendant
 * - Black fingerless tactical gloves, waist belt with silver buckle, right-thigh holster strap, slim dark trousers & boots
 * - Full articulated GTA-V/VI-style physics locomotion: momentum, inertia, turn banking, forward sprint lean,
 *   counter-rotating pelvis/torso, velocity-matched knee/arm swing, breathing idle & terrain-grounded height!
 */
export class StylizedCharacter {
  public readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly headGroup = new THREE.Group();

  // Articulated limb pivots
  private readonly lShoulder = new THREE.Group();
  private readonly rShoulder = new THREE.Group();
  private readonly lElbow = new THREE.Group();
  private readonly rElbow = new THREE.Group();
  private readonly lHip = new THREE.Group();
  private readonly rHip = new THREE.Group();
  private readonly lKnee = new THREE.Group();
  private readonly rKnee = new THREE.Group();

  // Secondary-physics hair & ribbons
  private readonly ponytailPivot = new THREE.Group();
  private readonly ribbonLPivot = new THREE.Group();
  private readonly ribbonRPivot = new THREE.Group();
  private tailPitch = 0.28;
  private tailPitchVel = 0;
  private tailRoll = 0;
  private tailRollVel = 0;
  private ribPhase = 0;

  // Physics locomotion state
  public vx = 0;
  public vz = 0;
  public yaw = Math.PI;
  public yawRate = 0;
  private stridePhase = 0;
  private breathPhase = 0;
  private leanPitch = 0;
  private leanRoll = 0;
  private prevSpeed = 0;

  constructor() {
    this.root.add(this.body);

    // Materials — rich matte cloth, brushed silver metal, warm skin & jet-black hair
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf6d8c3, roughness: 0.62, metalness: 0.0 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.88, metalness: 0.02 });
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0x1f232b, roughness: 0.82, metalness: 0.06 });
    const jacketTrimMat = new THREE.MeshStandardMaterial({ color: 0x353c48, roughness: 0.68, metalness: 0.12 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0xdce1e8, roughness: 0.6, metalness: 0.05 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: 0.78, metalness: 0.05 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x14161b, roughness: 0.65, metalness: 0.1 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x13151a, roughness: 0.46, metalness: 0.22 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe6bf55, roughness: 0.25, metalness: 0.88 });
    const silverMat = new THREE.MeshStandardMaterial({ color: 0xc2cbd6, roughness: 0.3, metalness: 0.78 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xdca82c }); // Amber-gold eyes!
    const pupilMat = new THREE.MeshBasicMaterial({ color: 0x111216 });
    const whiteMat = new THREE.MeshBasicMaterial({ color: 0xf8f9fb });

    // ─── HIPS / PELVIS (y = 0.96m above ground) ───
    this.hips.position.set(0, 0.96, 0);
    this.body.add(this.hips);

    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.14, 0.19), pantsMat);
    this.hips.add(pelvis);

    // Tactical waist belt + silver buckle + side utility pouch
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.315, 0.05, 0.205), gloveMat);
    belt.position.y = 0.045;
    this.hips.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.052, 0.03), silverMat);
    buckle.position.set(0, 0.045, 0.10);
    this.hips.add(buckle);
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, 0.09), jacketTrimMat);
    pouch.position.set(-0.175, -0.02, 0.0);
    this.hips.add(pouch);

    // Subtle gold waist tag accent on right hip
    const hipTag = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.09, 0.03), goldMat);
    hipTag.position.set(-0.165, -0.07, 0.08);
    hipTag.rotation.z = -0.15;
    this.hips.add(hipTag);

    // ─── TORSO / CROPPED TACTICAL JACKET ───
    this.torso.position.set(0, 0.08, 0);
    this.hips.add(this.torso);

    // Slim pale-silver high-neck undershirt core
    const shirtCore = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.125, 0.44, 10), shirtMat);
    shirtCore.scale.set(1.06, 1, 0.72);
    shirtCore.position.y = 0.21;
    this.torso.add(shirtCore);

    // High compression collar
    const innerCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.088, 0.09, 10), shirtMat);
    innerCollar.position.y = 0.46;
    this.torso.add(innerCollar);
    const collarGoldLine = new THREE.Mesh(new THREE.TorusGeometry(0.081, 0.008, 6, 16), goldMat);
    collarGoldLine.rotation.x = Math.PI / 2;
    collarGoldLine.position.y = 0.47;
    this.torso.add(collarGoldLine);

    // Gold dog-tag necklace resting on chest!
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.006, 6, 16, Math.PI), goldMat);
    chain.position.set(0, 0.40, 0.09);
    chain.rotation.x = Math.PI * 0.62;
    this.torso.add(chain);
    const tag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.052, 0.01), goldMat);
    tag.position.set(0, 0.295, 0.12);
    this.torso.add(tag);

    // Cropped charcoal jacket left/right front panels (showing silver shirt down the center!)
    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.36, 0.21), jacketMat);
      panel.position.set(side * 0.115, 0.26, -0.005);
      this.torso.add(panel);

      // Chest pocket & silver button
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.075, 0.025), jacketTrimMat);
      pocket.position.set(side * 0.12, 0.31, 0.102);
      this.torso.add(pocket);
      const snap = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), silverMat);
      snap.position.set(side * 0.12, 0.30, 0.118);
      this.torso.add(snap);

      // Raised flared jacket lapel/collar
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.12, 0.09), jacketMat);
      lapel.position.set(side * 0.095, 0.46, 0.045);
      lapel.rotation.z = side * -0.22;
      lapel.rotation.x = 0.22;
      this.torso.add(lapel);
    }

    // Cropped tapered charcoal jacket back shell + signature silver geometric X-harness emblem!
    const backShell = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.155, 0.36, 10), jacketMat);
    backShell.scale.set(1.06, 1.0, 0.56);
    backShell.position.set(0, 0.265, -0.056);
    this.torso.add(backShell);

    // Rounded shoulder caps softening the jacket silhouette
    for (const s of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), jacketMat);
      cap.scale.set(1.05, 0.92, 0.92);
      cap.position.set(s * 0.20, 0.39, 0);
      this.torso.add(cap);
    }

    const emblemPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.048, 0.022, 6), silverMat);
    emblemPlate.rotation.x = Math.PI / 2;
    emblemPlate.position.set(0, 0.31, -0.145);
    this.torso.add(emblemPlate);
    for (const s of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.26, 0.018), silverMat);
      strap.position.set(s * 0.062, 0.28, -0.142);
      strap.rotation.z = s * 0.48;
      this.torso.add(strap);
    }

    // ─── HEAD, EYES & SPIKY JET-BLACK HAIR ───
    this.headGroup.position.set(0, 0.50, 0);
    this.torso.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.064, 0.09, 10), skinMat);
    neck.position.y = 0.01;
    this.headGroup.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.128, 16, 14), skinMat);
    head.scale.set(0.95, 1.06, 0.96);
    head.position.y = 0.145;
    this.headGroup.add(head);

    // Subtle sculpted anime chin
    const chin = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.08, 8), skinMat);
    chin.rotation.x = Math.PI;
    chin.scale.set(1.0, 0.85, 0.72);
    chin.position.set(0, 0.035, 0.048);
    this.headGroup.add(chin);

    // Expressive amber-gold eyes
    for (const side of [-1, 1]) {
      const sclera = new THREE.Mesh(new THREE.PlaneGeometry(0.044, 0.026), whiteMat);
      sclera.position.set(side * 0.048, 0.135, 0.116);
      sclera.rotation.y = side * 0.24;
      this.headGroup.add(sclera);

      const iris = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.024), eyeMat);
      iris.position.set(side * 0.047, 0.135, 0.119);
      iris.rotation.y = side * 0.24;
      this.headGroup.add(iris);

      const pupil = new THREE.Mesh(new THREE.PlaneGeometry(0.011, 0.016), pupilMat);
      pupil.position.set(side * 0.047, 0.134, 0.121);
      pupil.rotation.y = side * 0.24;
      this.headGroup.add(pupil);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.01, 0.012), hairMat);
      brow.position.set(side * 0.048, 0.158, 0.114);
      brow.rotation.z = side * -0.1;
      this.headGroup.add(brow);
    }

    // Layered spiky jet-black hair crown
    const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat);
    hairCap.position.set(0, 0.16, -0.01);
    hairCap.scale.set(1.0, 1.05, 1.06);
    this.headGroup.add(hairCap);

    // Back hair volume covering nape
    const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.132, 12, 10), hairMat);
    hairBack.position.set(0, 0.12, -0.048);
    hairBack.scale.set(0.95, 1.05, 0.85);
    this.headGroup.add(hairBack);

    // Swept front bangs & cheek-framing spikes
    const bangSpecs: Array<[number, number, number, number, number, number, number]> = [
      [-0.085, 0.19, 0.095, 0.045, 0.11, 0.18, 0.35],
      [-0.04, 0.20, 0.115, 0.042, 0.10, 0.22, 0.12],
      [0.01, 0.20, 0.118, 0.044, 0.11, 0.25, -0.08],
      [0.055, 0.195, 0.108, 0.042, 0.10, 0.24, -0.2],
      [0.095, 0.185, 0.082, 0.044, 0.11, 0.14, -0.4],
      [-0.12, 0.125, 0.025, 0.036, 0.12, -0.05, 0.18],
      [0.12, 0.125, 0.025, 0.036, 0.12, -0.05, -0.18],
      [0.0, 0.285, -0.02, 0.055, 0.11, -0.55, 0.0],
      [-0.07, 0.275, -0.03, 0.048, 0.10, -0.48, 0.32],
      [0.07, 0.275, -0.03, 0.048, 0.10, -0.48, -0.32],
      // Layered nape & back hair locks so rear view looks organically feathered (not helmet-round!)
      [-0.09, 0.11, -0.115, 0.046, 0.12, 0.28, 0.22],
      [-0.03, 0.10, -0.132, 0.048, 0.13, 0.34, 0.08],
      [0.03, 0.10, -0.132, 0.048, 0.13, 0.34, -0.08],
      [0.09, 0.11, -0.115, 0.046, 0.12, 0.28, -0.22],
      [-0.06, 0.18, -0.135, 0.052, 0.11, 0.55, 0.18],
      [0.06, 0.18, -0.135, 0.052, 0.11, 0.55, -0.18],
      [0.0, 0.21, -0.138, 0.056, 0.12, 0.62, 0.0],
    ];
    for (const [bx, by, bz, br, bh, rx, rz] of bangSpecs) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(br, bh, 6), hairMat);
      spike.position.set(bx, by, bz);
      spike.rotation.set(rx + Math.PI, 0, rz);
      this.headGroup.add(spike);
    }

    // ─── LOW PONYTAIL, GOLD CLASP & TWIN FLOWING BLACK RIBBONS (SECONDARY PHYSICS!) ───
    this.ponytailPivot.position.set(0, 0.065, -0.125);
    this.headGroup.add(this.ponytailPivot);

    const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.068, 10), goldMat);
    clasp.position.set(0, -0.03, -0.015);
    clasp.rotation.x = 0.24;
    this.ponytailPivot.add(clasp);

    // Ponytail strand
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.42, 7), hairMat);
    tail.position.set(0, -0.25, -0.055);
    tail.rotation.x = Math.PI + 0.16;
    this.ponytailPivot.add(tail);

    // Twin flowing black trailing ribbons (match reference silhouette!)
    this.ribbonLPivot.position.set(-0.024, -0.06, -0.025);
    this.ribbonRPivot.position.set(0.024, -0.06, -0.025);
    this.ponytailPivot.add(this.ribbonLPivot, this.ribbonRPivot);

    const ribGeo = new THREE.BoxGeometry(0.026, 0.56, 0.008);
    ribGeo.translate(0, -0.28, 0);
    const ribL = new THREE.Mesh(ribGeo, hairMat);
    ribL.rotation.z = -0.14;
    this.ribbonLPivot.add(ribL);
    const ribR = new THREE.Mesh(ribGeo, hairMat);
    ribR.rotation.z = 0.14;
    this.ribbonRPivot.add(ribR);

    // Subtle gold ribbon tips
    const tipGeo = new THREE.BoxGeometry(0.028, 0.028, 0.01);
    const tipL = new THREE.Mesh(tipGeo, goldMat);
    tipL.position.set(0, -0.55, 0);
    ribL.add(tipL);
    const tipR = new THREE.Mesh(tipGeo, goldMat);
    tipR.position.set(0, -0.55, 0);
    ribR.add(tipR);

    // ─── ARTICULATED ARMS (JACKET SLEEVES + ROLLED CUFFS + FINGERLESS GLOVES!) ───
    const buildArm = (shoulder: THREE.Group, elbow: THREE.Group, side: -1 | 1) => {
      shoulder.position.set(side * 0.215, 0.39, 0);
      this.torso.add(shoulder);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.048, 0.27, 8), jacketMat);
      upper.position.y = -0.135;
      shoulder.add(upper);

      // Rolled light-silver cuff at elbow
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.052, 0.052, 8), shirtMat);
      cuff.position.y = -0.255;
      shoulder.add(cuff);

      elbow.position.set(0, -0.27, 0);
      shoulder.add(elbow);

      // Forearm skin -> black fingerless tactical glove
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.033, 0.22, 8), skinMat);
      forearm.position.y = -0.11;
      elbow.add(forearm);

      const glove = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.082, 0.048), gloveMat);
      glove.position.y = -0.255;
      elbow.add(glove);

      const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.034), skinMat);
      fingers.position.y = -0.305;
      elbow.add(fingers);
    };
    buildArm(this.lShoulder, this.lElbow, 1);
    buildArm(this.rShoulder, this.rElbow, -1);

    // ─── ARTICULATED LEGS (SLIM TROUSERS + THIGH HOLSTER + BOOTS!) ───
    const buildLeg = (hip: THREE.Group, knee: THREE.Group, side: -1 | 1) => {
      hip.position.set(side * 0.095, -0.04, 0);
      this.hips.add(hip);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.058, 0.44, 9), pantsMat);
      thigh.position.y = -0.22;
      hip.add(thigh);

      // Right-thigh tactical holster strap (matches reference!)
      if (side === -1) {
        const strap = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.012, 6, 14), gloveMat);
        strap.rotation.x = Math.PI / 2;
        strap.position.y = -0.18;
        hip.add(strap);
        const holster = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.13, 0.078), jacketTrimMat);
        holster.position.set(-0.076, -0.19, 0.0);
        hip.add(holster);
      }

      knee.position.set(0, -0.44, 0);
      hip.add(knee);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.044, 0.42, 9), pantsMat);
      shin.position.y = -0.21;
      knee.add(shin);

      const bootShaft = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.10, 0.19), bootMat);
      bootShaft.position.set(0, -0.44, 0.036);
      knee.add(bootShaft);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.028, 0.21), gloveMat);
      sole.position.set(0, -0.485, 0.038);
      knee.add(sole);
    };
    buildLeg(this.lHip, this.lKnee, 1);
    buildLeg(this.rHip, this.rKnee, -1);

    // Subtle soft contact shadow disc grounded under boots
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 16),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.02;
    this.root.add(shadowDisc);
  }

  public resetTo(x: number, y: number, z: number, yaw: number): void {
    this.root.position.set(x, y, z);
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.yawRate = 0;
    this.leanPitch = 0;
    this.leanRoll = 0;
    this.prevSpeed = 0;
    this.tailPitch = 0.22;
    this.tailPitchVel = 0;
    this.tailRoll = 0;
    this.tailRollVel = 0;
  }

  public updatePhysics(
    dt: number,
    timeSec: number,
    fwdInput: number, // -1..1
    turnInput: number, // +1 left, -1 right
    sprint: boolean,
    getGroundY: (x: number, z: number) => number
  ): { x: number; y: number; z: number; speed: number; anim: 'idle' | 'walk' | 'run' } {
    // 1. Smooth GTA-V/VI-style momentum & turn inertia (never snaps instantly!)
    const targetYawRate = turnInput * (sprint ? 2.55 : 2.9);
    this.yawRate += (targetYawRate - this.yawRate) * (1 - Math.exp(-10.5 * dt));
    this.yaw += this.yawRate * dt;

    const maxSpeed = sprint ? 7.2 : 2.75;
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const targetVx = fwdInput * maxSpeed * sinY;
    const targetVz = fwdInput * maxSpeed * cosY;

    // Realistic inertia: crisp start acceleration, weighted braking/deceleration
    const accelRate = Math.abs(fwdInput) > 0.1 ? (sprint ? 7.2 : 9.0) : 8.5;
    const blend = 1 - Math.exp(-accelRate * dt);
    this.vx += (targetVx - this.vx) * blend;
    this.vz += (targetVz - this.vz) * blend;

    const nx = this.root.position.x + this.vx * dt;
    const nz = this.root.position.z + this.vz * dt;
    const gy = Math.max(0.65, getGroundY(nx, nz));
    this.root.position.set(nx, gy, nz);
    this.root.rotation.y = this.yaw;

    const speed = Math.hypot(this.vx, this.vz);
    const fwdSpeed = this.vx * sinY + this.vz * cosY;
    const speedDelta = (speed - this.prevSpeed) / Math.max(0.001, dt);
    this.prevSpeed = speed;

    const runFactor = Math.max(0, Math.min(1, (speed - 2.2) / 4.2));
    const moveFactor = Math.max(0, Math.min(1, speed / 2.2));
    const dirSign = fwdSpeed < -0.25 ? -1 : 1;

    // 2. Stride phase locked accurately to ground speed so boots NEVER skate!
    this.stridePhase += speed * (1.28 - runFactor * 0.28) * dt * Math.PI * 0.78 * dirSign;
    this.breathPhase += dt * (1.8 + runFactor * 3.0);
    this.ribPhase += dt * (2.6 + speed * 0.9);

    const sSin = Math.sin(this.stridePhase);
    const sCos = Math.cos(this.stridePhase);

    // 3. Natural GTA-style forward sprint lean, acceleration pitch & turn banking roll!
    const targetLeanPitch =
      moveFactor * (0.04 + runFactor * 0.18) * dirSign + Math.max(-0.1, Math.min(0.12, speedDelta * 0.012));
    const targetLeanRoll = Math.max(-0.16, Math.min(0.16, this.yawRate * moveFactor * 0.055));
    const lBlend = 1 - Math.exp(-9.5 * dt);
    this.leanPitch += (targetLeanPitch - this.leanPitch) * lBlend;
    this.leanRoll += (targetLeanRoll - this.leanRoll) * lBlend;

    // Double-frequency vertical hip bounce during walk/run + gentle breathing idle
    const bob = moveFactor * (Math.abs(sSin) * (0.042 + runFactor * 0.055) - 0.02);
    const idleBreath = (1 - moveFactor) * Math.sin(this.breathPhase) * 0.012;
    this.hips.position.y = 0.96 + bob + idleBreath;

    // Natural pelvis & torso counter-twist!
    const pelvisTwist = sSin * moveFactor * (0.08 + runFactor * 0.09);
    this.hips.rotation.set(0, pelvisTwist, this.leanRoll * 0.45);
    this.torso.rotation.set(
      this.leanPitch + (1 - moveFactor) * Math.sin(this.breathPhase) * 0.018,
      -pelvisTwist * 1.45,
      this.leanRoll * 0.55
    );
    // Stabilize head counter-acting lean so character looks cleanly forward!
    this.headGroup.rotation.set(
      -this.leanPitch * 0.58 + (1 - moveFactor) * Math.sin(this.breathPhase * 0.5) * 0.025,
      pelvisTwist * 0.45 + Math.max(-0.28, Math.min(0.28, this.yawRate * 0.1)),
      -this.leanRoll * 0.4
    );

    // 4. Articulated leg & knee swing (realistic bent-knee stride + heel lift!)
    const legAmp = moveFactor * (0.48 + runFactor * 0.42);
    const lHipRot = -sSin * legAmp;
    const rHipRot = sSin * legAmp;
    this.lHip.rotation.x = lHipRot;
    this.rHip.rotation.x = rHipRot;
    this.lKnee.rotation.x = moveFactor * Math.max(0.06, sCos * (0.55 + runFactor * 0.55));
    this.rKnee.rotation.x = moveFactor * Math.max(0.06, -sCos * (0.55 + runFactor * 0.55));

    // 5. Opposite natural arm & elbow swing
    const armAmp = moveFactor * (0.36 + runFactor * 0.44);
    this.lShoulder.rotation.set(sSin * armAmp, 0, 0.09 + moveFactor * 0.06);
    this.rShoulder.rotation.set(-sSin * armAmp, 0, -0.09 - moveFactor * 0.06);
    const baseElbow = -(0.12 + moveFactor * (0.28 + runFactor * 0.72));
    this.lElbow.rotation.x = baseElbow + Math.min(0, sSin * 0.28 * moveFactor);
    this.rElbow.rotation.x = baseElbow + Math.min(0, -sSin * 0.28 * moveFactor);

    // 6. Real Spring-Damper Secondary Physics on Ponytail & Twin Black Ribbons!
    const breeze = Math.sin(timeSec * 2.1 + nx * 0.15) * 0.06;
    const targetTailPitch = 0.22 + speed * 0.115 + Math.abs(sSin) * runFactor * 0.18 + Math.max(-0.1, breeze);
    const targetTailRoll = Math.max(-0.42, Math.min(0.42, -this.yawRate * (0.08 + speed * 0.015) + Math.cos(timeSec * 1.9) * 0.05));
    this.tailPitchVel += ((targetTailPitch - this.tailPitch) * 42 - this.tailPitchVel * 6.5) * dt;
    this.tailPitch += this.tailPitchVel * dt;
    this.tailRollVel += ((targetTailRoll - this.tailRoll) * 38 - this.tailRollVel * 6.2) * dt;
    this.tailRoll += this.tailRollVel * dt;
    this.ponytailPivot.rotation.set(this.tailPitch, 0, this.tailRoll);

    // Soft fluttering wave offset between left & right trailing ribbons
    this.ribbonLPivot.rotation.x = Math.sin(this.ribPhase) * (0.06 + runFactor * 0.12);
    this.ribbonRPivot.rotation.x = Math.cos(this.ribPhase * 1.07) * (0.06 + runFactor * 0.12);
    this.ribbonLPivot.rotation.z = -0.04 - Math.sin(this.ribPhase * 0.7) * 0.05;
    this.ribbonRPivot.rotation.z = 0.04 + Math.cos(this.ribPhase * 0.74) * 0.05;

    const anim: 'idle' | 'walk' | 'run' = speed > 4.2 ? 'run' : speed > 0.35 ? 'walk' : 'idle';
    return { x: nx, y: gy, z: nz, speed, anim };
  }
}
