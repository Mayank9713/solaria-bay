import * as THREE from 'three';

/**
 * High-Detail Custom Original Stylized Tactical-Jacket Character (inspired by user reference sheet):
 * - Smooth sculpted athletic anime proportions (~1.80 m tall, V-taper shoulders, slim waist, long lean legs)
 * - Layered matte jet-black curved ribbon hair locks (swept bangs, cheek-framing locks, feathered crown & nape)
 * - Canvas-painted expressive amber-gold eyes with dark lashes & highlights + sculpted jaw, ears & earring stud
 * - Textured ribbed gold rear ponytail clasp + tapered ponytail strand + twin 2-segment gold-tipped flowing ribbons
 * - Cropped matte charcoal tactical jacket with flared collar, lapel embroidery, chest pockets, rolled silver cuffs
 *   & raised 3D silver geometric X-harness / hexagonal back crest over high-neck pale-silver compression shirt
 * - Gold dog-tag pendant on chain, detailed waist belt + hip accent tag, right-thigh holster, fingerless gloves & boots
 * - Smooth GTA V/VI-style physics locomotion: momentum, inertia, sprint lean, turn banking, pelvis/torso counter-twist,
 *   velocity-locked stride (zero foot sliding), breathing idle & multi-segment spring-damper hair/ribbon physics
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

  // Multi-segment secondary-physics ponytail & flowing twin ribbons
  private readonly ponytailPivot = new THREE.Group();
  private readonly tailLowerPivot = new THREE.Group();
  private readonly ribbonLPivot = new THREE.Group();
  private readonly ribbonLLower = new THREE.Group();
  private readonly ribbonRPivot = new THREE.Group();
  private readonly ribbonRLower = new THREE.Group();

  private tailPitch = 0.24;
  private tailPitchVel = 0;
  private tailRoll = 0;
  private tailRollVel = 0;
  private tailLagPitch = 0.08;
  private tailLagVel = 0;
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

    const jacketBackTex = this.createJacketBackTexture();
    const shirtFrontTex = this.createUndershirtTexture();
    const faceEyeTex = this.createEyeTexture();
    const claspTex = this.createGoldClaspTexture();

    // Rich PBR Materials (warm lively anime skin, zero plastic helmet shine!)
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0xf4c5a3,
      roughness: 0.72,
      metalness: 0.0,
      emissive: 0x1c0d06,
      emissiveIntensity: 0.18,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x17191f,
      roughness: 0.86,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.84, metalness: 0.06 });
    const jacketDarkMat = new THREE.MeshStandardMaterial({ color: 0x181b21, roughness: 0.86, metalness: 0.05 });
    const jacketBackMat = new THREE.MeshStandardMaterial({
      map: jacketBackTex,
      roughness: 0.78,
      metalness: 0.14,
    });
    const shirtMat = new THREE.MeshStandardMaterial({
      map: shirtFrontTex,
      color: 0xe6eaf0,
      roughness: 0.62,
      metalness: 0.04,
    });
    const cuffMat = new THREE.MeshStandardMaterial({ color: 0xd0d7e2, roughness: 0.66, metalness: 0.04 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x191c22, roughness: 0.84, metalness: 0.04 });
    const beltMat = new THREE.MeshStandardMaterial({ color: 0x13151a, roughness: 0.56, metalness: 0.18 });
    const gloveMat = new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.62, metalness: 0.12 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x14161b, roughness: 0.44, metalness: 0.24 });
    const soleMat = new THREE.MeshStandardMaterial({ color: 0x232730, roughness: 0.88, metalness: 0.05 });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xebca64,
      roughness: 0.24,
      metalness: 0.86,
    });
    const claspMat = new THREE.MeshStandardMaterial({
      map: claspTex,
      color: 0xf2d26d,
      roughness: 0.24,
      metalness: 0.86,
    });
    const silverMat = new THREE.MeshStandardMaterial({
      color: 0xc8d2de,
      roughness: 0.28,
      metalness: 0.76,
    });

    // ─── HIPS / PELVIS (y = 0.97 m — athletic long-leg anime proportions!) ───
    this.hips.position.set(0, 0.97, 0);
    this.body.add(this.hips);

    const pelvisGeo = new THREE.CylinderGeometry(0.145, 0.132, 0.15, 14);
    pelvisGeo.scale(1.08, 1.0, 0.74);
    const pelvis = new THREE.Mesh(pelvisGeo, pantsMat);
    this.hips.add(pelvis);

    // Sculpted waist belt + buckle + tactical hip rings & hanging gold tail strap
    const beltGeo = new THREE.CylinderGeometry(0.152, 0.148, 0.048, 16);
    beltGeo.scale(1.08, 1.0, 0.76);
    const belt = new THREE.Mesh(beltGeo, beltMat);
    belt.position.y = 0.05;
    this.hips.add(belt);

    const buckleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.048, 0.028), silverMat);
    buckleFrame.position.set(0, 0.05, 0.108);
    this.hips.add(buckleFrame);
    const buckleCore = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.026, 0.032), beltMat);
    buckleCore.position.set(0, 0.05, 0.108);
    this.hips.add(buckleCore);

    // Left hip dark/gold dangling strap + right hip utility pouch
    const leftHipStrap = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.16, 0.042), jacketDarkMat);
    leftHipStrap.position.set(0.165, -0.045, 0.02);
    leftHipStrap.rotation.z = 0.12;
    this.hips.add(leftHipStrap);
    const leftGoldClip = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.038, 0.046), goldMat);
    leftGoldClip.position.set(0.168, -0.09, 0.02);
    this.hips.add(leftGoldClip);

    const hipPouch = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.092, 0.085), jacketDarkMat);
    hipPouch.position.set(-0.17, -0.015, -0.01);
    hipPouch.rotation.z = -0.1;
    this.hips.add(hipPouch);
    const rearGoldV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.018, 0.018), goldMat);
    rearGoldV.position.set(0.04, 0.01, -0.108);
    rearGoldV.rotation.z = -0.4;
    const rearGoldV2 = rearGoldV.clone();
    rearGoldV2.position.x = -0.04;
    rearGoldV2.rotation.z = 0.4;
    this.hips.add(rearGoldV, rearGoldV2);

    // ─── TORSO / MIDRIFF UNDERSHIRT + CROPPED TACTICAL JACKET ───
    this.torso.position.set(0, 0.075, 0);
    this.hips.add(this.torso);

    // Athletic tapered pale-silver compression undershirt (shows cleanly below cropped jacket!)
    const shirtProfile = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.132, 0.0),
      new THREE.Vector2(0.126, 0.12),
      new THREE.Vector2(0.148, 0.28),
      new THREE.Vector2(0.162, 0.40),
      new THREE.Vector2(0.115, 0.455),
      new THREE.Vector2(0.072, 0.465),
    ];
    const shirtCoreGeo = new THREE.LatheGeometry(shirtProfile, 16);
    shirtCoreGeo.scale(1.06, 1.0, 0.68);
    const shirtCore = new THREE.Mesh(shirtCoreGeo, shirtMat);
    this.torso.add(shirtCore);

    // High mock-neck compression collar + gold trim line
    const innerCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.079, 0.088, 14), shirtMat);
    innerCollar.position.y = 0.485;
    this.torso.add(innerCollar);
    const collarGold = new THREE.Mesh(new THREE.TorusGeometry(0.069, 0.0065, 6, 18), goldMat);
    collarGold.rotation.x = Math.PI / 2;
    collarGold.position.y = 0.522;
    this.torso.add(collarGold);

    // Gold dog-tag pendant on fine chest chain (clearly visible down open jacket front!)
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.0046, 6, 20, Math.PI), goldMat);
    chain.position.set(0, 0.425, 0.088);
    chain.rotation.x = Math.PI * 0.54;
    this.torso.add(chain);
    const chestStrap = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.018, 0.012), jacketDarkMat);
    chestStrap.position.set(0, 0.315, 0.114);
    this.torso.add(chestStrap);
    const dogTag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.056, 0.01), goldMat);
    dogTag.position.set(0, 0.305, 0.125);
    this.torso.add(dogTag);

    // Sculpted cropped charcoal jacket shell — OPEN FRONT (-45°..+45° around +Z) revealing pale silver undershirt!
    const jacketShapeGeo = new THREE.CylinderGeometry(0.185, 0.155, 0.33, 16, 1, false, Math.PI * 0.24, Math.PI * 1.52);
    jacketShapeGeo.scale(1.12, 1.0, 0.72);
    const jacketWrap = new THREE.Mesh(jacketShapeGeo, jacketMat);
    jacketWrap.position.set(0, 0.295, -0.01);
    this.torso.add(jacketWrap);

    // Textured Back Plate with signature silver X-harness & geometric crest (exact back reference!)
    const backPlateGeo = new THREE.CylinderGeometry(0.175, 0.15, 0.31, 14, 1, true, Math.PI * 0.65, Math.PI * 0.7);
    backPlateGeo.scale(1.12, 1.0, 0.74);
    const backPlate = new THREE.Mesh(backPlateGeo, jacketBackMat);
    backPlate.position.set(0, 0.295, -0.014);
    this.torso.add(backPlate);

    // Raised 3D Metallic Back Crest & Harness Bars
    const hexCrest = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.044, 0.018, 6), silverMat);
    hexCrest.rotation.x = Math.PI / 2;
    hexCrest.position.set(0, 0.33, -0.132);
    this.torso.add(hexCrest);
    const hexInner = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.022, 6), cuffMat);
    hexInner.rotation.x = Math.PI / 2;
    hexInner.position.set(0, 0.33, -0.134);
    this.torso.add(hexInner);
    for (const s of [-1, 1]) {
      const hBar = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.25, 0.016), silverMat);
      hBar.position.set(s * 0.068, 0.29, -0.128);
      hBar.rotation.z = s * 0.52;
      this.torso.add(hBar);

      const hSub = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.18, 0.012), jacketDarkMat);
      hSub.position.set(s * 0.095, 0.30, -0.126);
      hSub.rotation.z = s * 0.36;
      this.torso.add(hSub);
    }

    // Cropped front jacket panels (spaced wide so center pale-silver undershirt & gold dog-tag shine clearly!)
    for (const side of [-1, 1]) {
      const panelGeo = new THREE.BoxGeometry(0.095, 0.315, 0.105);
      const panel = new THREE.Mesh(panelGeo, jacketMat);
      panel.position.set(side * 0.128, 0.295, 0.052);
      panel.rotation.y = side * -0.26;
      this.torso.add(panel);

      // Subtle dark ribbed hem band along cropped bottom edge
      const hem = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.026, 0.108), jacketDarkMat);
      hem.position.set(side * 0.128, 0.145, 0.052);
      hem.rotation.y = side * -0.26;
      this.torso.add(hem);

      // Chest pocket flap + metallic snap button
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.068, 0.022), jacketDarkMat);
      pocket.position.set(side * 0.128, 0.325, 0.104);
      pocket.rotation.y = side * -0.24;
      this.torso.add(pocket);
      const snap = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), silverMat);
      snap.position.set(side * 0.128, 0.318, 0.118);
      this.torso.add(snap);

      // Flared high lapel framing neck
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.135, 0.068), jacketMat);
      lapel.position.set(side * 0.102, 0.48, 0.032);
      lapel.rotation.set(0.24, side * -0.35, side * -0.3);
      this.torso.add(lapel);

      // Smooth curved shoulder pad cap bridging torso -> arm
      const shCap = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), jacketMat);
      shCap.scale.set(1.12, 0.88, 0.96);
      shCap.position.set(side * 0.195, 0.415, 0);
      this.torso.add(shCap);
    }

    // Raised rear collar rim
    const backCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.125, 0.095, 14, 1, true, Math.PI * 0.65, Math.PI * 0.7),
      jacketMat
    );
    backCollar.scale.set(1.05, 1.0, 0.86);
    backCollar.position.set(0, 0.49, -0.02);
    this.torso.add(backCollar);

    // ─── SCULPTED HEAD, ANIME EYES, EAR STUD & LAYERED CURVED HAIR LOCKS ───
    this.headGroup.position.set(0, 0.525, 0);
    this.torso.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.056, 0.09, 12), skinMat);
    neck.position.set(0, 0.012, -0.004);
    this.headGroup.add(neck);

    // Sculpted anime oval head + tapered chin/jawline
    const headGeo = new THREE.SphereGeometry(0.118, 20, 16);
    headGeo.scale(0.92, 1.08, 0.95);
    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.set(0, 0.145, 0);
    this.headGroup.add(head);

    const jaw = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.082, 10), skinMat);
    jaw.rotation.x = Math.PI;
    jaw.scale.set(0.98, 0.78, 0.72);
    jaw.position.set(0, 0.042, 0.042);
    this.headGroup.add(jaw);

    // Subtle nose tip
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.013, 0.028, 6), skinMat);
    nose.rotation.x = Math.PI * 0.42;
    nose.position.set(0, 0.112, 0.112);
    this.headGroup.add(nose);

    // Sculpted ears + tiny dark ear stud (side reference detail!)
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), skinMat);
      ear.scale.set(0.45, 1.15, 0.85);
      ear.position.set(s * 0.106, 0.125, -0.008);
      this.headGroup.add(ear);
      const stud = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 6, 6), jacketDarkMat);
      stud.position.set(s * 0.112, 0.105, -0.008);
      this.headGroup.add(stud);
    }

    // Crisp painted amber-gold anime eyes sitting cleanly BELOW swept bangs!
    const eyeMat = new THREE.MeshBasicMaterial({ map: faceEyeTex, transparent: true, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const eyePlane = new THREE.Mesh(new THREE.PlaneGeometry(0.054, 0.036), eyeMat);
      eyePlane.position.set(side * 0.044, 0.132, 0.111);
      eyePlane.rotation.y = side * 0.24;
      if (side === -1) eyePlane.scale.x = -1;
      this.headGroup.add(eyePlane);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.0065, 0.008), hairMat);
      brow.position.set(side * 0.045, 0.158, 0.111);
      brow.rotation.set(0, side * 0.22, side * -0.06);
      this.headGroup.add(brow);
    }

    // Subtle soft anime mouth line
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.0045, 0.005), new THREE.MeshBasicMaterial({ color: 0xb97b68 }));
    mouth.position.set(0, 0.072, 0.106);
    this.headGroup.add(mouth);

    // Matte sculpted hair base cap (stops cleanly at forehead phi=0.45*PI so amber eyes are 100% visible!)
    const capGeo = new THREE.SphereGeometry(0.128, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.45);
    capGeo.scale(0.98, 1.04, 1.04);
    const hairCap = new THREE.Mesh(capGeo, hairMat);
    hairCap.position.set(0, 0.172, -0.022);
    hairCap.rotation.x = -0.14;
    this.headGroup.add(hairCap);

    // Helper: builds a smooth curved tapered hair strand ribbon using Tube/Extrude-like segments!
    const addHairLock = (pts: THREE.Vector3[], widthBase: number) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const geo = new THREE.TubeGeometry(curve, 8, widthBase, 5, false);
      const pAttr = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pAttr.count; i++) {
        // Taper neatly toward the hair tip (last ring of tube)
        const ringIdx = Math.floor(i / 6);
        const t = ringIdx / 8;
        const ctr = curve.getPoint(Math.min(1, t));
        const taper = Math.max(0.12, 1 - t * 0.88);
        pAttr.setXYZ(
          i,
          ctr.x + (pAttr.getX(i) - ctr.x) * taper,
          ctr.y + (pAttr.getY(i) - ctr.y) * taper,
          ctr.z + (pAttr.getZ(i) - ctr.z) * taper
        );
      }
      geo.computeVertexNormals();
      this.headGroup.add(new THREE.Mesh(geo, hairMat));
    };

    // Swept layered front bangs (tips stop cleanly at y=0.162..0.175 so amber-gold eyes gleam underneath!)
    const frontAngles = [-0.66, -0.38, -0.14, 0.10, 0.36, 0.66];
    for (let i = 0; i < frontAngles.length; i++) {
      const a = frontAngles[i];
      const lenOff = i === 0 || i === 5 ? 0.024 : i === 2 ? 0.012 : 0;
      addHairLock(
        [
          new THREE.Vector3(Math.sin(a) * 0.055, 0.278, Math.cos(a) * 0.042),
          new THREE.Vector3(Math.sin(a) * 0.112, 0.225, Math.cos(a) * 0.108),
          new THREE.Vector3(Math.sin(a) * 0.116, 0.172 - lenOff, Math.cos(a) * 0.118),
        ],
        0.024
      );
    }

    // Cheek-framing sideburns & layered crown tufts
    for (const s of [-1, 1]) {
      addHairLock(
        [
          new THREE.Vector3(s * 0.095, 0.24, 0.02),
          new THREE.Vector3(s * 0.125, 0.155, 0.048),
          new THREE.Vector3(s * 0.106, 0.068, 0.06),
        ],
        0.026
      );
      addHairLock(
        [
          new THREE.Vector3(s * 0.06, 0.28, -0.02),
          new THREE.Vector3(s * 0.115, 0.255, -0.065),
          new THREE.Vector3(s * 0.132, 0.165, -0.095),
        ],
        0.032
      );
    }

    // Rich layered back hair locks fanning naturally into the low ponytail nape clasp!
    const backSpread = [-0.10, -0.065, -0.032, 0, 0.032, 0.065, 0.10];
    for (let i = 0; i < backSpread.length; i++) {
      const bx = backSpread[i];
      const drop = 0.055 + (1 - Math.abs(bx) * 5) * 0.018;
      addHairLock(
        [
          new THREE.Vector3(bx * 0.72, 0.265, -0.055),
          new THREE.Vector3(bx * 1.12, 0.175, -0.135),
          new THREE.Vector3(bx * 0.42, drop, -0.138),
        ],
        0.036
      );
    }
    // Delicate ahoge / crown stray hair strand matching side profile!
    addHairLock(
      [
        new THREE.Vector3(0.0, 0.282, 0.01),
        new THREE.Vector3(0.025, 0.315, -0.045),
        new THREE.Vector3(0.04, 0.295, -0.098),
      ],
      0.015
    );

    // ─── LOW PONYTAIL, TEXTURED GOLD CLASP & 2-SEGMENT FLOWING RIBBONS ───
    this.ponytailPivot.position.set(0, 0.068, -0.134);
    this.headGroup.add(this.ponytailPivot);

    const clasp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.072, 12), claspMat);
    clasp.position.set(0, -0.032, -0.012);
    clasp.rotation.x = 0.24;
    this.ponytailPivot.add(clasp);

    // Upper & lower articulated ponytail strands
    const upperTail = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.019, 0.24, 8), hairMat);
    upperTail.position.set(0, -0.17, -0.035);
    upperTail.rotation.x = 0.18;
    this.ponytailPivot.add(upperTail);

    this.tailLowerPivot.position.set(0, -0.28, -0.058);
    this.ponytailPivot.add(this.tailLowerPivot);
    const lowerTail = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.26, 8), hairMat);
    lowerTail.position.set(0, -0.125, -0.015);
    lowerTail.rotation.x = Math.PI + 0.14;
    this.tailLowerPivot.add(lowerTail);

    // Twin 2-segment wide tapered flowing black ribbons with gold tips!
    const buildRibbon = (topPivot: THREE.Group, lowerPivot: THREE.Group, side: -1 | 1) => {
      topPivot.position.set(side * 0.022, -0.055, -0.026);
      this.ponytailPivot.add(topPivot);

      const seg1 = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.30, 0.007), hairMat);
      seg1.position.set(side * 0.022, -0.15, -0.01);
      seg1.rotation.z = side * 0.14;
      topPivot.add(seg1);

      lowerPivot.position.set(side * 0.044, -0.295, -0.02);
      topPivot.add(lowerPivot);
      const seg2 = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.30, 0.007), hairMat);
      seg2.position.set(side * 0.015, -0.15, 0);
      seg2.rotation.z = side * 0.08;
      lowerPivot.add(seg2);

      const goldTip = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.034, 0.009), goldMat);
      goldTip.position.set(side * 0.026, -0.30, 0);
      lowerPivot.add(goldTip);
    };
    buildRibbon(this.ribbonLPivot, this.ribbonLLower, -1);
    buildRibbon(this.ribbonRPivot, this.ribbonRLower, 1);

    // ─── ARTICULATED SLENDER ARMS (JACKET SLEEVES, ROLLED CUFFS & FINGERLESS GLOVES!) ───
    const buildArm = (shoulder: THREE.Group, elbow: THREE.Group, side: -1 | 1) => {
      shoulder.position.set(side * 0.215, 0.41, 0);
      this.torso.add(shoulder);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.044, 0.265, 10), jacketMat);
      upper.position.y = -0.132;
      shoulder.add(upper);

      // Subtle upper-arm gold strap accent on left sleeve
      if (side === 1) {
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.049, 0.006, 6, 14), goldMat);
        band.rotation.x = Math.PI / 2;
        band.position.y = -0.11;
        shoulder.add(band);
      }

      // Thick crisp rolled light-silver cuff at elbow
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.050, 0.056, 10), cuffMat);
      cuff.position.y = -0.245;
      shoulder.add(cuff);
      const cuffSeam = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.004, 6, 14), jacketDarkMat);
      cuffSeam.rotation.x = Math.PI / 2;
      cuffSeam.position.y = -0.22;
      shoulder.add(cuffSeam);

      elbow.position.set(0, -0.268, 0);
      shoulder.add(elbow);

      // Tapered athletic forearm -> black fingerless tactical glove + sculpted fingers
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.029, 0.225, 10), skinMat);
      forearm.position.y = -0.112;
      elbow.add(forearm);

      const wristBand = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.032, 0.028, 10), beltMat);
      wristBand.position.y = -0.215;
      elbow.add(wristBand);

      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.072, 0.038), gloveMat);
      palm.position.y = -0.258;
      elbow.add(palm);

      const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.032, 0.028), skinMat);
      fingers.position.set(0, -0.305, 0.004);
      elbow.add(fingers);

      const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.036, 0.018), skinMat);
      thumb.position.set(side * -0.034, -0.268, 0.018);
      thumb.rotation.z = side * 0.28;
      elbow.add(thumb);
    };
    buildArm(this.lShoulder, this.lElbow, 1);
    buildArm(this.rShoulder, this.rElbow, -1);

    // ─── ARTICULATED LONG LEAN LEGS, RIGHT-THIGH HOLSTER & SCULPTED BOOTS ───
    const buildLeg = (hip: THREE.Group, knee: THREE.Group, side: -1 | 1) => {
      hip.position.set(side * 0.088, -0.04, 0);
      this.hips.add(hip);

      const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.052, 0.455, 12), pantsMat);
      thigh.position.y = -0.228;
      hip.add(thigh);

      // Right-thigh tactical holster strap + matte side pouch (matches reference front/side/back!)
      if (side === -1) {
        const strapA = new THREE.Mesh(new THREE.TorusGeometry(0.063, 0.011, 6, 16), beltMat);
        strapA.rotation.x = Math.PI / 2;
        strapA.position.y = -0.175;
        hip.add(strapA);
        const strapB = strapA.clone();
        strapB.position.y = -0.235;
        hip.add(strapB);
        const holster = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.145, 0.072), jacketDarkMat);
        holster.position.set(-0.072, -0.205, 0.0);
        hip.add(holster);
        const hTrim = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.016, 0.074), silverMat);
        hTrim.position.set(-0.072, -0.155, 0.0);
        hip.add(hTrim);
      }

      knee.position.set(0, -0.455, 0);
      hip.add(knee);

      // Smooth rounded knee cap eliminating stiff hinge gap!
      const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.051, 10, 8), pantsMat);
      knee.add(kneeCap);

      const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.038, 0.41, 12), pantsMat);
      shin.position.y = -0.205;
      knee.add(shin);

      // Sculpted sleek tactical combat boot + sole
      const ankle = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.048, 0.11, 10), bootMat);
      ankle.position.set(0, -0.405, 0.005);
      knee.add(ankle);

      const footUpper = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.068, 0.175), bootMat);
      footUpper.position.set(0, -0.458, 0.042);
      knee.add(footUpper);

      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.046, 10, 8), bootMat);
      toe.scale.set(0.98, 0.65, 1.15);
      toe.position.set(0, -0.464, 0.125);
      knee.add(toe);

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.026, 0.215), soleMat);
      sole.position.set(0, -0.498, 0.046);
      knee.add(sole);
    };
    buildLeg(this.lHip, this.lKnee, 1);
    buildLeg(this.rHip, this.rKnee, -1);

    // Subtle soft contact shadow grounded cleanly under boots
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.42, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.015;
    this.root.add(shadowDisc);
  }

  private createEyeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 80;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 80);

    // Almond sclera
    ctx.fillStyle = '#fbfcfe';
    ctx.beginPath();
    ctx.ellipse(64, 42, 50, 26, -0.05, 0, Math.PI * 2);
    ctx.fill();

    // Rich amber-gold iris gradient (exact reference shade!)
    const ig = ctx.createRadialGradient(64, 44, 4, 64, 42, 28);
    ig.addColorStop(0.0, '#ffe073');
    ig.addColorStop(0.55, '#d59a24');
    ig.addColorStop(1.0, '#6a4612');
    ctx.fillStyle = ig;
    ctx.beginPath();
    ctx.ellipse(62, 43, 25, 25, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dark sharp pupil + crisp anime catchlights
    ctx.fillStyle = '#14151a';
    ctx.beginPath();
    ctx.ellipse(62, 42, 10, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(52, 32, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(72, 50, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Bold dark upper lash line giving sharp expressive look
    ctx.strokeStyle = '#14151a';
    ctx.lineWidth = 8.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(10, 36);
    ctx.quadraticCurveTo(64, 8, 118, 30);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createUndershirtTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#dde2ea';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle contoured athletic compression seams & pale gold vertical accent dot
    ctx.strokeStyle = '#b9c1ce';
    ctx.lineWidth = 3;
    for (const x of [96, 160]) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.quadraticCurveTo(x + (x < 128 ? 8 : -8), 128, x, 256);
      ctx.stroke();
    }
    ctx.fillStyle = '#dfc060';
    ctx.beginPath();
    ctx.arc(128, 76, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c5ccd8';
    ctx.fillRect(0, 232, 256, 24);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createJacketBackTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#22262e';
    ctx.fillRect(0, 0, 256, 256);

    // Panel stitching & subtle diagonal armor seams matching reference close-up!
    ctx.strokeStyle = '#404856';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, 220, 220);
    ctx.beginPath();
    ctx.moveTo(22, 74);
    ctx.lineTo(128, 118);
    ctx.lineTo(234, 74);
    ctx.stroke();

    // Brushed metallic geometric V-wing emblem shading behind 3D crest
    ctx.fillStyle = '#6c7686';
    ctx.beginPath();
    ctx.moveTo(56, 78);
    ctx.lineTo(128, 126);
    ctx.lineTo(200, 78);
    ctx.lineTo(188, 152);
    ctx.lineTo(128, 200);
    ctx.lineTo(68, 152);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#c6d0dc';
    ctx.beginPath();
    ctx.moveTo(92, 92);
    ctx.lineTo(128, 122);
    ctx.lineTo(164, 92);
    ctx.lineTo(154, 150);
    ctx.lineTo(128, 174);
    ctx.lineTo(102, 150);
    ctx.closePath();
    ctx.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createGoldClaspTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0.0, '#aa862c');
    g.addColorStop(0.45, '#f6db78');
    g.addColorStop(0.85, '#c59d3a');
    g.addColorStop(1.0, '#8d6c1e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = '#6e5214';
    for (const y of [16, 48, 80, 112]) {
      ctx.fillRect(0, y, 64, 5);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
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
    this.tailLagPitch = 0.08;
    this.tailLagVel = 0;
  }

  public updatePhysics(
    dt: number,
    timeSec: number,
    fwdInput: number, // -1..1
    turnInput: number, // +1 left, -1 right
    sprint: boolean,
    getGroundY: (x: number, z: number) => number
  ): { x: number; y: number; z: number; speed: number; anim: 'idle' | 'walk' | 'run' } {
    // 1. Smooth GTA-V/VI-style momentum & turn inertia (frame-rate-independent!)
    const targetYawRate = turnInput * (sprint ? 2.55 : 2.9);
    this.yawRate += (targetYawRate - this.yawRate) * (1 - Math.exp(-10.5 * dt));
    this.yaw += this.yawRate * dt;

    const maxSpeed = sprint ? 7.2 : 2.75;
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const targetVx = fwdInput * maxSpeed * sinY;
    const targetVz = fwdInput * maxSpeed * cosY;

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

    const bob = moveFactor * (Math.abs(sSin) * (0.042 + runFactor * 0.055) - 0.02);
    const idleBreath = (1 - moveFactor) * Math.sin(this.breathPhase) * 0.011;
    this.hips.position.y = 0.97 + bob + idleBreath;

    const pelvisTwist = sSin * moveFactor * (0.08 + runFactor * 0.09);
    this.hips.rotation.set(0, pelvisTwist, this.leanRoll * 0.45);
    this.torso.rotation.set(
      this.leanPitch + (1 - moveFactor) * Math.sin(this.breathPhase) * 0.016,
      -pelvisTwist * 1.45,
      this.leanRoll * 0.55
    );
    this.headGroup.rotation.set(
      -this.leanPitch * 0.58 + (1 - moveFactor) * Math.sin(this.breathPhase * 0.5) * 0.022,
      pelvisTwist * 0.45 + Math.max(-0.28, Math.min(0.28, this.yawRate * 0.1)),
      -this.leanRoll * 0.4
    );

    // 4. Articulated leg & knee swing (realistic bent-knee stride + heel lift!)
    const legAmp = moveFactor * (0.48 + runFactor * 0.42);
    this.lHip.rotation.x = -sSin * legAmp;
    this.rHip.rotation.x = sSin * legAmp;
    this.lKnee.rotation.x = moveFactor * Math.max(0.05, sCos * (0.55 + runFactor * 0.55));
    this.rKnee.rotation.x = moveFactor * Math.max(0.05, -sCos * (0.55 + runFactor * 0.55));

    // 5. Opposite natural arm & elbow swing
    const armAmp = moveFactor * (0.36 + runFactor * 0.44);
    this.lShoulder.rotation.set(sSin * armAmp, 0, 0.09 + moveFactor * 0.06);
    this.rShoulder.rotation.set(-sSin * armAmp, 0, -0.09 - moveFactor * 0.06);
    const baseElbow = -(0.12 + moveFactor * (0.28 + runFactor * 0.72));
    this.lElbow.rotation.x = baseElbow + Math.min(0, sSin * 0.28 * moveFactor);
    this.rElbow.rotation.x = baseElbow + Math.min(0, -sSin * 0.28 * moveFactor);

    // 6. Real Multi-Segment Spring-Damper Physics on Ponytail & Twin Flowing Ribbons!
    const breeze = Math.sin(timeSec * 2.1 + nx * 0.15) * 0.065;
    const targetTailPitch = 0.20 + speed * 0.115 + Math.abs(sSin) * runFactor * 0.18 + Math.max(-0.08, breeze);
    const targetTailRoll = Math.max(-0.42, Math.min(0.42, -this.yawRate * (0.085 + speed * 0.016) + Math.cos(timeSec * 1.9) * 0.048));
    this.tailPitchVel += ((targetTailPitch - this.tailPitch) * 42 - this.tailPitchVel * 6.4) * dt;
    this.tailPitch += this.tailPitchVel * dt;
    this.tailRollVel += ((targetTailRoll - this.tailRoll) * 38 - this.tailRollVel * 6.2) * dt;
    this.tailRoll += this.tailRollVel * dt;
    this.ponytailPivot.rotation.set(this.tailPitch, 0, this.tailRoll);

    const targetLag = 0.08 + speed * 0.045 + Math.sin(this.ribPhase * 0.9) * (0.06 + runFactor * 0.14);
    this.tailLagVel += ((targetLag - this.tailLagPitch) * 26 - this.tailLagVel * 4.8) * dt;
    this.tailLagPitch += this.tailLagVel * dt;
    this.tailLowerPivot.rotation.x = this.tailLagPitch;

    this.ribbonLPivot.rotation.x = Math.sin(this.ribPhase) * (0.06 + runFactor * 0.12);
    this.ribbonRPivot.rotation.x = Math.cos(this.ribPhase * 1.07) * (0.06 + runFactor * 0.12);
    this.ribbonLLower.rotation.x = Math.sin(this.ribPhase - 0.85) * (0.08 + runFactor * 0.18);
    this.ribbonRLower.rotation.x = Math.cos(this.ribPhase * 1.07 - 0.85) * (0.08 + runFactor * 0.18);
    this.ribbonLPivot.rotation.z = -0.04 - Math.sin(this.ribPhase * 0.7) * 0.05;
    this.ribbonRPivot.rotation.z = 0.04 + Math.cos(this.ribPhase * 0.74) * 0.05;

    const anim: 'idle' | 'walk' | 'run' = speed > 4.2 ? 'run' : speed > 0.35 ? 'walk' : 'idle';
    return { x: nx, y: gy, z: nz, speed, anim };
  }
}
