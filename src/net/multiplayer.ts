import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { TrafficCollider } from '../vehicle/physics';
import { MultiplayerServerInfo, MultiplayerStatus, RemotePlayerDot } from '../types';
import { getGroundHeight } from '../world/cityLayout';
import { TrafficAndPedestrians } from '../world/trafficAndPedestrians';

export const PAINT_COLORS: Array<{ name: string; hex: string }> = [
  { name: 'Bianco Fuji', hex: '#f7f4ed' },
  { name: 'Rosso Corsa', hex: '#d91e2a' },
  { name: 'Giallo Modena', hex: '#f4c400' },
  { name: 'Blu Corsa', hex: '#1c5ed6' },
  { name: 'Verde Mantis', hex: '#28c45e' },
  { name: 'Viola SE30', hex: '#9b4dff' },
  { name: 'Miami Cyan', hex: '#2de2e6' },
  { name: 'Nero Daytona', hex: '#1a1d24' },
];

export interface RemoteStatePayload {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  headingRad: number;
  pitchRad: number;
  rollRad: number;
  steering: number;
  speedKmh: number;
  headlightsOn: boolean;
  brake: number;
  onFoot: boolean;
  anim: 'idle' | 'walk' | 'run';
  carX: number;
  carY: number;
  carZ: number;
  carHeading: number;
}

export interface ChatMessage {
  id: string;
  name: string;
  color: string;
  text: string;
  ts: number;
  system?: boolean;
}

export interface MultiplayerCallbacks {
  onStatus: (status: MultiplayerStatus) => void;
  onChat: (msg: ChatMessage) => void;
  onRemoteHorn: (playerId: string, distance: number) => void;
  onNotice: (text: string) => void;
}

interface RemoteVisual {
  id: string;
  name: string;
  color: string;
  root: THREE.Group;
  carGroup: THREE.Group;
  paintMat: THREE.MeshPhysicalMaterial;
  brakeMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  placeholder: THREE.Group;
  glbRoot: THREE.Group | null;
  labelSprite: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelCtx: CanvasRenderingContext2D;
  labelTex: THREE.CanvasTexture;
  footRoot: THREE.Group | null;
  footMixer: THREE.AnimationMixer | null;
  footActions: { idle?: THREE.AnimationAction; walk?: THREE.AnimationAction; run?: THREE.AnimationAction };
  footAnim: 'idle' | 'walk' | 'run';
  // Interpolation state
  target: RemoteStatePayload;
  curX: number;
  curY: number;
  curZ: number;
  curHeading: number;
  curCarX: number;
  curCarY: number;
  curCarZ: number;
  curCarHeading: number;
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function getDefaultWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:4173/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function normalizeWsUrl(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return getDefaultWsUrl();
  if (s.startsWith('ws://') || s.startsWith('wss://')) {
    return s.endsWith('/ws') ? s : `${s.replace(/\/$/, '')}/ws`;
  }
  if (s.startsWith('http://')) {
    const u = s.replace(/^http:\/\//, 'ws://').replace(/\/$/, '');
    return u.endsWith('/ws') ? u : `${u}/ws`;
  }
  if (s.startsWith('https://')) {
    const u = s.replace(/^https:\/\//, 'wss://').replace(/\/$/, '');
    return u.endsWith('/ws') ? u : `${u}/ws`;
  }
  const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss://' : 'ws://';
  const cleaned = s.replace(/\/$/, '');
  return cleaned.endsWith('/ws') ? `${proto}${cleaned}` : `${proto}${cleaned}/ws`;
}

export function wsToHttpBase(wsUrl: string): string {
  return wsUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/ws\/?$/, '');
}

export class MultiplayerClient {
  private readonly scene: THREE.Scene;
  private readonly trafficRef: TrafficAndPedestrians;
  private readonly cb: MultiplayerCallbacks;

  private ws: WebSocket | null = null;
  private readonly remotes = new Map<string, RemoteVisual>();
  private glbTemplate: THREE.Group | null = null;
  private glbLoading = false;
  private glbWaiters: RemoteVisual[] = [];

  private lastSendMs = 0;
  private lastPingMs = 0;
  private manualClose = false;

  public playerName = 'Driver';
  public playerColor = PAINT_COLORS[0].hex;
  public customServerUrl = '';
  public inviteRoom: string | null = null;

  public status: MultiplayerStatus = {
    state: 'offline',
    room: 'global',
    serverLabel: 'Offline',
    serverUrl: getDefaultWsUrl(),
    playerId: null,
    playerCount: 1,
    pingMs: null,
    lanUrls: [],
  };

  constructor(scene: THREE.Scene, trafficRef: TrafficAndPedestrians, cb: MultiplayerCallbacks) {
    this.scene = scene;
    this.trafficRef = trafficRef;
    this.cb = cb;

    // Load saved name & car paint color
    try {
      const savedName = localStorage.getItem('solaria_mp_name');
      const savedColor = localStorage.getItem('solaria_mp_color');
      const savedServer = localStorage.getItem('solaria_mp_server');
      if (savedName) this.playerName = savedName.slice(0, 20);
      else this.playerName = `Driver-${Math.floor(100 + Math.random() * 899)}`;
      if (savedColor && /^#[0-9a-fA-F]{6}$/.test(savedColor)) this.playerColor = savedColor;
      if (savedServer) this.customServerUrl = savedServer;
    } catch {
      this.playerName = `Driver-${Math.floor(100 + Math.random() * 899)}`;
    }

    // Detect invite link query params (?room=CODE&server=URL)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const room = params.get('room');
      const srv = params.get('server');
      if (srv) this.customServerUrl = srv;
      if (room) this.inviteRoom = room.toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 28) || 'global';
    }
  }

  public setProfile(name: string, color: string): void {
    const cleanName = name.replace(/[\r\n\t<>]/g, '').trim().slice(0, 20) || this.playerName;
    const cleanColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : this.playerColor;
    this.playerName = cleanName;
    this.playerColor = cleanColor;
    try {
      localStorage.setItem('solaria_mp_name', cleanName);
      localStorage.setItem('solaria_mp_color', cleanColor);
    } catch {
      // ignore
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'profile', name: cleanName, color: cleanColor }));
    }
  }

  public setCustomServerUrl(url: string): void {
    this.customServerUrl = url.trim();
    try {
      localStorage.setItem('solaria_mp_server', this.customServerUrl);
    } catch {
      // ignore
    }
  }

  public getActiveServerUrl(): string {
    return this.customServerUrl ? normalizeWsUrl(this.customServerUrl) : getDefaultWsUrl();
  }

  public getInviteLink(roomId?: string): string {
    const room = (roomId || this.status.room || 'global').toLowerCase().replace(/[^a-z0-9-_]/g, '') || 'global';
    const isLocalHost =
      typeof window !== 'undefined' &&
      (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');

    // Prefer LAN IP when running on localhost so friends on the same Wi-Fi can open the link directly!
    let base =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname.replace(/\/$/, '')}`
        : 'http://127.0.0.1:4173';
    if (isLocalHost && !this.customServerUrl && this.status.lanUrls.length > 0) {
      base = this.status.lanUrls[0];
    }

    const params = new URLSearchParams();
    params.set('room', room);
    if (this.customServerUrl) {
      params.set('server', this.getActiveServerUrl());
    }
    return `${base}/?${params.toString()}`;
  }

  public async fetchServerList(): Promise<{ servers: MultiplayerServerInfo[]; totalOnline: number; lanUrls: string[]; reachable: boolean }> {
    if (
      typeof window !== 'undefined' &&
      window.location.hostname.endsWith('github.io') &&
      !this.customServerUrl
    ) {
      return {
        servers: [
          { id: 'global', label: 'Global Cruise', description: 'Main open-world free roam server', players: 0 },
          { id: 'downtown', label: 'Downtown Meet', description: 'Skyscraper car meet & street cruising', players: 0 },
          { id: 'airport', label: 'Airport Drag Strip', description: '680m runway top-speed pulls', players: 0 },
          { id: 'coastal', label: 'Coastal Ring Run', description: 'Full-island highway laps & sunset cruise', players: 0 },
        ],
        totalOnline: 0,
        lanUrls: [],
        reachable: false,
      };
    }
    const base = wsToHttpBase(this.getActiveServerUrl());
    try {
      const res = await fetch(`${base}/api/servers`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const lanUrls: string[] = Array.isArray(data.lanUrls) ? data.lanUrls : [];
      if (lanUrls.length > 0) {
        this.status = { ...this.status, lanUrls };
      }
      return {
        servers: Array.isArray(data.servers) ? data.servers : [],
        totalOnline: Number(data.totalOnline) || 0,
        lanUrls,
        reachable: true,
      };
    } catch {
      return {
        servers: [
          { id: 'global', label: 'Global Cruise', description: 'Main open-world free roam server', players: 0 },
          { id: 'downtown', label: 'Downtown Meet', description: 'Skyscraper car meet & street cruising', players: 0 },
          { id: 'airport', label: 'Airport Drag Strip', description: '680m runway top-speed pulls', players: 0 },
          { id: 'coastal', label: 'Coastal Ring Run', description: 'Full-island highway laps & sunset cruise', players: 0 },
        ],
        totalOnline: 0,
        lanUrls: this.status.lanUrls,
        reachable: false,
      };
    }
  }

  public connect(roomId: string, initialPos: { x: number; y: number; z: number; headingRad: number }): void {
    const targetRoom = (roomId || 'global').toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 28) || 'global';
    const wsUrl = this.getActiveServerUrl();

    this.manualClose = false;
    if (this.ws) {
      this.manualClose = true;
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
      this.manualClose = false;
    }
    this.clearRemotes();

    this.updateStatus({
      state: 'connecting',
      room: targetRoom,
      serverLabel: `Connecting...`,
      serverUrl: wsUrl,
      playerId: null,
      playerCount: 1,
      pingMs: null,
      lanUrls: this.status.lanUrls,
    });

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      this.updateStatus({
        state: 'error',
        room: targetRoom,
        serverLabel: 'Offline',
        serverUrl: wsUrl,
        playerId: null,
        playerCount: 1,
        pingMs: null,
        error: 'Invalid server URL',
        lanUrls: this.status.lanUrls,
      });
      return;
    }
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.ensureLaFerrariTemplate();
      ws.send(
        JSON.stringify({
          type: 'join',
          room: targetRoom,
          name: this.playerName,
          color: this.playerColor,
          x: initialPos.x,
          y: initialPos.y,
          z: initialPos.z,
          headingRad: initialPos.headingRad,
        })
      );
      this.lastPingMs = performance.now();
      ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
    });

    ws.addEventListener('message', (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'pong') {
        const rtt = Math.max(1, Math.round(Date.now() - (Number(msg.ts) || Date.now())));
        this.updateStatus({ ...this.status, pingMs: rtt });
        return;
      }

      if (msg.type === 'welcome') {
        this.updateStatus({
          state: 'online',
          room: String(msg.room || targetRoom),
          serverLabel: String(msg.serverLabel || targetRoom),
          serverUrl: wsUrl,
          playerId: String(msg.id || ''),
          playerCount: Number(msg.playerCount) || 1,
          pingMs: this.status.pingMs,
          lanUrls: Array.isArray(msg.lanUrls) ? msg.lanUrls : this.status.lanUrls,
        });
        if (Array.isArray(msg.players)) {
          for (const p of msg.players) {
            if (p && p.id && p.id !== this.status.playerId) this.upsertRemote(p);
          }
        }
        this.cb.onNotice(`Joined ${msg.serverLabel || targetRoom}`);
        this.cb.onChat({
          id: 'sys',
          name: 'SERVER',
          color: '#2de2e6',
          text: `Connected to ${msg.serverLabel || targetRoom}. Share the invite link to play together!`,
          ts: Date.now(),
          system: true,
        });
        return;
      }

      if (msg.type === 'player_join' && msg.player) {
        this.upsertRemote(msg.player);
        this.updateStatus({ ...this.status, playerCount: Number(msg.playerCount) || this.remotes.size + 1 });
        this.cb.onNotice(`${msg.player.name} joined`);
        this.cb.onChat({
          id: 'sys',
          name: 'SERVER',
          color: '#34d399',
          text: `${msg.player.name} joined the server`,
          ts: Date.now(),
          system: true,
        });
        return;
      }

      if (msg.type === 'player_leave' && msg.id) {
        this.removeRemote(String(msg.id));
        this.updateStatus({ ...this.status, playerCount: Number(msg.playerCount) || this.remotes.size + 1 });
        this.cb.onNotice(`${msg.name || 'Driver'} left`);
        return;
      }

      if (msg.type === 'player_profile' && msg.id) {
        const rv = this.remotes.get(String(msg.id));
        if (rv) {
          rv.name = String(msg.name || rv.name);
          rv.color = String(msg.color || rv.color);
          rv.paintMat.color.set(rv.color);
          this.drawNameTag(rv);
        }
        return;
      }

      if (msg.type === 'snapshot' && Array.isArray(msg.players)) {
        for (const p of msg.players) {
          if (p && p.id && p.id !== this.status.playerId) this.upsertRemote(p);
        }
        if (typeof msg.playerCount === 'number') {
          this.updateStatus({ ...this.status, playerCount: msg.playerCount });
        }
        return;
      }

      if (msg.type === 'horn' && msg.id) {
        const rv = this.remotes.get(String(msg.id));
        if (rv) this.cb.onRemoteHorn(String(msg.id), Math.hypot(rv.curX, rv.curZ));
        return;
      }

      if (msg.type === 'chat' && msg.text) {
        this.cb.onChat({
          id: String(msg.id || ''),
          name: String(msg.name || 'Driver'),
          color: String(msg.color || '#f7f4ed'),
          text: String(msg.text),
          ts: Number(msg.ts) || Date.now(),
        });
      }
    });

    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.updateStatus({
        state: 'error',
        room: targetRoom,
        serverLabel: 'Server unreachable',
        serverUrl: wsUrl,
        playerId: null,
        playerCount: 1,
        pingMs: null,
        error: 'Could not reach multiplayer server. Start server with "npm start" or enter a public server URL.',
        lanUrls: this.status.lanUrls,
      });
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearRemotes();
      if (this.manualClose) {
        this.updateStatus({
          state: 'offline',
          room: targetRoom,
          serverLabel: 'Offline',
          serverUrl: wsUrl,
          playerId: null,
          playerCount: 1,
          pingMs: null,
          lanUrls: this.status.lanUrls,
        });
      } else if (this.status.state !== 'error') {
        this.updateStatus({
          state: 'offline',
          room: targetRoom,
          serverLabel: 'Disconnected',
          serverUrl: wsUrl,
          playerId: null,
          playerCount: 1,
          pingMs: null,
          error: 'Connection closed',
          lanUrls: this.status.lanUrls,
        });
      }
    });
  }

  public disconnect(): void {
    this.manualClose = true;
    if (this.ws) {
      try {
        this.ws.send(JSON.stringify({ type: 'leave' }));
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.clearRemotes();
    this.updateStatus({
      ...this.status,
      state: 'offline',
      serverLabel: 'Offline',
      playerId: null,
      playerCount: 1,
      pingMs: null,
      error: undefined,
    });
  }

  public sendChat(text: string): void {
    const clean = text.trim().slice(0, 140);
    if (!clean || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'chat', text: clean }));
  }

  public sendHorn(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'horn' }));
  }

  public sendState(payload: Omit<RemoteStatePayload, 'id' | 'name' | 'color'>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    if (now - this.lastSendMs < 50) return; // 20 Hz crisp sync
    this.lastSendMs = now;
    this.ws.send(JSON.stringify({ type: 'state', ...payload }));

    if (now - this.lastPingMs >= 4000) {
      this.lastPingMs = now;
      this.ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
    }
  }

  public updateRemotes(dt: number): { colliders: TrafficCollider[]; dots: RemotePlayerDot[] } {
    const colliders: TrafficCollider[] = [];
    const dots: RemotePlayerDot[] = [];
    const lerpK = Math.min(1, 14 * dt);

    for (const rv of this.remotes.values()) {
      const tg = rv.target;
      // Gentle dead-reckoning for moving cars
      const dx = tg.x - rv.curX;
      const dz = tg.z - rv.curZ;
      const dist = Math.hypot(dx, dz);
      if (dist > 45) {
        // Snap if player fast-traveled or reset
        rv.curX = tg.x;
        rv.curY = tg.y;
        rv.curZ = tg.z;
        rv.curHeading = tg.headingRad;
      } else {
        rv.curX += dx * lerpK;
        rv.curY += (tg.y - rv.curY) * lerpK;
        rv.curZ += dz * lerpK;
        rv.curHeading += shortestAngleDiff(rv.curHeading, tg.headingRad) * lerpK;
      }

      if (Math.hypot(tg.carX - rv.curCarX, tg.carZ - rv.curCarZ) > 45) {
        rv.curCarX = tg.carX;
        rv.curCarY = tg.carY;
        rv.curCarZ = tg.carZ;
        rv.curCarHeading = tg.carHeading;
      } else {
        rv.curCarX += (tg.carX - rv.curCarX) * lerpK;
        rv.curCarY += (tg.carY - rv.curCarY) * lerpK;
        rv.curCarZ += (tg.carZ - rv.curCarZ) * lerpK;
        rv.curCarHeading += shortestAngleDiff(rv.curCarHeading, tg.carHeading) * lerpK;
      }

      rv.carGroup.position.set(rv.curCarX, rv.curCarY, rv.curCarZ);
      rv.carGroup.rotation.set(tg.pitchRad * 0.6, rv.curCarHeading, -tg.rollRad * 0.6, 'YXZ');
      rv.brakeMat.emissiveIntensity = tg.brake > 0.15 ? 2.8 : 0.4;
      rv.headMat.emissiveIntensity = tg.headlightsOn ? 2.6 : 0.25;

      // Label hovers over car or walking player!
      if (tg.onFoot) {
        this.ensureFootRig(rv);
        if (rv.footRoot) {
          rv.footRoot.visible = true;
          const gy = Math.max(0.65, getGroundHeight(rv.curX, rv.curZ)) + 0.08;
          rv.footRoot.position.set(rv.curX, gy, rv.curZ);
          rv.footRoot.rotation.y = rv.curHeading + Math.PI;
          if (rv.footAnim !== tg.anim) {
            rv.footActions[rv.footAnim]?.fadeOut(0.18);
            rv.footActions[tg.anim]?.reset().fadeIn(0.18).play();
            rv.footAnim = tg.anim;
          }
          rv.footMixer?.update(dt);
          rv.labelSprite.position.set(rv.curX, gy + 2.55, rv.curZ);
        } else {
          rv.labelSprite.position.set(rv.curX, rv.curY + 2.6, rv.curZ);
        }
      } else {
        if (rv.footRoot) rv.footRoot.visible = false;
        rv.labelSprite.position.set(rv.curCarX, rv.curCarY + 2.25, rv.curCarZ);
      }

      // Soft car-to-car collision against remote cars!
      colliders.push({
        x: rv.curCarX,
        z: rv.curCarZ,
        radius: 1.9,
        vx: tg.onFoot ? 0 : tg.vx,
        vz: tg.onFoot ? 0 : tg.vz,
      });

      dots.push({
        id: rv.id,
        name: rv.name,
        color: rv.color,
        x: rv.curX,
        z: rv.curZ,
        headingRad: rv.curHeading,
        onFoot: tg.onFoot,
      });
    }

    return { colliders, dots };
  }

  private updateStatus(next: MultiplayerStatus): void {
    this.status = next;
    this.cb.onStatus(next);
  }

  private ensureLaFerrariTemplate(): void {
    if (this.glbTemplate || this.glbLoading) return;
    this.glbLoading = true;
    const loader = new GLTFLoader();
    loader.load(
      './models/laferrari.glb',
      (gltf) => {
        const scene = gltf.scene;
        const box = new THREE.Box3().setFromObject(scene);
        const size = new THREE.Vector3();
        box.getSize(size);
        const targetLen = 4.7;
        const scale = targetLen / Math.max(size.x, size.z, 0.1);
        scene.scale.setScalar(scale);
        const centered = new THREE.Box3().setFromObject(scene);
        const center = new THREE.Vector3();
        centered.getCenter(center);
        scene.position.set(-center.x, -centered.min.y, -center.z);
        const wrap = new THREE.Group();
        wrap.add(scene);
        this.glbTemplate = wrap;
        this.glbLoading = false;
        for (const rv of this.glbWaiters) {
          if (this.remotes.has(rv.id)) this.attachGlbCar(rv);
        }
        this.glbWaiters = [];
      },
      undefined,
      () => {
        this.glbLoading = false;
      }
    );
  }

  private attachGlbCar(rv: RemoteVisual): void {
    if (!this.glbTemplate || rv.glbRoot) return;
    const clone = this.glbTemplate.clone(true);
    clone.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.frustumCulled = false;
      o.castShadow = false; // Zero extra shadow cost for 60 FPS with many players!
      o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const next = mats.map((m) => {
        const mn = (m?.name || '').toLowerCase();
        if (mn.includes('body_color') || mn.includes('paint') || mn.includes('carpaint')) {
          return rv.paintMat;
        }
        if (mn.includes('tail') || mn.includes('brake')) {
          return rv.brakeMat;
        }
        if (mn.includes('head') || mn.includes('front_light')) {
          return rv.headMat;
        }
        return m;
      });
      o.material = Array.isArray(o.material) ? next : next[0];
    });
    rv.glbRoot = clone;
    rv.placeholder.visible = false;
    rv.carGroup.add(clone);
  }

  private ensureFootRig(rv: RemoteVisual): void {
    if (rv.footRoot) return;
    const tmpl = this.trafficRef.getPlayerRigTemplate();
    if (!tmpl) return;
    const clone = SkeletonUtils.clone(tmpl.scene) as THREE.Group;
    clone.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = false;
    });
    clone.visible = false;
    this.scene.add(clone);
    rv.footRoot = clone;
    rv.footMixer = new THREE.AnimationMixer(clone);
    const idleC = tmpl.animations.find((c) => c.name === 'Idle');
    const walkC = tmpl.animations.find((c) => c.name === 'Walk');
    const runC = tmpl.animations.find((c) => c.name === 'Run');
    if (idleC) rv.footActions.idle = rv.footMixer.clipAction(idleC);
    if (walkC) rv.footActions.walk = rv.footMixer.clipAction(walkC);
    if (runC) rv.footActions.run = rv.footMixer.clipAction(runC);
    rv.footActions.idle?.play();
  }

  private drawNameTag(rv: RemoteVisual): void {
    const ctx = rv.labelCtx;
    const w = rv.labelCanvas.width;
    const h = rv.labelCanvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    const textW = Math.min(200, ctx.measureText(rv.name).width);
    const pillW = textW + 46;
    const px = (w - pillW) * 0.5;
    const py = 10;
    const ph = 42;

    ctx.fillStyle = 'rgba(10, 16, 26, 0.82)';
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, ph, 21);
    ctx.fill();
    ctx.strokeStyle = rv.color;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = rv.color;
    ctx.beginPath();
    ctx.arc(px + 20, py + ph * 0.5, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(rv.name, px + 34, py + ph * 0.5 + 1, 195);
    rv.labelTex.needsUpdate = true;
  }

  private upsertRemote(p: RemoteStatePayload): void {
    const existing = this.remotes.get(p.id);
    if (existing) {
      existing.target = p;
      if (existing.name !== p.name || existing.color !== p.color) {
        existing.name = p.name;
        existing.color = p.color;
        existing.paintMat.color.set(p.color);
        this.drawNameTag(existing);
      }
      return;
    }

    const root = new THREE.Group();
    const carGroup = new THREE.Group();
    root.add(carGroup);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(p.color || '#f7f4ed'),
      metalness: 0.14,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x881118,
      emissive: 0xff1e2a,
      emissiveIntensity: 0.4,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff3cf,
      emissiveIntensity: 0.25,
    });

    // Sleek sculpted placeholder shown immediately before GLB clone attaches
    const placeholder = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.56, 4.65), paintMat);
    body.position.y = 0.52;
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(1.52, 0.42, 2.0),
      new THREE.MeshStandardMaterial({ color: 0x101824, roughness: 0.12, metalness: 0.5 })
    );
    cabin.position.set(0, 0.96, -0.15);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.1), brakeMat);
    tail.position.set(0, 0.62, -2.32);
    placeholder.add(body, cabin, tail);
    carGroup.add(placeholder);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 280;
    labelCanvas.height = 64;
    const labelCtx = labelCanvas.getContext('2d')!;
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const labelSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false })
    );
    labelSprite.scale.set(4.8, 1.1, 1);
    labelSprite.renderOrder = 10;
    this.scene.add(labelSprite);
    this.scene.add(root);

    const rv: RemoteVisual = {
      id: p.id,
      name: p.name,
      color: p.color,
      root,
      carGroup,
      paintMat,
      brakeMat,
      headMat,
      placeholder,
      glbRoot: null,
      labelSprite,
      labelCanvas,
      labelCtx,
      labelTex,
      footRoot: null,
      footMixer: null,
      footActions: {},
      footAnim: 'idle',
      target: p,
      curX: p.x,
      curY: p.y,
      curZ: p.z,
      curHeading: p.headingRad,
      curCarX: p.carX ?? p.x,
      curCarY: p.carY ?? p.y,
      curCarZ: p.carZ ?? p.z,
      curCarHeading: p.carHeading ?? p.headingRad,
    };
    this.drawNameTag(rv);
    this.remotes.set(p.id, rv);

    if (this.glbTemplate) this.attachGlbCar(rv);
    else {
      this.glbWaiters.push(rv);
      this.ensureLaFerrariTemplate();
    }
  }

  private removeRemote(id: string): void {
    const rv = this.remotes.get(id);
    if (!rv) return;
    this.scene.remove(rv.root);
    this.scene.remove(rv.labelSprite);
    if (rv.footRoot) this.scene.remove(rv.footRoot);
    rv.labelTex.dispose();
    this.remotes.delete(id);
  }

  private clearRemotes(): void {
    for (const id of Array.from(this.remotes.keys())) {
      this.removeRemote(id);
    }
    this.glbWaiters = [];
  }

  public dispose(): void {
    this.disconnect();
  }
}
