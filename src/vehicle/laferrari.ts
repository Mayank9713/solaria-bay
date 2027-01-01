import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ProceduralTextureSet } from '../textures';
import { CarTelemetry } from '../types';

/**
 * Loads the real CC-BY-4.0 Ferrari LaFerrari 3D model (/models/laferrari.glb)
 * styled directly after the user's Bianco Fuji pearl-white reference photograph:
 * - Bianco Fuji pearlescent white body paint (double-clearcoat MeshPhysicalMaterial)
 * - Gloss black / exposed carbon roof canopy, splitter, skirts & diffuser
 * - Satin-black 5-spoke forged wheels with Giallo Modena yellow brake calipers
 * - Ivory/white racing bucket seat accents inside the dark cabin
 * - All 4 real wheels spin smoothly & front wheels steer cleanly with stationary calipers
 * - Real projected SpotLight headlight beams, glowing LED brake/taillights & reverse lights
 * - Soft contact shadow grounding the car onto Solaria Bay's asphalt
 *
 * Model Credit: "Ferrari laferrari" by deepa.gurnani.ntpc (CC BY 4.0)
 * https://sketchfab.com/3d-models/ferrari-laferrari-46e5cedb114d49cd914e6f2bf8e7397a
 */

interface WheelRig {
  pivot: THREE.Group; // steering + vertical travel
  spinner: THREE.Group; // rolling spin only
  baseY: number;
  isFront: boolean;
}

export class LaFerrariModel {
  public readonly root: THREE.Group;
  public readonly chassis: THREE.Group;
  public readonly cockpitAnchor: THREE.Object3D;
  public readonly hoodAnchor: THREE.Object3D;

  public bodyPaintMat: THREE.MeshPhysicalMaterial;
  public carbonMat: THREE.MeshPhysicalMaterial;
  public glassMat: THREE.MeshPhysicalMaterial;

  public isLoaded = false;

  private readonly wheelRigs: WheelRig[] = [];
  private readonly headSpotL: THREE.SpotLight;
  private readonly headSpotR: THREE.SpotLight;
  private readonly taillightMats: THREE.MeshStandardMaterial[] = [];
  private readonly brakeLedMats: THREE.MeshStandardMaterial[] = [];
  private readonly headlightMats: THREE.MeshStandardMaterial[] = [];
  private readonly kersGlowMat: THREE.MeshBasicMaterial;
  private readonly loadingPlaceholder: THREE.Group;

  constructor(textures: ProceduralTextureSet) {
    this.root = new THREE.Group();
    this.chassis = new THREE.Group();
    this.root.add(this.chassis);

    // Bianco Fuji Pearlescent White (bright warm off-white matching uploaded photo!)
    this.bodyPaintMat = new THREE.MeshPhysicalMaterial({
      color: 0xf7f4ed,
      metalness: 0.08,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      envMapIntensity: 1.15,
    });

    this.carbonMat = new THREE.MeshPhysicalMaterial({
      color: 0x161920,
      map: textures.carbonMap,
      bumpMap: textures.carbonBump,
      bumpScale: 0.006,
      metalness: 0.3,
      roughness: 0.22,
      clearcoat: 0.92,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.25,
    });

    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x101822,
      metalness: 0.08,
      roughness: 0.03,
      transparent: true,
      opacity: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.85,
      side: THREE.DoubleSide,
    });

    // Soft contact shadow blob underneath car
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.85, 5.8),
      new THREE.MeshBasicMaterial({
        map: textures.contactShadowMap,
        transparent: true,
        depthWrite: false,
        opacity: 0.88,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.02;
    this.root.add(shadowPlane);

    // Subtle HY-KERS exhaust boost glow sprites at rear quad tips
    this.kersGlowMat = new THREE.MeshBasicMaterial({
      color: 0x2de2e6,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    for (const sx of [-0.66, -0.52, 0.52, 0.66]) {
      const g = new THREE.Mesh(new THREE.CircleGeometry(0.055, 10), this.kersGlowMat);
      g.position.set(sx, 0.42, -2.35);
      g.rotation.y = Math.PI;
      this.chassis.add(g);
    }

    // Real projected headlight beams
    this.headSpotL = new THREE.SpotLight(0xfff6e8, 0, 56, Math.PI * 0.23, 0.55, 1.25);
    this.headSpotL.position.set(0.72, 0.62, 2.15);
    this.headSpotL.target.position.set(0.85, -0.25, 28);
    this.chassis.add(this.headSpotL, this.headSpotL.target);

    this.headSpotR = new THREE.SpotLight(0xfff6e8, 0, 56, Math.PI * 0.23, 0.55, 1.25);
    this.headSpotR.position.set(-0.72, 0.62, 2.15);
    this.headSpotR.target.position.set(-0.85, -0.25, 28);
    this.chassis.add(this.headSpotR, this.headSpotR.target);

    // Camera Anchors (left-hand drive inside real LaFerrari cabin!)
    this.cockpitAnchor = new THREE.Object3D();
    this.cockpitAnchor.position.set(0.35, 0.87, 0.04);
    this.chassis.add(this.cockpitAnchor);

    this.hoodAnchor = new THREE.Object3D();
    this.hoodAnchor.position.set(0, 0.86, 1.05);
    this.chassis.add(this.hoodAnchor);

    // Ultra-subtle invisible placeholder shown only during first ~0.3s local GLB load
    this.loadingPlaceholder = new THREE.Group();
    const ph = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.9, 4.5),
      new THREE.MeshStandardMaterial({
        color: 0xf0ede5,
        transparent: true,
        opacity: 0.22,
      })
    );
    ph.position.y = 0.55;
    this.loadingPlaceholder.add(ph);
    this.chassis.add(this.loadingPlaceholder);

    this.loadRealLaFerrariGLB(textures);
  }

  private loadRealLaFerrariGLB(textures: ProceduralTextureSet): void {
    const loader = new GLTFLoader();
    loader.load(
      './models/laferrari.glb',
      (gltf) => {
        const model = gltf.scene;
        model.updateMatrixWorld(true);

        // Compute exact bounding box & normalize to real Ferrari LaFerrari length (4.702 m)
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const targetLen = 4.702;
        const scale = targetLen / Math.max(size.x, size.z);

        // Wrap normalized model centered at X=0, Z=0, bottom tire contact at Y=0.0
        const wrapper = new THREE.Group();
        model.scale.setScalar(scale);
        model.position.set(
          -center.x * scale,
          -box.min.y * scale,
          -center.z * scale
        );
        wrapper.add(model);
        wrapper.updateMatrixWorld(true);

        // Style every material to match the user's Bianco Fuji pearl-white photograph!
        const satinBlackWheelMat = new THREE.MeshStandardMaterial({
          color: 0x16191e,
          metalness: 0.62,
          roughness: 0.26,
          envMapIntensity: 1.2,
        });

        const yellowCaliperMat = new THREE.MeshPhysicalMaterial({
          color: 0xf4c400, // Signature Giallo Modena yellow calipers!
          metalness: 0.22,
          roughness: 0.2,
          clearcoat: 0.9,
          envMapIntensity: 1.1,
        });

        const ivorySeatMat = new THREE.MeshStandardMaterial({
          color: 0xe6e3dc, // Light ivory/white leather seats matching photo!
          roughness: 0.6,
          metalness: 0.04,
        });

        const tireRubberMat = new THREE.MeshStandardMaterial({
          color: 0x181a1f,
          roughness: 0.88,
          metalness: 0.04,
        });

        const brakeDiscMat = new THREE.MeshStandardMaterial({
          map: textures.brakeDiscMap,
          metalness: 0.72,
          roughness: 0.36,
        });

        // Apply materials carefully while preserving embedded textures/logos
        model.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          // Only outer body panels cast dynamic shadows (eliminates 300+ tiny interior shadow draw calls/frame!)
          const oMatName = (Array.isArray(obj.material) ? obj.material[0]?.name : obj.material?.name || '').toLowerCase();
          obj.castShadow = oMatName === 'body_color' || oMatName === 'carrbon';
          obj.receiveShadow = true;
          // NEVER allow Three.js to mistakenly frustum-cull hero car parts after wheel reparenting!
          obj.frustumCulled = false;

          // Check ancestor names for bucket seats
          let isSeat = false;
          let p: THREE.Object3D | null = obj;
          while (p) {
            if (p.name.startsWith('Bucket_Seat')) {
              isSeat = true;
              break;
            }
            p = p.parent;
          }

          const matArr = Array.isArray(obj.material) ? obj.material : [obj.material];
          const updated = matArr.map((orig) => {
            const name = (orig?.name || '').toLowerCase();

            // Main pearl-white body paint
            if (name === 'body_color' || name === 'm_u_xe') {
              return this.bodyPaintMat;
            }
            // Gloss exposed carbon roof / splitter / skirts / diffuser
            if (name === 'carrbon' || name.includes('carbon')) {
              return this.carbonMat;
            }
            // Signature Yellow Brake Calipers (replacing lime green in source model!)
            if (name === 'brake_calipers') {
              return yellowCaliperMat;
            }
            // Satin-black 5-spoke star wheels (matching photo!)
            if (name === 'lazang') {
              return satinBlackWheelMat;
            }
            // Dark rubber tires
            if (name === 'tire' || name === 'reifen_seite1' || name === 'profiel01') {
              return tireRubberMat;
            }
            // Carbon-ceramic brake discs
            if (name === 'disk') {
              return brakeDiscMat;
            }
            // Canopy glass (clear enough to see ivory seats inside!)
            if (name === 'kinh_xe') {
              return this.glassMat;
            }
            // Bucket seats -> ivory/white leather matching uploaded photo!
            if (isSeat && (name === 'interior_1' || name === 'alcantara_composite')) {
              return ivorySeatMat;
            }
            // Taillight & brake LEDs
            if (name === 'brakes_led' || name === 'den_duoi' || name === 'taillight_glass') {
              const m = new THREE.MeshStandardMaterial({
                color: 0xcc1018,
                emissive: 0xff1622,
                emissiveIntensity: name === 'brakes_led' ? 0.5 : 1.5,
                roughness: 0.12,
                metalness: 0.1,
                transparent: name === 'taillight_glass',
                opacity: name === 'taillight_glass' ? 0.88 : 1.0,
              });
              if (name === 'brakes_led') this.brakeLedMats.push(m);
              else this.taillightMats.push(m);
              return m;
            }
            // Headlight glass/emitters
            if (name === 'den_truoc') {
              const m = new THREE.MeshStandardMaterial({
                color: 0xf4f8ff,
                emissive: 0xffffff,
                emissiveIntensity: 0.55,
                roughness: 0.06,
                transparent: true,
                opacity: 0.65,
              });
              this.headlightMats.push(m);
              return m;
            }
            // Yellow Ferrari center cap / crest badge preserved
            if (name === 'carpaint_black1') {
              return new THREE.MeshPhysicalMaterial({
                color: 0xf2c900,
                metalness: 0.25,
                roughness: 0.2,
                clearcoat: 0.9,
              });
            }
            return orig;
          });

          obj.material = Array.isArray(obj.material) ? updated : updated[0];
        });

        // Add normalized real model to chassis
        this.chassis.remove(this.loadingPlaceholder);
        this.chassis.add(wrapper);
        this.chassis.updateMatrixWorld(true);

        // Rig the 4 REAL wheels & brake assemblies cleanly for spinning & steering!
        this.rigRealWheels(wrapper);

        // Re-center cockpit anchor cleanly at driver's eye level above dash cowl
        const seatNode = this.findByName(wrapper, 'Bucket_Seat2');
        if (seatNode) {
          const sBox = new THREE.Box3().setFromObject(seatNode);
          const sCtr = new THREE.Vector3();
          sBox.getCenter(sCtr);
          this.chassis.worldToLocal(sCtr);
          this.cockpitAnchor.position.set(sCtr.x, 0.96, sCtr.z - 0.02);
        }

        this.isLoaded = true;
      },
      undefined,
      (err) => {
        console.warn('Could not load laferrari.glb:', err);
      }
    );
  }

  private findByName(root: THREE.Object3D, name: string): THREE.Object3D | null {
    let found: THREE.Object3D | null = null;
    root.traverse((o) => {
      if (!found && o.name === name) found = o;
    });
    return found;
  }

  /**
   * Finds Wheel1..4 and their paired rubber tire meshes inside the GLB,
   * reparents each wheel onto a centered pivot (for steering + suspension travel)
   * and an inner spinner (for rolling rotation), while keeping yellow brake calipers stationary!
   */
  private rigRealWheels(wrapper: THREE.Group): void {
    const wheelNames = ['Wheel1', 'Wheel2', 'Wheel3', 'Wheel4'];
    const brakeNames = ['Brakes1', 'Brakes2', 'Brakes3', 'Brakes4'];

    // Collect top-level tire mesh nodes (separate from rim Wheel1..4 in Sketchfab hierarchy)
    const tireMeshes: THREE.Object3D[] = [];
    wrapper.traverse((o) => {
      if (o.name === 'Mesh1' || (o instanceof THREE.Mesh && /reifen|profiel|tire/i.test((o.material as THREE.Material)?.name || ''))) {
        if (!o.name.includes('Wheel')) {
          tireMeshes.push(o);
        }
      }
    });

    const wheelPivotsInfo: Array<{ center: THREE.Vector3; isFront: boolean; pivot: THREE.Group; spinner: THREE.Group }> = [];

    for (let i = 0; i < 4; i++) {
      const wheelObj = this.findByName(wrapper, wheelNames[i]);
      const brakeObj = this.findByName(wrapper, brakeNames[i]);
      if (!wheelObj) continue;

      const wBox = new THREE.Box3().setFromObject(wheelObj);
      const wCenter = new THREE.Vector3();
      wBox.getCenter(wCenter);
      this.chassis.worldToLocal(wCenter);

      const isFront = wCenter.z > 0;

      const pivot = new THREE.Group();
      pivot.position.copy(wCenter);
      this.chassis.add(pivot);

      const spinner = new THREE.Group();
      pivot.add(spinner);

      // Attach wheel rim cleanly in local space around pivot center
      spinner.attach(wheelObj);

      // Attach stationary brake caliper & disc to steering pivot (so front calipers steer with the wheel!)
      if (brakeObj) {
        pivot.attach(brakeObj);
      }

      wheelPivotsInfo.push({ center: wCenter, isFront, pivot, spinner });
      this.wheelRigs.push({ pivot, spinner, baseY: wCenter.y, isFront });
    }

    // Match each loose tire mesh to its closest wheel spinner so tires spin WITH rims!
    for (const tm of tireMeshes) {
      if (tm.parent && wheelPivotsInfo.some((wp) => wp.spinner === tm.parent)) continue;
      // Avoid re-attaching if an ancestor is already in a spinner
      let underSpinner = false;
      let p: THREE.Object3D | null = tm.parent;
      while (p) {
        if (wheelPivotsInfo.some((wp) => wp.spinner === p)) {
          underSpinner = true;
          break;
        }
        p = p.parent;
      }
      if (underSpinner) continue;

      const tBox = new THREE.Box3().setFromObject(tm);
      const tCtr = new THREE.Vector3();
      tBox.getCenter(tCtr);
      this.chassis.worldToLocal(tCtr);

      let best: (typeof wheelPivotsInfo)[0] | null = null;
      let bestDist = 0.65;
      for (const wp of wheelPivotsInfo) {
        const d = wp.center.distanceTo(tCtr);
        if (d < bestDist) {
          bestDist = d;
          best = wp;
        }
      }
      if (best) {
        best.spinner.attach(tm);
      }
    }
  }

  public update(t: CarTelemetry, _nowSec: number, isNightOrRain: boolean): void {
    this.root.position.set(t.x, t.y, t.z);
    this.root.rotation.y = t.headingRad;

    // Weight-transfer chassis pitch & roll
    this.chassis.rotation.x = t.pitchRad;
    this.chassis.rotation.z = t.rollRad;

    // Animate real wheels: steering, suspension travel & rolling spin
    const maxSteerVis = 0.42;
    for (let i = 0; i < this.wheelRigs.length; i++) {
      const rig = this.wheelRigs[i];
      const travelIdx = rig.isFront ? (rig.pivot.position.x > 0 ? 0 : 1) : rig.pivot.position.x > 0 ? 2 : 3;
      rig.pivot.position.y = rig.baseY + t.wheelTravel[travelIdx] * 0.45;
      if (rig.isFront) {
        rig.pivot.rotation.y = -t.steering * maxSteerVis;
      }
      rig.spinner.rotation.x = t.wheelSpin[travelIdx];
    }

    // Dynamic lights
    const headlightsActive = t.headlightsOn || isNightOrRain;
    this.headSpotL.intensity = headlightsActive ? 48 : 0;
    this.headSpotR.intensity = headlightsActive ? 48 : 0;
    for (const m of this.headlightMats) {
      m.emissiveIntensity = headlightsActive ? 3.2 : 0.45;
    }

    const braking = t.brake > 0.08 || t.handbrake;
    for (const m of this.brakeLedMats) {
      m.emissiveIntensity = braking ? 5.0 : 0.4;
    }
    for (const m of this.taillightMats) {
      m.emissiveIntensity = braking ? 3.6 : headlightsActive ? 2.4 : 1.1;
    }

    this.kersGlowMat.opacity = t.boostActive ? 0.85 : 0.0;
  }
}
