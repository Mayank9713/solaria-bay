export type WeatherType = 'clear' | 'extrasunny' | 'haze' | 'foggy' | 'overcast' | 'rain';

export type CameraMode = 'chase' | 'chase_close' | 'cockpit' | 'hood' | 'orbit';

export type QualityPreset = 'performance' | 'balanced' | 'ultra';

export type DistrictId =
  | 'ocean_drive'
  | 'downtown'
  | 'marina'
  | 'hillside'
  | 'coastal_bridge'
  | 'beach';

export interface GameSettings {
  quality: QualityPreset;
  pixelRatio: number; // 1.0 - 2.0
  shadows: boolean;
  trafficDensity: number; // 0.0 - 1.0
  pedestrianDensity: number; // 0.0 - 1.0
  autoTimeCycle: boolean;
  timeOfDay: number; // 0 - 24 hours
  weather: WeatherType;
  transmission: 'auto' | 'manual';
  tcs: boolean;
  abs: boolean;
  driftAssist: boolean;
  masterVolume: number; // 0 - 1
  engineVolume: number; // 0 - 1
  ambientVolume: number; // 0 - 1
  voiceEnabled: boolean;
  cameraSensitivity: number; // 0.4 - 2.0
  units: 'kmh' | 'mph';
}

export interface CarTelemetry {
  speedMs: number;
  speedKmh: number;
  rpm: number;
  redline: number;
  gear: number; // -1 = R, 0 = N, 1..7
  throttle: number;
  brake: number;
  steering: number; // -1..1
  handbrake: boolean;
  boostActive: boolean;
  kersCharge: number; // 0..1
  slipRatio: number; // 0..1 max tire slip for smoke/screech
  isAirborne: boolean;
  isDrifting: boolean;
  headingRad: number;
  pitchRad: number;
  rollRad: number;
  aeroWingDeploy: number; // 0..1
  airbrake: boolean;
  headlightsOn: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  wheelSpin: [number, number, number, number];
  wheelTravel: [number, number, number, number]; // FL, FR, RL, RR
  surface: 'road' | 'sand' | 'grass' | 'sidewalk' | 'water' | 'wood';
}

export interface RoadSegment {
  id: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  width: number;
  lanes: number;
  isBridge?: boolean;
  isHighway?: boolean;
  hasMedian?: boolean;
  twoWay?: boolean;
}

export interface BuildingFootprint {
  id: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotY: number;
  style: 'art_deco' | 'skyscraper' | 'hotel' | 'villa' | 'cafe' | 'garage' | 'tower';
  colorHex: number;
  accentHex: number;
}

export interface ColliderBox {
  x: number;
  z: number;
  hw: number; // half width (X)
  hd: number; // half depth (Z)
  h: number;
  yBase?: number;
  rotY?: number;
  kind: 'building' | 'wall' | 'pole' | 'prop' | 'pier';
}

export interface GuardrailWall {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface GuardrailRunVertex {
  x: number;
  z: number;
  y: number;
  nx: number;
  nz: number;
  side: -1 | 1;
}

export interface NPCChoice {
  label: string;
  nextId?: string;
  action?:
    | 'close'
    | 'start_race_ocean'
    | 'start_race_bridge'
    | 'start_race_downtown'
    | 'set_sunset'
    | 'set_night'
    | 'set_noon'
    | 'set_rain'
    | 'set_clear'
    | 'teleport_lookout'
    | 'repair_car';
}

export interface NPCDialogueNode {
  id: string;
  speaker: string;
  text: string | ((ctx: DialogueContext) => string);
  choices: NPCChoice[];
}

export interface DialogueContext {
  timeOfDay: number;
  weather: WeatherType;
  maxSpeedKmh: number;
  recentCollisions: number;
  bestOceanTime: number | null;
  bestBridgeTime: number | null;
  bestDowntownTime: number | null;
}

export interface NPCProfile {
  id: string;
  name: string;
  role: string;
  accentColor: string;
  shirtColor: number;
  x: number;
  z: number;
  rotY: number;
  greetingNodeId: string;
  nodes: Record<string, NPCDialogueNode>;
}

export interface RaceCheckpoint {
  x: number;
  z: number;
  radius: number;
}

export interface RaceCourse {
  id: 'ocean' | 'bridge' | 'downtown';
  name: string;
  subtitle: string;
  checkpoints: RaceCheckpoint[];
  startHeadingRad: number;
}

export interface ActiveRaceState {
  courseId: 'ocean' | 'bridge' | 'downtown';
  courseName: string;
  checkpointIndex: number;
  totalCheckpoints: number;
  elapsedSec: number;
  finished: boolean;
  isNewBest: boolean;
}

export interface TeleportSpot {
  id: string;
  label: string;
  x: number;
  z: number;
  headingRad: number;
}

export interface TrafficDot {
  x: number;
  z: number;
  headingRad: number;
}

export interface RemotePlayerDot {
  id: string;
  name: string;
  color: string;
  x: number;
  z: number;
  headingRad: number;
  onFoot: boolean;
}

export interface MultiplayerServerInfo {
  id: string;
  label: string;
  description: string;
  players: number;
  isCustom?: boolean;
}

export interface MultiplayerStatus {
  state: 'offline' | 'connecting' | 'online' | 'error';
  room: string;
  serverLabel: string;
  serverUrl: string;
  playerId: string | null;
  playerCount: number;
  pingMs: number | null;
  error?: string;
  lanUrls: string[];
}
