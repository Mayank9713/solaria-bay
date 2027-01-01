import { GameSettings, QualityPreset, TeleportSpot } from './types';

export const CAR_SPECS = {
  mass: 1585,
  wheelbase: 2.65,
  trackFront: 1.72,
  trackRear: 1.71,
  wheelRadiusFront: 0.345,
  wheelRadiusRear: 0.365,
  cgHeight: 0.42,
  dragCoeff: 0.33,
  frontalArea: 1.98,
  airDensity: 1.225,
  downforceFactor: 0.85,

  engineMaxTorqueNm: 700,
  kersMaxTorqueNm: 260,
  redlineRpm: 9250,
  idleRpm: 1150,
  shiftUpRpm: 8850,
  shiftDownRpm: 4200,
  finalDrive: 3.72,
  gearRatios: [3.18, 2.25, 1.72, 1.38, 1.15, 0.96, 0.81],
  reverseRatio: -3.15,
  drivetrainEfficiency: 0.89,
  maxSpeedMs: 102.5,

  maxBrakeForceN: 24500,
  handbrakeForceN: 16000,
  maxSteerAngleRad: 0.52,
  highSpeedSteerRad: 0.17,

  springStiffness: 62000,
  springDamping: 7800,
  restLength: 0.34,
  maxTravel: 0.18,
};

export const QUALITY_PRESETS: Record<
  QualityPreset,
  {
    pixelRatioCap: number;
    shadowMapSize: number;
    shadows: boolean;
    trafficDensity: number;
    pedestrianDensity: number;
    drawDistance: number;
    rainCount: number;
    envMapSize: number;
  }
> = {
  performance: {
    pixelRatioCap: 1.0,
    shadowMapSize: 512,
    shadows: false,
    trafficDensity: 0.55,
    pedestrianDensity: 0.5,
    drawDistance: 1500,
    rainCount: 500,
    envMapSize: 128,
  },
  balanced: {
    pixelRatioCap: 1.25,
    shadowMapSize: 1024,
    shadows: true,
    trafficDensity: 0.8,
    pedestrianDensity: 0.75,
    drawDistance: 2200,
    rainCount: 1000,
    envMapSize: 128,
  },
  ultra: {
    pixelRatioCap: 1.75,
    shadowMapSize: 2048,
    shadows: true,
    trafficDensity: 1.0,
    pedestrianDensity: 1.0,
    drawDistance: 2800,
    rainCount: 1800,
    envMapSize: 256,
  },
};

export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'balanced',
  pixelRatio: 1.5,
  shadows: true,
  trafficDensity: 0.85,
  pedestrianDensity: 0.8,
  autoTimeCycle: false,
  timeOfDay: 14.8,
  weather: 'clear',
  transmission: 'auto',
  tcs: true,
  abs: true,
  driftAssist: true,
  masterVolume: 0.72,
  engineVolume: 0.8,
  ambientVolume: 0.45,
  voiceEnabled: false,
  cameraSensitivity: 1.0,
  units: 'kmh',
};

export const TELEPORT_SPOTS: TeleportSpot[] = [
  { id: 'downtown', label: 'Downtown Basin', x: -100, z: 740, headingRad: Math.PI },
  { id: 'west_pier', label: 'West Beach Pier', x: -690, z: 680, headingRad: -Math.PI * 0.5 },
  { id: 'airport', label: 'Airport Runway', x: -630, z: 1098, headingRad: Math.PI * 0.42 },
  { id: 'harbor', label: 'South Harbor', x: 80, z: 1020, headingRad: Math.PI * 0.5 },
  { id: 'desert_lake', label: 'Salt Lake & Airfield', x: 320, z: -170, headingRad: Math.PI * 0.5 },
  { id: 'north_cape', label: 'Mt. Solaria & Cape', x: -120, z: -1240, headingRad: Math.PI * 0.45 },
  { id: 'east_hwy', label: 'East Coast Highway', x: 680, z: 140, headingRad: Math.PI },
];
