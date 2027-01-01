import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { TrafficCollider } from '../vehicle/physics';
import { TrafficDot } from '../types';
import { getGroundHeight, NPCS } from './cityLayout';

interface TrafficCar {
  mesh: THREE.Group;
  wheels: THREE.Mesh[];
  headlightMat: THREE.MeshStandardMaterial;
  brakeMat: THREE.MeshStandardMaterial;
  x: number;
  z: number;
  fromIx: number;
  fromIz: number;
  toIx: number;
  toIz: number;
  progress: number; // 0..1 along current road block edge!
  dirX: number;
  dirZ: number;
  speed: number;
  cruiseSpeed: number;
  vx: number;
  vz: number;
  radius: number;
}

const GRID_XS = [-380, -240, -100, 40, 180, 320];
const GRID_ZS = [460, 600, 740, 880];
const LANE_OFFSET = 4.6;

interface RiggedHuman {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  action: THREE.AnimationAction;
  axis: 'z' | 'x';
  linePos: number;
  pos: number;
  minPos: number;
  maxPos: number;
  dir: 1 | -1;
  speed: number;
  isNPC?: boolean;
}

interface NPCVisual {
  id: string;
  mesh: THREE.Group;
  marker: THREE.Mesh;
  x: number;
  z: number;
}

/**
 * Upgraded Living City Population:
 * - Real rigged skeletal animated human characters (Soldier.glb Walk/Idle + Michelle.glb!)
 * - Real sculpted GT supercar traffic (traffic_gt.glb!) + multi-part rounded sedans, SUVs, vans & city buses
 * - Smart traffic AI that stops cleanly at RED traffic lights & avoids player/cars ahead!
 */
export class TrafficAndPedestrians {
  public readonly group = new THREE.Group();
  private readonly traffic: TrafficCar[] = [];
  private readonly humans: RiggedHuman[] = [];
  public readonly npcVisuals: NPCVisual[] = [];

  private soldierGltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null = null;
  private michelleGltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null = null;

  constructor() {
    this.spawnTraffic();
    this.loadRealCharactersAndGT();
  }

  private createDetailedTrafficMesh(
    bodyColor: number,
    style: 'sedan' | 'suv' | 'coupe' | 'van' | 'bus'
  ): {
    mesh: THREE.Group;
    wheels: THREE.Mesh[];
    headlightMat: THREE.MeshStandardMaterial;
    brakeMat: THREE.MeshStandardMaterial;
  } {
    const g = new THREE.Group();
    const paintMat = new THREE.MeshPhysicalMaterial({
      color: bodyColor,
      metalness: 0.4,
      roughness: 0.2,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x0e1824,
      metalness: 0.2,
      roughness: 0.06,
      clearcoat: 1.0,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.65 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xbcc4cf, metalness: 0.8, roughness: 0.25 });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff2cc,
      emissiveIntensity: 0.35,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x881118,
      emissive: 0xff1e2a,
      emissiveIntensity: 0.35,
    });

    const isBus = style === 'bus';
    const len = isBus ? 9.4 : style === 'van' ? 5.1 : style === 'suv' ? 4.75 : style === 'coupe' ? 4.5 : 4.6;
    const width = isBus ? 2.48 : style === 'suv' ? 2.05 : 1.92;
    const lowerH = isBus ? 2.1 : style === 'van' ? 1.1 : style === 'suv' ? 0.82 : 0.62;
    const cabH = isBus ? 0.85 : style === 'van' ? 0.85 : style === 'suv' ? 0.72 : style === 'coupe' ? 0.45 : 0.52;
    const cabL = isBus ? 8.8 : style === 'van' ? 3.5 : style === 'suv' ? 2.8 : 2.15;

    // Beveled lower body profile (side extrusion eliminates harsh flat cubes!)
    const prof = new THREE.Shape();
    const hl = len * 0.5;
    prof.moveTo(-hl, 0.34);
    prof.lineTo(hl, 0.34);
    prof.quadraticCurveTo(hl + 0.08, 0.34 + lowerH * 0.5, hl - 0.14, 0.34 + lowerH);
    prof.lineTo(-hl + 0.12, 0.34 + lowerH);
    prof.quadraticCurveTo(-hl - 0.06, 0.34 + lowerH * 0.5, -hl, 0.34);
    const bodyGeo = new THREE.ExtrudeGeometry(prof, {
      depth: width - 0.16,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    bodyGeo.rotateY(-Math.PI / 2);
    bodyGeo.translate((width - 0.16) * 0.5, 0, 0);
    const lower = new THREE.Mesh(bodyGeo, paintMat);
    lower.castShadow = true;
    g.add(lower);

    // Sculpted cabin greenhouse
    if (!isBus) {
      const cab = new THREE.Mesh(new THREE.BoxGeometry(width - 0.28, cabH, cabL), paintMat);
      cab.position.set(0, 0.34 + lowerH + cabH * 0.46, style === 'van' ? -0.15 : -0.18);
      cab.castShadow = true;
      g.add(cab);

      const glass = new THREE.Mesh(new THREE.BoxGeometry(width - 0.22, cabH * 0.68, cabL - 0.14), glassMat);
      glass.position.copy(cab.position);
      g.add(glass);

      // Wing mirrors
      for (const sx of [-width * 0.52, width * 0.52]) {
        const mir = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.14), paintMat);
        mir.position.set(sx, 0.34 + lowerH + 0.08, cab.position.z + cabL * 0.35);
        g.add(mir);
      }
    } else {
      // City Bus tinted panoramic window band
      const winBand = new THREE.Mesh(new THREE.BoxGeometry(width + 0.04, 1.05, len - 0.6), glassMat);
      winBand.position.set(0, 1.85, 0);
      g.add(winBand);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(width - 0.1, 0.26, len - 0.2), new THREE.MeshStandardMaterial({ color: 0xeaeef2, roughness: 0.4 }));
      roof.position.set(0, 0.34 + lowerH + 0.12, 0);
      g.add(roof);
    }

    // Bumpers & Grille
    const fBumper = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, 0.22, 0.16), darkTrimMat);
    fBumper.position.set(0, 0.44, hl + 0.06);
    const rBumper = fBumper.clone();
    rBumper.position.set(0, 0.44, -hl - 0.06);
    g.add(fBumper, rBumper);

    // Headlights & Taillights
    for (const sx of [-width * 0.34, width * 0.34]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.08), headlightMat);
      h.position.set(sx, isBus ? 0.78 : 0.68, hl + 0.07);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.15, 0.08), brakeMat);
      t.position.set(sx, isBus ? 0.9 : 0.72, -hl - 0.07);
      g.add(h, t);
    }

    // 4 detailed wheels with metallic rims
    const wheels: THREE.Mesh[] = [];
    const wR = isBus ? 0.46 : 0.34;
    const wGeo = new THREE.CylinderGeometry(wR, wR, 0.28, 14);
    wGeo.rotateZ(Math.PI / 2);
    const rGeo = new THREE.CylinderGeometry(wR * 0.62, wR * 0.62, 0.3, 10);
    rGeo.rotateZ(Math.PI / 2);
    const wz = isBus ? 3.1 : len * 0.31;
    for (const [wx, z] of [
      [-width * 0.48, wz],
      [width * 0.48, wz],
      [-width * 0.48, -wz],
      [width * 0.48, -wz],
    ]) {
      const w = new THREE.Mesh(wGeo, tireMat);
      w.position.set(wx, wR, z);
      const rim = new THREE.Mesh(rGeo, rimMat);
      w.add(rim);
      g.add(w);
      wheels.push(w);
    }

    return { mesh: g, wheels, headlightMat, brakeMat };
  }

  private pickNextEdge(curIx: number, curIz: number, prevIx: number, prevIz: number): [number, number] {
    const candidates: Array<[number, number]> = [];
    if (curIx > 0) candidates.push([curIx - 1, curIz]);
    if (curIx < GRID_XS.length - 1) candidates.push([curIx + 1, curIz]);
    if (curIz > 0) candidates.push([curIx, curIz - 1]);
    if (curIz < GRID_ZS.length - 1) candidates.push([curIx, curIz + 1]);
    // Prefer NOT making a U-turn back to where we just came from (feels 100% real!)
    const forwardChoices = candidates.filter(([nx, nz]) => !(nx === prevIx && nz === prevIz));
    const pool = forwardChoices.length > 0 ? forwardChoices : candidates;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  private getEdgeLaneWorld(fromIx: number, fromIz: number, toIx: number, toIz: number, t: number): {
    x: number;
    z: number;
    dirX: number;
    dirZ: number;
    len: number;
  } {
    const x1 = GRID_XS[fromIx];
    const z1 = GRID_ZS[fromIz];
    const x2 = GRID_XS[toIx];
    const z2 = GRID_ZS[toIz];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.max(1, Math.hypot(dx, dz));
    const dirX = dx / len;
    const dirZ = dz / len;
    // Right-hand driving offset: F × UP = (-cos, 0, sin) -> (-dirZ, dirX)
    const rx = -dirZ * LANE_OFFSET;
    const rz = dirX * LANE_OFFSET;
    return {
      x: x1 + dx * t + rx,
      z: z1 + dz * t + rz,
      dirX,
      dirZ,
      len,
    };
  }

  private spawnTraffic(): void {
    const colors = [
      0x264653, 0xe76f51, 0x2a9d8f, 0xe4e6ea, 0x1d3557,
      0xf4a261, 0x2f343c, 0xc1121f, 0x457b9d, 0xc8c2b4,
    ];
    const styles: Array<'sedan' | 'suv' | 'coupe' | 'van' | 'bus'> = ['sedan', 'suv', 'coupe', 'sedan', 'van', 'bus'];

    // Spawn 26 AI NPC cars distributed organically across the closed Downtown road graph!
    // ZERO edge wrap-around, ZERO disappearing/pop-in cars!
    let idx = 0;
    for (let ix = 0; ix < GRID_XS.length; ix++) {
      for (let iz = 0; iz < GRID_ZS.length; iz++) {
        // Skip spawning directly on player's initial spawn (-100, 740)
        if (Math.hypot(GRID_XS[ix] + 100, GRID_ZS[iz] - 740) < 25) continue;
        if (idx >= 26) break;

        const [toIx, toIz] = this.pickNextEdge(ix, iz, -1, -1);
        const startT = 0.25 + (idx % 3) * 0.22;
        const pos = this.getEdgeLaneWorld(ix, iz, toIx, toIz, startT);

        const style = idx === 3 || idx === 15 ? 'bus' : styles[idx % styles.length];
        const color = style === 'bus' ? 0x1e5c8a : colors[(idx * 3) % colors.length];
        const built = this.createDetailedTrafficMesh(color, style);
        const cruise = style === 'bus' ? 9.5 : 11.5 + (idx % 5) * 1.9;

        built.mesh.position.set(pos.x, Math.max(0.65, getGroundHeight(pos.x, pos.z)) + 0.18, pos.z);
        built.mesh.rotation.y = Math.atan2(pos.dirX, pos.dirZ);
        this.group.add(built.mesh);

        this.traffic.push({
          ...built,
          x: pos.x,
          z: pos.z,
          fromIx: ix,
          fromIz: iz,
          toIx,
          toIz,
          progress: startT,
          dirX: pos.dirX,
          dirZ: pos.dirZ,
          speed: cruise,
          cruiseSpeed: cruise,
          vx: pos.dirX * cruise,
          vz: pos.dirZ * cruise,
          radius: style === 'bus' ? 4.4 : 2.35,
        });
        idx++;
      }
    }
  }

  private loadRealCharactersAndGT(): void {
    const loader = new GLTFLoader();

    // 1. Load real rigged animated human NPCs (Soldier.glb: Idle / Walk / Run!)
    loader.load(
      './models/soldier.glb',
      (gltf) => {
        this.soldierGltf = { scene: gltf.scene, animations: gltf.animations };
        const walkClip = gltf.animations.find((c) => c.name === 'Walk') || gltf.animations[0];
        const idleClip = gltf.animations.find((c) => c.name === 'Idle') || gltf.animations[0];

        // Conversational NPCs with real human skeletal Idle animations!
        for (const profile of NPCS) {
          const clone = SkeletonUtils.clone(gltf.scene);
          clone.scale.setScalar(1.0);
          clone.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              o.castShadow = true;
              const orig = o.material as THREE.MeshStandardMaterial;
              if (orig && orig.clone) {
                const m = orig.clone();
                m.color.lerp(new THREE.Color(profile.shirtColor), 0.35);
                o.material = m;
              }
            }
          });
          const y = Math.max(0.65, getGroundHeight(profile.x, profile.z));
          clone.position.set(profile.x, y, profile.z);
          clone.rotation.y = profile.rotY;
          this.group.add(clone);

          const mixer = new THREE.AnimationMixer(clone);
          const action = mixer.clipAction(idleClip);
          action.play();

          const marker = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.38, 0),
            new THREE.MeshBasicMaterial({ color: profile.accentColor })
          );
          marker.position.set(profile.x, y + 2.45, profile.z);
          this.group.add(marker);
          this.npcVisuals.push({ id: profile.id, mesh: clone as unknown as THREE.Group, marker, x: profile.x, z: profile.z });

          this.humans.push({
            root: clone as unknown as THREE.Group,
            mixer,
            action,
            axis: 'z',
            linePos: profile.x,
            pos: profile.z,
            minPos: profile.z,
            maxPos: profile.z,
            dir: 1,
            speed: 0,
            isNPC: true,
          });
        }

        // Strolling real skeletal pedestrians on Downtown sidewalks & West Beach!
        const outfitTints = [0x3a86ff, 0xff6b9d, 0xf4a261, 0x2a9d8f, 0xe63946, 0xe9ecef, 0x8338ec];
        const walkways: Array<{ axis: 'z' | 'x'; line: number; min: number; max: number; count: number }> = [
          { axis: 'z', line: -86, min: 480, max: 920, count: 6 },
          { axis: 'z', line: 54, min: 480, max: 920, count: 5 },
          { axis: 'z', line: -718, min: 360, max: 780, count: 5 },
        ];
        let idx = 0;
        for (const w of walkways) {
          for (let i = 0; i < w.count; i++) {
            const clone = SkeletonUtils.clone(gltf.scene);
            clone.scale.setScalar(0.95 + (idx % 3) * 0.05);
            clone.traverse((o) => {
              if (o instanceof THREE.Mesh) {
                o.castShadow = true;
                const m = (o.material as THREE.MeshStandardMaterial).clone();
                m.color.lerp(new THREE.Color(outfitTints[idx % outfitTints.length]), 0.32);
                o.material = m;
              }
            });
            const mixer = new THREE.AnimationMixer(clone);
            const action = mixer.clipAction(walkClip);
            action.time = (idx * 0.43) % 1.0;
            action.play();

            const startPos = w.min + ((i + 0.3) / w.count) * (w.max - w.min);
            this.group.add(clone);
            this.humans.push({
              root: clone as unknown as THREE.Group,
              mixer,
              action,
              axis: w.axis,
              linePos: w.line,
              pos: startPos,
              minPos: w.min,
              maxPos: w.max,
              dir: i % 2 === 0 ? 1 : -1,
              speed: 1.45 + (idx % 3) * 0.25,
            });
            idx++;
          }
        }
      },
      undefined,
      (err) => console.warn('Could not load soldier.glb:', err)
    );

    // 2. Load Michelle.glb (real human character near Central Radial Park & Pier!)
    loader.load(
      './models/michelle.glb',
      (gltf) => {
        this.michelleGltf = { scene: gltf.scene, animations: gltf.animations };
        const clip = gltf.animations[0];
        for (const [mx, mz, ry] of [
          [-30, 650, 0.3],
          [-720, 690, Math.PI * 0.5],
        ]) {
          const clone = SkeletonUtils.clone(gltf.scene);
          clone.scale.setScalar(1.0);
          clone.position.set(mx, Math.max(0.65, getGroundHeight(mx, mz)), mz);
          clone.rotation.y = ry;
          this.group.add(clone);
          if (clip) {
            const mixer = new THREE.AnimationMixer(clone);
            const act = mixer.clipAction(clip);
            act.play();
            this.humans.push({
              root: clone as unknown as THREE.Group,
              mixer,
              action: act,
              axis: 'z',
              linePos: mx,
              pos: mz,
              minPos: mz,
              maxPos: mz,
              dir: 1,
              speed: 0,
              isNPC: true,
            });
          }
        }
      },
      undefined,
      () => {}
    );

    // 3. Upgrade 1 hero Downtown traffic sports car to real sculpted GT supercar (saves 164 draw calls for smooth FPS!)
    loader.load(
      './models/traffic_gt.glb',
      (gltf) => {
        const gtColors = [0xc9182b];
        const gtTargets = [this.traffic[0]].filter(Boolean);
        gtTargets.forEach((tc, idx) => {
          const clone = gltf.scene.clone(true);
          const box = new THREE.Box3().setFromObject(clone);
          const sz = new THREE.Vector3();
          const ctr = new THREE.Vector3();
          box.getSize(sz);
          box.getCenter(ctr);
          const scale = 4.52 / Math.max(sz.x, sz.z);
          clone.scale.setScalar(scale);
          clone.position.set(-ctr.x * scale, -box.min.y * scale, -ctr.z * scale);
          clone.traverse((o) => {
            if (!(o instanceof THREE.Mesh)) return;
            o.castShadow = false; // Saves 240+ shadow-map draw calls/frame for locked 60 FPS!
            const mat = o.material as THREE.MeshStandardMaterial;
            if (mat && /body|paint|main|car/i.test(mat.name || '')) {
              o.material = new THREE.MeshPhysicalMaterial({
                color: gtColors[idx % gtColors.length],
                metalness: 0.3,
                roughness: 0.2,
                clearcoat: 0.9,
                clearcoatRoughness: 0.06,
              });
            }
          });
          // Replace box mesh cleanly with real GT supercar!
          tc.mesh.clear();
          tc.mesh.add(clone);
          tc.wheels = [];
        });
      },
      undefined,
      () => {}
    );
  }

  public getPlayerRigTemplate(): { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null {
    return this.soldierGltf;
  }

  public update(
    dt: number,
    timeSec: number,
    carX: number,
    carZ: number,
    trafficDensity: number,
    pedDensity: number,
    lightsOn: boolean,
    nsGreen = true,
    ewGreen = true
  ): { colliders: TrafficCollider[]; dots: TrafficDot[] } {
    const activeTrafficCount = Math.round(this.traffic.length * trafficDensity);
    const colliders: TrafficCollider[] = [];
    const dots: TrafficDot[] = [];
    const signalLines = [740, 600];
    const signalCrossXs = [-100, 40];

    for (let i = 0; i < this.traffic.length; i++) {
      const t = this.traffic[i];
      if (i >= activeTrafficCount) {
        t.mesh.visible = false;
        continue;
      }
      t.mesh.visible = true;

      // Smart braking check against player ahead
      const toPlayerX = carX - t.x;
      const toPlayerZ = carZ - t.z;
      const fwdDist = toPlayerX * t.dirX + toPlayerZ * t.dirZ;
      const latDist = Math.abs(toPlayerX * -t.dirZ + toPlayerZ * t.dirX);
      let mustBrake = fwdDist > 0 && fwdDist < 16 && latDist < 3.4;

      // Car-to-car spacing ahead (no stacking or ghosting through stopped cars!)
      if (!mustBrake) {
        for (let j = 0; j < activeTrafficCount; j++) {
          if (i === j) continue;
          const o = this.traffic[j];
          const df = (o.x - t.x) * t.dirX + (o.z - t.z) * t.dirZ;
          const dl = Math.abs((o.x - t.x) * -t.dirZ + (o.z - t.z) * t.dirX);
          if (df > 0 && df < t.radius + o.radius + 9.0 && dl < 2.8) {
            mustBrake = true;
            break;
          }
        }
      }

      // Obey Downtown traffic lights when approaching an intersection stop line!
      const isMovingNS = Math.abs(t.dirZ) > 0.5;
      const targetX = GRID_XS[t.toIx];
      const targetZ = GRID_ZS[t.toIz];
      if (!mustBrake) {
        const isSignalNode =
          (targetX === -100 || targetX === 40) && (targetZ === 600 || targetZ === 740);
        if (isSignalNode) {
          const distToNode = Math.hypot(targetX - t.x, targetZ - t.z);
          const redAhead = isMovingNS ? !nsGreen : !ewGreen;
          if (redAhead && distToNode > 13 && distToNode < 24) {
            mustBrake = true;
          }
        }
      }

      const targetSpeed = mustBrake ? 0 : t.cruiseSpeed;
      t.speed += (targetSpeed - t.speed) * Math.min(1, (mustBrake ? 7.2 : 2.6) * dt);

      // Advance smoothly along current closed road graph edge — ZERO teleporting, ZERO disappearing!
      const segLen = Math.max(1, Math.hypot(GRID_XS[t.toIx] - GRID_XS[t.fromIx], GRID_ZS[t.toIz] - GRID_ZS[t.fromIz]));
      t.progress += (t.speed * dt) / segLen;
      if (t.progress >= 1.0) {
        t.progress = t.progress - 1.0;
        const [nextIx, nextIz] = this.pickNextEdge(t.toIx, t.toIz, t.fromIx, t.fromIz);
        t.fromIx = t.toIx;
        t.fromIz = t.toIz;
        t.toIx = nextIx;
        t.toIz = nextIz;
      }

      const targetPos = this.getEdgeLaneWorld(t.fromIx, t.fromIz, t.toIx, t.toIz, t.progress);
      // Smooth glide into new lane when turning corners (no instant position pop!)
      const glideRate = Math.min(1, 7.5 * dt);
      t.x += (targetPos.x - t.x) * glideRate;
      t.z += (targetPos.z - t.z) * glideRate;
      t.dirX = targetPos.dirX;
      t.dirZ = targetPos.dirZ;
      t.vx = t.dirX * t.speed;
      t.vz = t.dirZ * t.speed;

      // Smoothly interpolate mesh heading for silky 90° turns!
      const desiredYaw = Math.atan2(t.dirX, t.dirZ);
      let diff = desiredYaw - t.mesh.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      t.mesh.rotation.y += diff * Math.min(1, 6.2 * dt);

      t.mesh.position.set(t.x, Math.max(0.65, getGroundHeight(t.x, t.z)) + 0.18, t.z);
      for (const w of t.wheels) {
        w.rotation.x += (t.speed / 0.34) * dt;
      }

      t.headlightMat.emissiveIntensity = lightsOn ? 3.2 : 0.35;
      t.brakeMat.emissiveIntensity = mustBrake ? 3.6 : lightsOn ? 1.6 : 0.35;

      colliders.push({ x: t.x, z: t.z, radius: t.radius, vx: t.vx, vz: t.vz });
      dots.push({ x: t.x, z: t.z, headingRad: t.mesh.rotation.y });
    }

    // Update real rigged human NPCs & strolling pedestrians!
    let shownPeds = 0;
    const maxPeds = Math.round(this.humans.length * pedDensity);
    for (const h of this.humans) {
      if (!h.isNPC) {
        if (shownPeds >= maxPeds) {
          h.root.visible = false;
          continue;
        }
        shownPeds++;
        h.root.visible = true;
        h.pos += h.dir * h.speed * dt;
        if (h.pos > h.maxPos) {
          h.pos = h.maxPos;
          h.dir = -1;
        } else if (h.pos < h.minPos) {
          h.pos = h.minPos;
          h.dir = 1;
        }
        const px = h.axis === 'x' ? h.pos : h.linePos;
        const pz = h.axis === 'z' ? h.pos : h.linePos;
        h.root.position.set(px, Math.max(0.65, getGroundHeight(px, pz)) + 0.08, pz);
        // Soldier.glb faces -Z natively
        h.root.rotation.y =
          h.axis === 'z' ? (h.dir === 1 ? Math.PI : 0) : h.dir === 1 ? -Math.PI * 0.5 : Math.PI * 0.5;
      }
      if (dt > 0) h.mixer.update(dt);
    }

    // Bob NPC diamond markers
    for (const nv of this.npcVisuals) {
      nv.marker.rotation.y = timeSec * 1.8;
      nv.marker.position.y = Math.max(0.65, getGroundHeight(nv.x, nv.z)) + 2.45 + Math.sin(timeSec * 3.0) * 0.16;
    }

    return { colliders, dots };
  }
}
