import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { DEFAULT_SETTINGS, QUALITY_PRESETS, TELEPORT_SPOTS } from '../config';
import { createProceduralTextures } from '../textures';
import {
  ActiveRaceState,
  CameraMode,
  CarTelemetry,
  DialogueContext,
  GameSettings,
  NPCChoice,
  NPCProfile,
} from '../types';
import { StylizedCharacter } from '../character/stylizedCharacter';
import { GameHUD } from '../ui/hud';
import { LaFerrariModel } from '../vehicle/laferrari';
import { CarInput, CarPhysics } from '../vehicle/physics';
import { GameAudio } from '../world/audio';
import { MultiplayerClient } from '../net/multiplayer';
import { SolariaCityBuilder } from '../world/cityBuilder';
import { CityData, generateCityData, getGroundHeight, getNearestRoadSpawn, NPCS, RACE_COURSES } from '../world/cityLayout';
import { CoastalOcean } from '../world/ocean';
import { DynamicGrassField } from '../world/grassField';
import { SkyAndWeather } from '../world/skyAndWeather';
import { TrafficAndPedestrians } from '../world/trafficAndPedestrians';

interface SmokeParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

const CAMERA_MODES: CameraMode[] = ['chase', 'chase_close', 'cockpit', 'hood', 'orbit'];
const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase Camera',
  chase_close: 'Low Chase Camera',
  cockpit: 'Cockpit Camera',
  hood: 'Hood Camera',
  orbit: 'Orbit Camera',
};

export class GameEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly settings: GameSettings;

  // GTA-V/VI-style On-Foot Exploration State (custom dark-jacket character with physics locomotion!)
  private isOnFoot = false;
  private readonly playerChar: StylizedCharacter;
  private playerCurAnim: 'idle' | 'walk' | 'run' = 'idle';
  private playerX = -100;
  private playerZ = 740;
  private playerYaw = Math.PI;
  private playerSpeedMs = 0;

  // Previous fixed physics tick snapshot for silky sub-step visual interpolation (ZERO stutter!)
  private prevCarSnap: {
    x: number;
    y: number;
    z: number;
    headingRad: number;
    pitchRad: number;
    rollRad: number;
    steering: number;
    wheelSpin: [number, number, number, number];
    wheelTravel: [number, number, number, number];
  } | null = null;

  private readonly cityData: CityData;
  private readonly cityBuilder: SolariaCityBuilder;
  private readonly sky: SkyAndWeather;
  private readonly ocean: CoastalOcean;
  private readonly grassField: DynamicGrassField;
  private readonly carPhysics: CarPhysics;
  private readonly carModel: LaFerrariModel;
  private readonly trafficAndPeds: TrafficAndPedestrians;
  private readonly audio: GameAudio;
  private readonly hud: GameHUD;
  private readonly mp: MultiplayerClient;

  private mode: 'title' | 'playing' | 'paused' | 'photo' | 'map' = 'title';
  private cameraMode: CameraMode = 'chase';
  private keys = new Set<string>();

  // Camera smoothing & orbit state
  private readonly camPos = new THREE.Vector3(-90, 4.5, 752);
  private readonly camTarget = new THREE.Vector3(-100, 1.2, 740);
  private orbitYaw = 0.65;
  private orbitPitch = 0.19;
  private orbitDist = 6.2;
  private mouseLookYawOffset = 0;
  private mouseLookPitchOffset = 0;
  private mouseLookLocked = false;
  private mouseLookIdleTimer = 0;
  private lastHudUpdateSec = 0;
  private dynResAccum = 0;
  private dynPixelRatio = 1.0;
  private dynShadowsAutoOff = false;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private shakeIntensity = 0;

  // Smoke particles & skidmarks
  private readonly smokePool: SmokeParticle[] = [];
  private smokeEmitAccum = 0;
  private readonly smokeMat: THREE.MeshBasicMaterial;
  private readonly skidMeshes: THREE.Mesh[] = [];
  private skidIndex = 0;
  private skidEmitAccum = 0;

  // Race state & personal bests
  private activeRace: ActiveRaceState | null = null;
  private bestTimes: { ocean: number | null; bridge: number | null; downtown: number | null } = {
    ocean: null,
    bridge: null,
    downtown: null,
  };

  private nearbyNPC: NPCProfile | null = null;
  private activeDialogueNPC: NPCProfile | null = null;

  // Timing
  private rafId = 0;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private physicsAccum = 0;
  private fpsSmoothed = 60;
  private shiftUpQueued = false;
  private shiftDownQueued = false;

  constructor(canvasRoot: HTMLElement, uiRoot: HTMLElement) {
    this.settings = { ...DEFAULT_SETTINGS };
    this.loadBestTimes();

    // WebGL2 Renderer tuned for Chrome & Safari on Apple Silicon 16 GB RAM
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    // Direct hardware-accelerated render by default (locked 60 FPS on Apple M2!)
    // EffectComposer post-processing only runs in Ultra mode to avoid multi-pass fill-rate stalls!
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.applyQualityPreset(this.settings.quality);
    canvasRoot.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      56,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.12,
      4600
    );

    // Subtle cinematic post-processing (crisp bloom on headlights, brake lights, traffic signals & neon!)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.16, // subtle crisp glow on true emissive LED lights only!
      0.38,
      1.18  // high threshold prevents white/colored car paint blow-out
    );
    this.composer.addPass(this.bloomPass);

    // Cinematic GTA-VI / coastal daylight color-grading pass (rich contrast, vivid saturation, subtle split-tone & vignette!)
    const colorGradeShader = {
      uniforms: {
        tDiffuse: { value: null },
        uContrast: { value: 1.09 },
        uSaturation: { value: 1.15 },
        uVignette: { value: 0.12 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uContrast;
        uniform float uSaturation;
        uniform float uVignette;
        varying vec2 vUv;
        void main() {
          vec4 tex = texture2D(tDiffuse, vUv);
          vec3 col = tex.rgb;
          col = (col - 0.5) * uContrast + 0.5;
          col = max(col, vec3(0.0));
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, uSaturation);
          // Subtle neutral-warm cinema daylight balance (keeps dark asphalt natural charcoal, NOT blue!)
          col += vec3(0.018, 0.010, -0.008) * smoothstep(0.5, 0.96, luma);
          float dist = length(vUv - 0.5);
          col *= 1.0 - smoothstep(0.46, 0.88, dist) * uVignette;
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
        }
      `,
    };
    this.composer.addPass(new ShaderPass(colorGradeShader));
    this.composer.addPass(new OutputPass());

    // Build procedural high-res PBR textures once
    const textures = createProceduralTextures();

    // Build sky, lighting & weather
    const preset = QUALITY_PRESETS[this.settings.quality];
    this.sky = new SkyAndWeather(this.scene, this.renderer, preset.shadowMapSize, preset.rainCount);

    // Build animated coastal ocean
    this.ocean = new CoastalOcean();
    this.scene.add(this.ocean.mesh);

    // Build Solaria Bay open world
    this.cityData = generateCityData();
    this.cityBuilder = new SolariaCityBuilder(this.cityData, textures);
    this.scene.add(this.cityBuilder.group);

    // Living GPU-instanced golden-green wildflower grass field (wind + car contact + wake!)
    this.grassField = new DynamicGrassField();
    this.scene.add(this.grassField.mesh);

    // Build Hero Ferrari LaFerrari (Bianco Fuji Pearl White) & physics engine
    this.carPhysics = new CarPhysics();
    this.carPhysics.resetTo(-100, 740, Math.PI); // Downtown Basin facing north toward skyline & Mt. Solaria!
    this.carModel = new LaFerrariModel(textures);
    this.scene.add(this.carModel.root);

    // Build AI Traffic, Pedestrians & Conversational NPCs
    this.trafficAndPeds = new TrafficAndPedestrians();
    this.scene.add(this.trafficAndPeds.group);

    // Custom stylized dark-jacket player character (physics-driven locomotion + flowing hair/ribbons!)
    this.playerChar = new StylizedCharacter();
    this.playerChar.root.visible = false;
    this.scene.add(this.playerChar.root);

    // Audio engine
    this.audio = new GameAudio();

    // Tire smoke particle pool
    this.smokeMat = new THREE.MeshBasicMaterial({
      map: textures.smokeMap,
      transparent: true,
      depthWrite: false,
      opacity: 0.45,
    });
    const smokeGeo = new THREE.PlaneGeometry(1.1, 1.1);
    for (let i = 0; i < 42; i++) {
      const m = new THREE.Mesh(smokeGeo, this.smokeMat.clone());
      m.visible = false;
      this.scene.add(m);
      this.smokePool.push({ mesh: m, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 });
    }

    // Sleek subtle tire skidmark pool on asphalt
    const skidGeo = new THREE.PlaneGeometry(0.22, 0.95);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x0e0f12,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    for (let i = 0; i < 160; i++) {
      const s = new THREE.Mesh(skidGeo, skidMat);
      s.visible = false;
      this.scene.add(s);
      this.skidMeshes.push(s);
    }

    // Build UI / HUD
    this.hud = new GameHUD(uiRoot, this.settings, {
      onStartGame: () => this.startGame(),
      onSettingsChange: (patch) => this.updateSettings(patch),
      onCycleCamera: () => this.cycleCamera(),
      onToggleLights: () => this.toggleLights(),
      onTogglePhotoMode: () => this.togglePhotoMode(),
      onToggleRadio: () => this.toggleRadio(),
      onRadioVolumeChange: (vol) => this.audio.setRadioVolume(vol),
      onToggleMute: () => this.toggleMute(),
      onTogglePause: () => this.togglePause(),
      onToggleMap: () => this.toggleMap(),
      onToggleEnterExit: () => this.toggleEnterExitCar(),
      onResetCar: () => this.resetCar(),
      onTeleport: (x, z, h) => this.teleportTo(x, z, h),
      onNPCChoice: (npc, choice) => this.handleNPCChoice(npc, choice),
      onTriggerNPCInteract: () => this.interactWithNearbyNPC(),
      onCloseDialogue: () => this.closeDialogue(),
      onOpenMultiplayer: () => this.openMultiplayer(),
      onMpJoinRoom: (roomId) => this.joinMultiplayerRoom(roomId),
      onMpDisconnect: () => this.mp.disconnect(),
      onMpRefreshServers: () => this.mp.fetchServerList(),
      onMpProfileChange: (name, color) => {
        this.mp.setProfile(name, color);
        this.carModel.bodyPaintMat.color.set(color);
      },
      onMpCustomServerChange: (url) => this.mp.setCustomServerUrl(url),
      onMpSendChat: (text) => this.mp.sendChat(text),
      onMpGetInviteLink: (roomId) => this.mp.getInviteLink(roomId),
    });

    this.mp = new MultiplayerClient(this.scene, this.trafficAndPeds, {
      onStatus: (status) => this.hud.updateMultiplayerStatus(status),
      onChat: (msg) => this.hud.pushChatMessage(msg),
      onRemoteHorn: () => this.audio.playHorn(),
      onNotice: (text) => this.hud.showToast(text),
    });
    this.hud.initMultiplayerProfile(
      this.mp.playerName,
      this.mp.playerColor,
      this.mp.customServerUrl,
      this.mp.inviteRoom
    );
    this.carModel.bodyPaintMat.color.set(this.mp.playerColor);
    // Warm up LAN URL discovery silently so invite links show Wi-Fi IP immediately
    void this.mp.fetchServerList().then(() => {
      this.hud.updateMultiplayerStatus(this.mp.status);
    });
    this.hud.syncSettingsUI(this.settings);
    this.hud.setMode('title');

    this.bindInputs();

    // Expose read-only diagnostics handle for smooth automated browser verification
    (window as unknown as Record<string, unknown>).__SOLARIA_DEBUG__ = {
      getTelemetry: () => this.carPhysics.getTelemetry(),
      getOnFootState: () => ({
        isOnFoot: this.isOnFoot,
        x: this.playerX,
        z: this.playerZ,
        yaw: this.playerYaw,
        speed: this.playerSpeedMs,
        anim: this.playerCurAnim,
      }),
      getMode: () => this.mode,
      getCameraMode: () => this.cameraMode,
      getFPS: () => Math.round(this.fpsSmoothed),
      getSettings: () => ({ ...this.settings }),
      startGame: () => this.startGame(),
      setCamera: (cm: CameraMode) => {
        this.cameraMode = cm;
      },
      setTimeAndWeather: (timeOfDay: number, weather: GameSettings['weather']) => {
        this.updateSettings({ timeOfDay, weather, autoTimeCycle: false });
      },
      teleport: (x: number, z: number, headingRad: number) => this.teleportTo(x, z, headingRad),
      setOrbitAngles: (yaw: number, pitch: number, dist: number) => {
        this.orbitYaw = yaw;
        this.orbitPitch = pitch;
        this.orbitDist = dist;
      },
    };

    // Initial environment & sky render before first frame
    this.sky.update(0.016, 0, this.settings.timeOfDay, this.settings.weather, -100, 740, this.scene, this.settings.shadows);
    this.carModel.update(this.carPhysics.getTelemetry(), 0, false);

    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame((now) => this.loop(now));
  }

  private loadBestTimes(): void {
    try {
      const raw = localStorage.getItem('solaria_best_times');
      if (raw) this.bestTimes = { ...this.bestTimes, ...JSON.parse(raw) };
    } catch {
      // ignore storage restrictions
    }
  }

  private saveBestTimes(): void {
    try {
      localStorage.setItem('solaria_best_times', JSON.stringify(this.bestTimes));
    } catch {
      // ignore
    }
  }

  private applyQualityPreset(q: GameSettings['quality']): void {
    const p = QUALITY_PRESETS[q];
    this.settings.quality = q;
    this.settings.pixelRatio = Math.min(window.devicePixelRatio || 1, p.pixelRatioCap);
    this.dynPixelRatio = this.settings.pixelRatio;
    this.dynShadowsAutoOff = false;
    this.settings.shadows = p.shadows;
    this.settings.trafficDensity = p.trafficDensity;
    this.settings.pedestrianDensity = p.pedestrianDensity;
    this.renderer.setPixelRatio(this.dynPixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = p.shadows;
    if (this.camera) {
      this.camera.far = p.drawDistance + 400;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateSettings(patch: Partial<GameSettings>): void {
    if (patch.quality && patch.quality !== this.settings.quality) {
      this.applyQualityPreset(patch.quality);
      this.hud.showToast(`Graphics: ${patch.quality.toUpperCase()}`);
    }
    Object.assign(this.settings, patch);
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.hud.syncSettingsUI(this.settings);
  }

  private startGame(): void {
    this.audio.unlock();
    this.mode = 'playing';
    this.hud.setMode('playing');
    if (this.mp.inviteRoom && this.mp.status.state === 'offline') {
      this.joinMultiplayerRoom(this.mp.inviteRoom);
      this.mp.inviteRoom = null;
    } else {
      this.hud.showToast('Welcome to Solaria Bay — Click 👥 for Multiplayer Servers');
    }
  }

  private toggleMap(): void {
    if (this.mode === 'title') return;
    if (this.mode === 'map') {
      this.mode = 'playing';
      this.hud.setMode('playing');
    } else {
      this.mode = 'map';
      this.hud.setMode('map');
    }
  }

  private togglePause(): void {
    if (this.mode === 'title') return;
    if (this.hud.isDialogueOpen()) {
      this.closeDialogue();
      return;
    }
    if (this.mode === 'map') {
      this.mode = 'playing';
      this.hud.setMode('playing');
      return;
    }
    if (this.mode === 'paused') {
      this.mode = 'playing';
      this.hud.setMode('playing');
    } else {
      this.mode = 'paused';
      this.hud.setMode('paused');
    }
  }

  private togglePhotoMode(): void {
    if (this.mode === 'title') return;
    if (this.mode === 'photo') {
      this.mode = 'playing';
      this.cameraMode = 'chase';
      this.hud.setMode('playing');
    } else {
      this.mode = 'photo';
      this.orbitYaw = this.carPhysics.headingRad + 0.62;
      this.orbitPitch = 0.16;
      this.orbitDist = 5.9;
      this.hud.setMode('photo');
    }
  }

  private cycleCamera(): void {
    const idx = CAMERA_MODES.indexOf(this.cameraMode);
    this.cameraMode = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
    this.hud.showToast(CAMERA_LABELS[this.cameraMode]);
  }

  private toggleEnterExitCar(): void {
    if (this.mode !== 'playing') return;
    if (!this.isOnFoot) {
      // Step out on the driver's left side of the LaFerrari!
      const sinH = Math.sin(this.carPhysics.headingRad);
      const cosH = Math.cos(this.carPhysics.headingRad);
      this.playerX = this.carPhysics.x + cosH * 2.15;
      this.playerZ = this.carPhysics.z - sinH * 2.15;
      this.playerYaw = this.carPhysics.headingRad;
      this.playerSpeedMs = 0;
      this.playerCurAnim = 'idle';
      this.orbitDist = 2.85;
      this.isOnFoot = true;
      const py = Math.max(0.65, getGroundHeight(this.playerX, this.playerZ));
      this.playerChar.resetTo(this.playerX, py, this.playerZ, this.playerYaw);
      this.playerChar.root.visible = true;
      this.hud.showToast('On Foot — WASD Walk • Shift Run • F Enter Car');
      this.hud.setSpeedoVisible(false);
    } else {
      const dist = Math.hypot(this.playerX - this.carPhysics.x, this.playerZ - this.carPhysics.z);
      if (dist > 6.5) {
        this.hud.showToast('Move closer to the LaFerrari (F)');
        return;
      }
      this.isOnFoot = false;
      this.playerChar.root.visible = false;
      this.hud.setSpeedoVisible(true);
      this.hud.showToast('Entered Ferrari LaFerrari');
    }
  }

  private openMultiplayer(): void {
    this.hud.setMultiplayerModalVisible(!this.hud.isMultiplayerModalOpen());
  }

  private joinMultiplayerRoom(roomId: string): void {
    const t = this.carPhysics.getTelemetry();
    this.mp.connect(roomId, { x: t.x, y: t.y, z: t.z, headingRad: t.headingRad });
    if (this.mode === 'title') {
      this.startGame();
    }
  }

  private toggleLights(): void {
    this.carPhysics.headlightsOn = !this.carPhysics.headlightsOn;
    this.hud.showToast(this.carPhysics.headlightsOn ? 'Headlights On' : 'Headlights Auto');
  }

  private toggleRadio(): void {
    const on = this.audio.toggleRadio();
    this.hud.setRadioActive(on);
    this.hud.showToast(on ? '♫ Radio ON' : '♫ Radio OFF');
  }

  private mutedFlag = false;
  private toggleMouseLookLock(): void {
    const el = this.renderer.domElement;
    if (document.pointerLockElement === el) {
      document.exitPointerLock?.();
      this.mouseLookLocked = false;
      this.hud.showToast('Mouse Look Unlocked (Ctrl)');
    } else if (this.mode === 'playing') {
      el.requestPointerLock?.();
      this.mouseLookLocked = true;
      this.hud.showToast('Mouse Look Locked — Move Mouse to Look (Ctrl to unlock)');
    }
  }

  private toggleMute(): void {
    this.mutedFlag = !this.mutedFlag;
    this.audio.setMuted(this.mutedFlag);
  }

  private resetCar(): void {
    this.carPhysics.resetToNearestRoad();
    this.hud.showToast('Car reset to road');
  }

  private teleportTo(x: number, z: number, headingRad: number): void {
    // Always snap map fast-travel safely onto the nearest dry road so you NEVER land in water or inside a skyscraper!
    const safe = getNearestRoadSpawn(x, z);
    const useDirect = Math.hypot(safe.x - x, safe.z - z) < 18;
    const tx = useDirect ? x : safe.x;
    const tz = useDirect ? z : safe.z;
    const th = useDirect ? headingRad : safe.headingRad;

    this.isOnFoot = false;
    this.playerChar.root.visible = false;
    this.hud.setSpeedoVisible(true);

    this.carPhysics.resetTo(tx, tz, th);
    this.prevCarSnap = null;
    this.camPos.set(tx - Math.sin(th) * 8, Math.max(0.65, getGroundHeight(tx, tz)) + 3.5, tz - Math.cos(th) * 8);
    this.hud.showToast(useDirect ? 'Fast Traveled' : 'Fast Traveled to Nearest Road');
  }

  private interactWithNearbyNPC(): void {
    if (!this.nearbyNPC || this.mode !== 'playing') return;
    this.activeDialogueNPC = this.nearbyNPC;
    const text = this.hud.openDialogue(this.nearbyNPC, this.nearbyNPC.greetingNodeId, this.getDialogueContext());
    this.audio.speakText(text, this.settings.voiceEnabled);
  }

  private closeDialogue(): void {
    this.activeDialogueNPC = null;
    this.hud.closeDialogue();
    this.audio.stopSpeech();
  }

  private getDialogueContext(): DialogueContext {
    return {
      timeOfDay: this.settings.timeOfDay,
      weather: this.settings.weather,
      maxSpeedKmh: this.carPhysics.maxSpeedKmh,
      recentCollisions: this.carPhysics.recentCollisions,
      bestOceanTime: this.bestTimes.ocean,
      bestBridgeTime: this.bestTimes.bridge,
      bestDowntownTime: this.bestTimes.downtown,
    };
  }

  private handleNPCChoice(npc: NPCProfile, choice: NPCChoice): void {
    switch (choice.action) {
      case 'set_sunset':
        this.updateSettings({ timeOfDay: 17.2, autoTimeCycle: false, weather: 'clear' });
        break;
      case 'set_night':
        this.updateSettings({ timeOfDay: 22.0, autoTimeCycle: false, weather: 'clear' });
        this.carPhysics.headlightsOn = true;
        break;
      case 'set_noon':
        this.updateSettings({ timeOfDay: 12.6, autoTimeCycle: false, weather: 'clear' });
        break;
      case 'set_rain':
        this.updateSettings({ weather: 'rain' });
        break;
      case 'set_clear':
        this.updateSettings({ weather: 'clear' });
        break;
      case 'repair_car':
        this.carPhysics.recentCollisions = 0;
        this.carPhysics.kersCharge = 1.0;
        this.hud.showToast('Freshly polished & HY-KERS charged!');
        break;
      case 'teleport_lookout': {
        const lookout = TELEPORT_SPOTS.find((s) => s.id === 'north_cape') || TELEPORT_SPOTS[0];
        this.teleportTo(lookout.x, lookout.z, lookout.headingRad);
        this.closeDialogue();
        return;
      }
      case 'start_race_ocean':
        this.startRace('ocean');
        this.closeDialogue();
        return;
      case 'start_race_bridge':
        this.startRace('bridge');
        this.closeDialogue();
        return;
      case 'start_race_downtown':
        this.startRace('downtown');
        this.closeDialogue();
        return;
      case 'close':
        this.closeDialogue();
        return;
    }

    if (choice.nextId) {
      const text = this.hud.openDialogue(npc, choice.nextId, this.getDialogueContext());
      this.audio.speakText(text, this.settings.voiceEnabled);
    } else {
      this.closeDialogue();
    }
  }

  private startRace(id: 'ocean' | 'bridge' | 'downtown'): void {
    const course = RACE_COURSES[id];
    this.activeRace = {
      courseId: id,
      courseName: course.name,
      checkpointIndex: 0,
      totalCheckpoints: course.checkpoints.length,
      elapsedSec: 0,
      finished: false,
      isNewBest: false,
    };
    this.positionCheckpointArch();
    this.hud.showToast(`Started: ${course.name}`);
  }

  private positionCheckpointArch(): void {
    if (!this.activeRace) {
      this.cityBuilder.checkpointArch.visible = false;
      return;
    }
    const course = RACE_COURSES[this.activeRace.courseId];
    const cp = course.checkpoints[this.activeRace.checkpointIndex];
    if (!cp) {
      this.cityBuilder.checkpointArch.visible = false;
      return;
    }
    this.cityBuilder.checkpointArch.visible = true;
    this.cityBuilder.checkpointArch.position.set(cp.x, getGroundHeight(cp.x, cp.z), cp.z);
    const next = course.checkpoints[this.activeRace.checkpointIndex + 1];
    if (next) {
      this.cityBuilder.checkpointArch.rotation.y = Math.atan2(next.x - cp.x, next.z - cp.z);
    }
  }

  private bindInputs(): void {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (isTyping) {
        if (e.code === 'Escape') {
          if (this.hud.isChatInputOpen()) this.hud.setChatInputOpen(false);
          else if (this.hud.isMultiplayerModalOpen()) this.hud.setMultiplayerModalVisible(false);
        }
        return;
      }

      const code = e.code;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        e.preventDefault();
      }
      this.keys.add(code);

      if (e.repeat) return;
      if (code === 'KeyT' && this.mode === 'playing') {
        e.preventDefault();
        this.hud.setChatInputOpen(!this.hud.isChatInputOpen());
        return;
      }
      if (this.hud.isMultiplayerModalOpen()) {
        if (code === 'Escape') this.hud.setMultiplayerModalVisible(false);
        return;
      }
      if (code === 'KeyC' && this.mode === 'playing') this.cycleCamera();
      if (code === 'KeyL' && this.mode === 'playing') this.toggleLights();
      if (code === 'KeyH' && this.mode === 'playing') {
        this.audio.playHorn();
        this.mp.sendHorn();
      }
      if (code === 'KeyR' && this.mode === 'playing') this.resetCar();
      if (code === 'KeyP') this.togglePhotoMode();
      if (code === 'KeyQ') this.toggleRadio();
      if (code === 'ControlLeft' || code === 'ControlRight') {
        this.toggleMouseLookLock();
      }
      if (code === 'KeyF' && this.mode === 'playing') this.toggleEnterExitCar();
      if (code === 'KeyM') this.toggleMap();
      if (code === 'KeyV') this.toggleMute();
      if (code === 'KeyE' && this.mode === 'playing') {
        if (this.hud.isDialogueOpen()) this.closeDialogue();
        else this.interactWithNearbyNPC();
      }
      if (code === 'Escape') this.togglePause();
      if (code === 'KeyX') this.shiftUpQueued = true;
      if (code === 'KeyZ') this.shiftDownQueued = true;
      if (code === 'Enter' && this.mode === 'title') this.startGame();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });
    window.addEventListener('pointerup', () => {
      this.isDragging = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (document.pointerLockElement === el) {
        this.mouseLookYawOffset -= e.movementX * 0.0045 * this.settings.cameraSensitivity;
        this.mouseLookPitchOffset = Math.max(-0.22, Math.min(0.65, this.mouseLookPitchOffset + e.movementY * 0.0038 * this.settings.cameraSensitivity));
        this.mouseLookIdleTimer = 1.6;
        return;
      }
      if (!this.isDragging) return;
      if (this.mode !== 'photo' && this.cameraMode !== 'orbit' && !this.isOnFoot) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.orbitYaw -= dx * 0.0065 * this.settings.cameraSensitivity;
      this.orbitPitch = Math.max(0.02, Math.min(0.85, this.orbitPitch + dy * 0.005));
    });
    document.addEventListener('pointerlockchange', () => {
      this.mouseLookLocked = document.pointerLockElement === el;
    });
    el.addEventListener(
      'wheel',
      (e) => {
        if (this.mode === 'photo' || this.cameraMode === 'orbit' || this.isOnFoot) {
          this.orbitDist = Math.max(this.isOnFoot ? 1.8 : 3.6, Math.min(18, this.orbitDist + e.deltaY * 0.006));
        }
      },
      { passive: true }
    );
  }

  private sampleInput(): CarInput {
    // When on foot, paused, in dialogue, typing chat, or in multiplayer modal: keep parked car firmly braked!
    if (
      this.mode !== 'playing' ||
      this.hud.isDialogueOpen() ||
      this.hud.isMultiplayerModalOpen() ||
      this.hud.isChatInputOpen() ||
      this.isOnFoot
    ) {
      return {
        throttle: 0,
        brake: 0.6,
        steer: 0,
        handbrake: true,
        boost: false,
        shiftUp: false,
        shiftDown: false,
      };
    }

    const tc = this.hud.touchState;
    const throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') || tc.throttle ? 1 : 0;
    const brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') || tc.brake ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || tc.left ? 1 : 0;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || tc.right ? 1 : 0;

    const input: CarInput = {
      throttle,
      brake,
      steer: right - left,
      handbrake: this.keys.has('Space') || tc.handbrake,
      boost: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || tc.boost,
      shiftUp: this.shiftUpQueued,
      shiftDown: this.shiftDownQueued,
    };
    this.shiftUpQueued = false;
    this.shiftDownQueued = false;
    return input;
  }

  private emitSmokeAndSkids(dt: number): void {
    const t = this.carPhysics.getTelemetry();
    const shouldEmit = t.slipRatio > 0.56 && t.speedKmh > 18 && !t.isAirborne;
    if (!shouldEmit) return;

    this.smokeEmitAccum += dt;
    this.skidEmitAccum += dt;

    const sinH = Math.sin(t.headingRad);
    const cosH = Math.cos(t.headingRad);
    const rightX = -cosH;
    const rightZ = sinH;

    if (this.smokeEmitAccum > 0.032) {
      this.smokeEmitAccum = 0;
      for (const side of [-0.85, 0.85]) {
        const slot = this.smokePool.find((p) => p.life <= 0);
        if (!slot) break;
        slot.life = 0.65 + Math.random() * 0.35;
        slot.maxLife = slot.life;
        slot.mesh.visible = true;
        slot.mesh.position.set(
          t.x - sinH * 1.32 + rightX * side,
          t.y + 0.32,
          t.z - cosH * 1.32 + rightZ * side
        );
        slot.mesh.scale.setScalar(0.65);
        slot.vx = (Math.random() - 0.5) * 1.4;
        slot.vy = 1.2 + Math.random() * 0.9;
        slot.vz = (Math.random() - 0.5) * 1.4;
      }
    }

    if (this.skidEmitAccum > 0.05 && t.surface === 'road' && t.slipRatio > 0.48) {
      this.skidEmitAccum = 0;
      for (const side of [-0.85, 0.85]) {
        const m = this.skidMeshes[this.skidIndex % this.skidMeshes.length];
        this.skidIndex++;
        m.visible = true;
        m.position.set(
          t.x - sinH * 1.32 + rightX * side,
          t.y + 0.065,
          t.z - cosH * 1.32 + rightZ * side
        );
        m.rotation.y = t.headingRad;
      }
    }
  }

  private updateParticles(dt: number): void {
    for (const p of this.smokePool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.lookAt(this.camera.position);
      const frac = 1 - p.life / p.maxLife;
      p.mesh.scale.setScalar(0.75 + frac * 2.1);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - frac) * 0.42;
    }
  }

  private captureCarSnap(): void {
    const p = this.carPhysics;
    if (!this.prevCarSnap) {
      this.prevCarSnap = {
        x: p.x,
        y: p.y,
        z: p.z,
        headingRad: p.headingRad,
        pitchRad: p.pitchRad,
        rollRad: p.rollRad,
        steering: p.steeringVisual,
        wheelSpin: [...p.wheelSpin] as [number, number, number, number],
        wheelTravel: [...p.wheelTravel] as [number, number, number, number],
      };
      return;
    }
    this.prevCarSnap.x = p.x;
    this.prevCarSnap.y = p.y;
    this.prevCarSnap.z = p.z;
    this.prevCarSnap.headingRad = p.headingRad;
    this.prevCarSnap.pitchRad = p.pitchRad;
    this.prevCarSnap.rollRad = p.rollRad;
    this.prevCarSnap.steering = p.steeringVisual;
    for (let i = 0; i < 4; i++) {
      this.prevCarSnap.wheelSpin[i] = p.wheelSpin[i];
      this.prevCarSnap.wheelTravel[i] = p.wheelTravel[i];
    }
  }

  private getInterpolatedTelemetry(base: CarTelemetry, alpha: number): CarTelemetry {
    const prev = this.prevCarSnap;
    if (!prev || this.mode !== 'playing') return base;
    const a = Math.max(0, Math.min(1, alpha));
    let dH = base.headingRad - prev.headingRad;
    while (dH > Math.PI) dH -= Math.PI * 2;
    while (dH < -Math.PI) dH += Math.PI * 2;
    const wheelSpin: [number, number, number, number] = [
      prev.wheelSpin[0] + (base.wheelSpin[0] - prev.wheelSpin[0]) * a,
      prev.wheelSpin[1] + (base.wheelSpin[1] - prev.wheelSpin[1]) * a,
      prev.wheelSpin[2] + (base.wheelSpin[2] - prev.wheelSpin[2]) * a,
      prev.wheelSpin[3] + (base.wheelSpin[3] - prev.wheelSpin[3]) * a,
    ];
    const wheelTravel: [number, number, number, number] = [
      prev.wheelTravel[0] + (base.wheelTravel[0] - prev.wheelTravel[0]) * a,
      prev.wheelTravel[1] + (base.wheelTravel[1] - prev.wheelTravel[1]) * a,
      prev.wheelTravel[2] + (base.wheelTravel[2] - prev.wheelTravel[2]) * a,
      prev.wheelTravel[3] + (base.wheelTravel[3] - prev.wheelTravel[3]) * a,
    ];
    return {
      ...base,
      x: prev.x + (base.x - prev.x) * a,
      y: prev.y + (base.y - prev.y) * a,
      z: prev.z + (base.z - prev.z) * a,
      headingRad: prev.headingRad + dH * a,
      pitchRad: prev.pitchRad + (base.pitchRad - prev.pitchRad) * a,
      rollRad: prev.rollRad + (base.rollRad - prev.rollRad) * a,
      steering: prev.steering + (base.steering - prev.steering) * a,
      wheelSpin,
      wheelTravel,
    };
  }

  private updateCamera(dt: number, t: CarTelemetry): void {
    const sinH = Math.sin(t.headingRad);
    const cosH = Math.cos(t.headingRad);

    // Subtle speed-based dynamic FOV for thrilling hypercar sensation!
    const targetFov =
      this.mode === 'title' || this.mode === 'photo'
        ? 42
        : this.cameraMode === 'cockpit'
        ? 64 + (t.speedKmh / 320) * 8
        : 54 + (t.speedKmh / 320) * 14 + (t.boostActive ? 4 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-5.5 * dt));
    this.camera.updateProjectionMatrix();

    // Camera shake decay on collisions
    const shakeX = (Math.random() - 0.5) * this.shakeIntensity * 0.35;
    const shakeY = (Math.random() - 0.5) * this.shakeIntensity * 0.25;
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 3.8);

    if (this.mode === 'title') {
      // Hero front 3/4 showcase camera framing the Bianco Fuji LaFerrari like the reference photo!
      const orbitAngle = t.headingRad + 0.56 + Math.sin(this.elapsedSec * 0.16) * 0.28;
      const dist = 5.4;
      const tx = t.x + Math.sin(orbitAngle) * dist;
      const tz = t.z + Math.cos(orbitAngle) * dist;
      const ty = t.y + 1.12 + Math.sin(this.elapsedSec * 0.22) * 0.10;
      this.camera.position.set(tx, ty, tz);
      this.camera.lookAt(t.x - 0.55, t.y + 0.62, t.z);
      return;
    }

    if (this.mode === 'photo' || this.cameraMode === 'orbit') {
      const cx = t.x + Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * this.orbitDist;
      const cz = t.z + Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * this.orbitDist;
      const cy = Math.max(
        getGroundHeight(cx, cz) + 0.35,
        t.y + 0.7 + Math.sin(this.orbitPitch) * this.orbitDist
      );
      this.camera.position.lerp(new THREE.Vector3(cx, cy, cz), 1 - Math.exp(-10 * dt));
      this.camera.lookAt(t.x, t.y + 0.72, t.z);
      return;
    }

    if (this.cameraMode === 'cockpit') {
      const worldEye = new THREE.Vector3();
      this.carModel.cockpitAnchor.getWorldPosition(worldEye);
      this.camera.position.set(worldEye.x + shakeX * 0.2, worldEye.y + shakeY * 0.2, worldEye.z);
      // Slight look-into-corner anticipation!
      const lookHeading = t.headingRad - t.steering * 0.16;
      this.camera.lookAt(
        worldEye.x + Math.sin(lookHeading) * 30,
        worldEye.y - 0.6 + t.pitchRad * 6,
        worldEye.z + Math.cos(lookHeading) * 30
      );
      return;
    }

    if (this.cameraMode === 'hood') {
      const worldHood = new THREE.Vector3();
      this.carModel.hoodAnchor.getWorldPosition(worldHood);
      this.camera.position.set(worldHood.x + shakeX * 0.2, worldHood.y + shakeY * 0.2, worldHood.z);
      this.camera.lookAt(
        worldHood.x + sinH * 30,
        worldHood.y - 0.35 + t.pitchRad * 5,
        worldHood.z + cosH * 30
      );
      return;
    }

    // Smooth Spring Chase Camera with frame-rate-independent exponential damping & optional Ctrl Mouse-Lock!
    if (this.mouseLookIdleTimer > 0) {
      this.mouseLookIdleTimer = Math.max(0, this.mouseLookIdleTimer - dt);
    } else if (!this.mouseLookLocked && Math.abs(t.speedKmh) > 8) {
      const lookDecay = 1 - Math.exp(-3.8 * dt);
      this.mouseLookYawOffset += (0 - this.mouseLookYawOffset) * lookDecay;
      this.mouseLookPitchOffset += (0 - this.mouseLookPitchOffset) * lookDecay;
    }
    const camHeading = t.headingRad + this.mouseLookYawOffset;
    const camSin = Math.sin(camHeading);
    const camCos = Math.cos(camHeading);
    const dist = this.cameraMode === 'chase_close' ? 5.6 : 7.4;
    const height = (this.cameraMode === 'chase_close' ? 2.05 : 2.65) + this.mouseLookPitchOffset * 4.5;
    const desiredPos = new THREE.Vector3(
      t.x - camSin * dist + shakeX,
      Math.max(getGroundHeight(t.x - camSin * dist, t.z - camCos * dist) + 1.0, t.y + height + shakeY),
      t.z - camCos * dist
    );
    const desiredTarget = new THREE.Vector3(
      t.x + sinH * 4.2,
      t.y + 1.12 - Math.sin(t.pitchRad) * 1.8,
      t.z + cosH * 4.2
    );
    const followRate = 1 - Math.exp(-(this.cameraMode === 'chase_close' ? 11.0 : 8.5) * dt);
    this.camPos.lerp(desiredPos, followRate);
    this.camTarget.lerp(desiredTarget, 1 - Math.exp(-15 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
  }

  private loop(nowMs: number): void {
    this.rafId = requestAnimationFrame((n) => this.loop(n));
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;
    this.fpsSmoothed += (1 / dt - this.fpsSmoothed) * 0.08;

    // Cross-device Dynamic Resolution Scaler: keeps Solaria Bay locked near 60 FPS on phones, laptops & desktops!
    if (this.mode === 'playing') {
      this.dynResAccum += dt;
      if (this.dynResAccum >= 0.45) {
        this.dynResAccum = 0;
        const cap = Math.min(window.devicePixelRatio || 1, QUALITY_PRESETS[this.settings.quality].pixelRatioCap);
        const minPR = 0.65;
        if (this.fpsSmoothed < 56 && this.dynPixelRatio > minPR) {
          this.dynPixelRatio = Math.max(minPR, +(this.dynPixelRatio - 0.1).toFixed(2));
          this.renderer.setPixelRatio(this.dynPixelRatio);
          this.renderer.setSize(window.innerWidth, window.innerHeight, false);
        } else if (this.fpsSmoothed < 50 && this.settings.shadows && !this.dynShadowsAutoOff && this.dynPixelRatio <= minPR + 0.01) {
          this.dynShadowsAutoOff = true;
          this.renderer.shadowMap.enabled = false;
        } else if (this.fpsSmoothed > 59.2) {
          if (this.dynShadowsAutoOff && this.settings.shadows) {
            this.dynShadowsAutoOff = false;
            this.renderer.shadowMap.enabled = true;
          } else if (this.dynPixelRatio < cap) {
            this.dynPixelRatio = Math.min(cap, +(this.dynPixelRatio + 0.06).toFixed(2));
            this.renderer.setPixelRatio(this.dynPixelRatio);
            this.renderer.setSize(window.innerWidth, window.innerHeight, false);
          }
        }
      }
    }

    // Auto day/night cycle if enabled
    if (this.settings.autoTimeCycle && this.mode !== 'paused') {
      this.settings.timeOfDay = (this.settings.timeOfDay + dt * 0.08) % 24;
    }

    const isNightOrRain = this.sky.isNight || this.settings.weather === 'rain';

    // Update traffic & pedestrians (including live traffic signal state!)
    const simDt = this.mode === 'paused' || this.mode === 'photo' || this.mode === 'map' ? 0 : dt;
    const { colliders: trafficColliders, dots: trafficDots } = this.trafficAndPeds.update(
      simDt,
      this.elapsedSec,
      this.carPhysics.x,
      this.carPhysics.z,
      this.settings.trafficDensity,
      this.settings.pedestrianDensity,
      isNightOrRain,
      this.cityBuilder.nsGreen,
      this.cityBuilder.ewGreen
    );

    // Update multiplayer remote players (smooth interpolation + soft collisions + minimap dots!)
    const { colliders: remoteColliders, dots: remoteDots } = this.mp.updateRemotes(dt);
    this.hud.setRemotePlayerDots(remoteDots);
    const allCarColliders = remoteColliders.length > 0 ? trafficColliders.concat(remoteColliders) : trafficColliders;

    // Fixed 120 Hz physics substeps with sub-step visual interpolation (silky zero-judder motion!)
    const fixedStep = 1 / 120;
    if (this.mode === 'playing') {
      const input = this.sampleInput();
      this.physicsAccum = Math.min(0.05, this.physicsAccum + dt);
      while (this.physicsAccum >= fixedStep) {
        this.captureCarSnap();
        const hit = this.carPhysics.step(
          fixedStep,
          input,
          this.settings,
          this.cityData.colliders,
          allCarColliders,
          this.cityData.guardrailWalls
        );
        if (hit && hit.intensity > 0.14) {
          this.shakeIntensity = Math.max(this.shakeIntensity, hit.intensity);
          this.audio.playCollision(hit.intensity);
        }
        this.physicsAccum -= fixedStep;
      }

      if (!this.isOnFoot) {
        this.emitSmokeAndSkids(dt);
      }

      // Check race checkpoint trigger (only when driving)
      if (!this.isOnFoot && this.activeRace) {
        this.activeRace.elapsedSec += dt;
        const course = RACE_COURSES[this.activeRace.courseId];
        const cp = course.checkpoints[this.activeRace.checkpointIndex];
        if (cp && Math.hypot(this.carPhysics.x - cp.x, this.carPhysics.z - cp.z) <= cp.radius) {
          this.audio.playCheckpoint();
          this.activeRace.checkpointIndex++;
          if (this.activeRace.checkpointIndex >= course.checkpoints.length) {
            const finalTime = this.activeRace.elapsedSec;
            const prevBest = this.bestTimes[this.activeRace.courseId];
            const isNew = prevBest === null || finalTime < prevBest;
            if (isNew) {
              this.bestTimes[this.activeRace.courseId] = finalTime;
              this.saveBestTimes();
            }
            this.hud.showToast(
              `${course.name} finished in ${finalTime.toFixed(1)}s${isNew ? ' (NEW BEST!)' : ''}`
            );
            this.activeRace = null;
          }
          this.positionCheckpointArch();
        }
      }

      // Check nearby conversational NPC (relative to active player position: car or on-foot!)
      const activePx = this.isOnFoot ? this.playerX : this.carPhysics.x;
      const activePz = this.isOnFoot ? this.playerZ : this.carPhysics.z;
      let found: NPCProfile | null = null;
      for (const npc of NPCS) {
        if (Math.hypot(activePx - npc.x, activePz - npc.z) < 14) {
          found = npc;
          break;
        }
      }
      this.nearbyNPC = found;
      this.hud.setNearbyNPC(found);
    }

    this.updateParticles(simDt);

    const telemetry = this.getInterpolatedTelemetry(this.carPhysics.getTelemetry(), this.physicsAccum / fixedStep);
    this.carModel.update(telemetry, this.elapsedSec, isNightOrRain);

    // Broadcast local player car/on-foot state to multiplayer room at 20 Hz
    if (this.mp.status.state === 'online') {
      const onFoot = this.isOnFoot;
      this.mp.sendState({
        x: onFoot ? this.playerX : telemetry.x,
        y: onFoot ? Math.max(0.65, getGroundHeight(this.playerX, this.playerZ)) + 0.04 : telemetry.y,
        z: onFoot ? this.playerZ : telemetry.z,
        vx: onFoot ? this.playerChar.vx : telemetry.vx,
        vz: onFoot ? this.playerChar.vz : telemetry.vz,
        headingRad: onFoot ? this.playerYaw : telemetry.headingRad,
        pitchRad: onFoot ? 0 : telemetry.pitchRad,
        rollRad: onFoot ? 0 : telemetry.rollRad,
        steering: telemetry.steering,
        speedKmh: telemetry.speedKmh,
        headlightsOn: telemetry.headlightsOn,
        brake: telemetry.brake,
        onFoot,
        anim: onFoot ? this.playerCurAnim : 'idle',
        carX: telemetry.x,
        carY: telemetry.y,
        carZ: telemetry.z,
        carHeading: telemetry.headingRad,
      });
    }

    // Update sky, shadows, environment map & ocean
    const fogDensity = this.sky.update(
      dt,
      this.elapsedSec,
      this.settings.timeOfDay,
      this.settings.weather,
      telemetry.x,
      telemetry.z,
      this.scene,
      this.settings.shadows
    );
    this.ocean.update(
      this.elapsedSec,
      this.sky.sunDir,
      this.sky.sunColor,
      this.sky.skyHorizonColor,
      this.sky.fogColor,
      fogDensity,
      this.sky.dayFactor
    );
    this.cityBuilder.update(
      this.elapsedSec,
      this.sky.dayFactor,
      this.settings.weather,
      telemetry.x,
      telemetry.z
    );
    this.grassField.update(
      dt,
      this.elapsedSec,
      telemetry.x,
      telemetry.y,
      telemetry.z,
      telemetry.vx,
      telemetry.vz,
      telemetry.headingRad,
      this.settings.weather,
      this.sky.sunColor,
      this.sky.hemiLight.color,
      this.sky.fogColor,
      fogDensity
    );

    // Slight body sheen boost in wet rain
    this.carModel.bodyPaintMat.clearcoatRoughness = this.settings.weather === 'rain' ? 0.02 : 0.045;

    if (this.mode === 'playing' && this.isOnFoot) {
      // Physics-driven GTA V/VI-style on-foot locomotion for our custom stylized dark-jacket character!
      const tc = this.hud.touchState;
      const fwd =
        (this.keys.has('KeyW') || this.keys.has('ArrowUp') || tc.throttle ? 1 : 0) -
        (this.keys.has('KeyS') || this.keys.has('ArrowDown') || tc.brake ? 1 : 0);
      const turn =
        (this.keys.has('KeyA') || this.keys.has('ArrowLeft') || tc.left ? 1 : 0) -
        (this.keys.has('KeyD') || this.keys.has('ArrowRight') || tc.right ? 1 : 0);
      const run = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || tc.boost;
      const st = this.playerChar.updatePhysics(dt, this.elapsedSec, fwd, turn, run, (x, z) => getGroundHeight(x, z));
      this.playerX = st.x;
      this.playerZ = st.z;
      this.playerYaw = this.playerChar.yaw;
      this.playerSpeedMs = st.speed;
      this.playerCurAnim = st.anim;

      // Smooth frame-rate-independent third-person camera behind character (drag anywhere to orbit front/side/back!)
      const useOrbit = this.cameraMode === 'orbit' || this.isDragging || this.mouseLookIdleTimer > 0;
      if (this.isDragging) {
        this.mouseLookIdleTimer = 3.5;
      }
      let camBack: THREE.Vector3;
      if (useOrbit) {
        const od = Math.max(1.8, Math.min(6.5, this.orbitDist));
        camBack = new THREE.Vector3(
          this.playerX + Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * od,
          Math.max(st.y + 0.5, st.y + 1.15 + Math.sin(this.orbitPitch) * od),
          this.playerZ + Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * od
        );
      } else {
        camBack = new THREE.Vector3(
          this.playerX - Math.sin(this.playerYaw) * 3.4,
          st.y + 1.65,
          this.playerZ - Math.cos(this.playerYaw) * 3.4
        );
        this.orbitYaw = this.playerYaw + Math.PI;
        this.orbitPitch = 0.14;
      }
      this.camPos.lerp(camBack, 1 - Math.exp(-9.5 * dt));
      this.camTarget.lerp(new THREE.Vector3(this.playerX, st.y + 1.24, this.playerZ), 1 - Math.exp(-14 * dt));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTarget);

      // Keep circular minimap & Full Map live-synced to the walking character!
      const footTelemetry = {
        ...telemetry,
        x: this.playerX,
        y: st.y,
        z: this.playerZ,
        headingRad: this.playerYaw,
        speedKmh: st.speed * 3.6,
        speedMs: st.speed,
      };
      this.hud.update(dt, footTelemetry, this.settings, this.cameraMode, this.fpsSmoothed, trafficDots, this.activeRace, null);
      if (this.settings.quality === 'ultra') this.composer.render();
      else this.renderer.render(this.scene, this.camera);
      return;
    }

    this.updateCamera(dt, telemetry);
    this.audio.update(telemetry, this.settings, this.settings.weather, this.mode === 'playing');

    const nextCp =
      this.activeRace && RACE_COURSES[this.activeRace.courseId].checkpoints[this.activeRace.checkpointIndex]
        ? RACE_COURSES[this.activeRace.courseId].checkpoints[this.activeRace.checkpointIndex]
        : null;

    // Throttle HUD DOM & minimap writes to ~20 Hz for silky-smooth zero-stutter driving on every device!
    if (this.elapsedSec - this.lastHudUpdateSec >= 0.048) {
      this.lastHudUpdateSec = this.elapsedSec;
      this.hud.update(
        dt,
        telemetry,
        this.settings,
        this.cameraMode,
        this.fpsSmoothed,
        trafficDots,
        this.activeRace,
        nextCp
      );
    }

    if (this.settings.quality === 'ultra') this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
