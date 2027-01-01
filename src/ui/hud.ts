import { TELEPORT_SPOTS } from '../config';
import {
  ActiveRaceState,
  CameraMode,
  CarTelemetry,
  DialogueContext,
  GameSettings,
  MultiplayerServerInfo,
  MultiplayerStatus,
  NPCChoice,
  NPCProfile,
  QualityPreset,
  RemotePlayerDot,
  TrafficDot,
  WeatherType,
} from '../types';
import { ChatMessage, PAINT_COLORS } from '../net/multiplayer';
import {
  getDistrict,
  getDistrictLabel,
  getGroundHeight,
  getIslandSignedDist,
  isInInlandLake,
  NPCS,
  ROADS,
} from '../world/cityLayout';

export interface TouchInputState {
  left: boolean;
  right: boolean;
  throttle: boolean;
  brake: boolean;
  handbrake: boolean;
  boost: boolean;
}

export interface UICallbacks {
  onStartGame: () => void;
  onSettingsChange: (patch: Partial<GameSettings>) => void;
  onCycleCamera: () => void;
  onToggleLights: () => void;
  onTogglePhotoMode: () => void;
  onToggleRadio: () => void;
  onRadioVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onToggleMap: () => void;
  onToggleEnterExit: () => void;
  onResetCar: () => void;
  onTeleport: (x: number, z: number, headingRad: number) => void;
  onNPCChoice: (npc: NPCProfile, choice: NPCChoice) => void;
  onTriggerNPCInteract: () => void;
  onCloseDialogue: () => void;
  onOpenMultiplayer: () => void;
  onMpJoinRoom: (roomId: string) => void;
  onMpDisconnect: () => void;
  onMpRefreshServers: () => Promise<{ servers: MultiplayerServerInfo[]; totalOnline: number; lanUrls: string[]; reachable: boolean }>;
  onMpProfileChange: (name: string, color: string) => void;
  onMpCustomServerChange: (url: string) => void;
  onMpSendChat: (text: string) => void;
  onMpGetInviteLink: (roomId?: string) => string;
}

export class GameHUD {
  private readonly root: HTMLElement;
  private readonly cb: UICallbacks;

  private readonly titleEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly districtEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly weatherEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly unitEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly rpmFillEl: HTMLElement;
  private readonly kersFillEl: HTMLElement;
  private readonly kersLabelEl: HTMLElement;
  private readonly shiftLeds: HTMLElement[];
  private readonly controlsStripEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly rainOverlayEl: HTMLElement;
  private readonly raceBadgeEl: HTMLElement;
  private readonly raceNameEl: HTMLElement;
  private readonly raceTimeEl: HTMLElement;
  private readonly npcPromptEl: HTMLElement;
  private readonly dialoguePanelEl: HTMLElement;
  private readonly dialogueSpeakerEl: HTMLElement;
  private readonly dialogueTextEl: HTMLElement;
  private readonly dialogueChoicesEl: HTMLElement;
  private readonly pauseModalEl: HTMLElement;
  private readonly mpModalEl: HTMLElement;
  private readonly mpBtnBadgeEl: HTMLElement;
  private readonly mpChatFeedEl: HTMLElement;
  private readonly mpChatBarEl: HTMLElement;
  private readonly mpChatInputEl: HTMLInputElement;
  private readonly photoBarEl: HTMLElement;
  private mpChatOpen = false;
  private mpSelectedColor = PAINT_COLORS[0].hex;
  private mpRemoteDots: RemotePlayerDot[] = [];
  private mpStatus: MultiplayerStatus = {
    state: 'offline',
    room: 'global',
    serverLabel: 'Offline',
    serverUrl: '',
    playerId: null,
    playerCount: 1,
    pingMs: null,
    lanUrls: [],
  };
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly fullMapOverlayEl: HTMLElement;
  private readonly fsMapCanvas: HTMLCanvasElement;
  private readonly fsMapCtx: CanvasRenderingContext2D;
  private readonly fullMapCanvas: HTMLCanvasElement;
  private readonly fullMapCtx: CanvasRenderingContext2D;
  private readonly topoMapCanvas: HTMLCanvasElement; // Real pixel-accurate hillshaded island map!
  private readonly topoBounds = { minX: -1150, maxX: 1150, minZ: -1500, maxZ: 1500 };
  private lastTelemetry: CarTelemetry | null = null;

  // Interactive Full-Screen Map state (zoom, pan, waypoint, explored trail!)
  private mapZoom = 1.0;
  private mapPanX = 0;
  private mapPanZ = 0;
  private mapDragging = false;
  private mapDragMoved = false;
  private mapLastX = 0;
  private mapLastY = 0;
  private waypoint: { x: number; z: number } | null = null;
  private exploredCells: Set<string> = new Set();
  private lastExploredRecord = 0;
  private pulseTime = 0;
  public touchState: TouchInputState = { left: false, right: false, throttle: false, brake: false, handbrake: false, boost: false };
  private touchEnabled = false;
  private touchControlsEl!: HTMLElement;

  private toastTimer = 0;
  private activeNPC: NPCProfile | null = null;
  private currentSettings: GameSettings;
  private muted = false;

  constructor(container: HTMLElement, initialSettings: GameSettings, cb: UICallbacks) {
    this.root = container;
    this.cb = cb;
    this.currentSettings = { ...initialSettings };

    this.root.innerHTML = `
      <div class="cockpit-rain-overlay" id="rain-overlay"></div>

      <!-- Frameless Title Screen over live orbiting pearl-white LaFerrari -->
      <div class="title-screen" id="title-screen">
        <div class="title-brand">
          <div class="eyebrow">Open-World Coastal Driving</div>
          <h1>SOLARIA<br/>BAY</h1>
          <p>Explore sunlit boulevards, cable-stayed bridges, hillside villas, and neon beachfront nights in the pearl-white Ferrari LaFerrari.</p>
        </div>
        <div class="title-actions">
          <button class="btn-drive" id="btn-drive">Drive</button>
          <button class="btn-mp-title" id="btn-title-mp">Online / Servers</button>
          <div class="quality-pills" id="title-quality">
            <button data-q="performance">Perf</button>
            <button data-q="balanced" class="active">Balanced</button>
            <button data-q="ultra">Ultra</button>
          </div>
        </div>
        <div class="invite-banner" id="invite-banner" style="display:none;"></div>
        <div class="title-footer">
          <span>W/A/S/D or Arrows to Drive • Shift HY-KERS • Space Drift • C Camera • E Talk</span>
        </div>
      </div>

      <!-- Active Driving HUD -->
      <div class="hud hidden" id="hud">
        <div class="hud-top-left">
          <span class="hud-district" id="hud-district">OCEAN DRIVE</span>
          <span class="hud-sep">|</span>
          <span id="hud-clock">16:48</span>
          <span class="hud-sep">|</span>
          <span id="hud-weather">CLEAR</span>
          <span class="hud-sep">|</span>
          <span id="hud-fps">60 FPS</span>
        </div>

        <div class="hud-top-right">
          <button class="icon-btn mp-icon-btn" id="btn-mp" title="Multiplayer Servers & Invite Link">
            <span class="mp-glyph">👥</span>
            <span class="mp-badge" id="mp-badge"></span>
          </button>
          <button class="icon-btn" id="btn-radio" title="Radio Music ON/OFF (Q)">♫</button>
          <button class="icon-btn" id="btn-touch" title="Toggle On-Screen Mobile Controls">◫</button>
          <button class="icon-btn" id="btn-map" title="Full Map (M)">M</button>
          <button class="icon-btn" id="btn-cam" title="Cycle Camera (C)">C</button>
          <button class="icon-btn" id="btn-lights" title="Headlights (L)">L</button>
          <button class="icon-btn" id="btn-photo" title="Photo Mode (P)">P</button>
          <button class="icon-btn" id="btn-mute" title="Mute Audio (V)">♪</button>
          <button class="icon-btn" id="btn-pause" title="Menu & Settings (Esc)">≡</button>
        </div>

        <div class="race-badge" id="race-badge">
          <div class="race-name" id="race-name">OCEAN DRIVE DASH</div>
          <div class="race-time" id="race-time">00.0s</div>
        </div>

        <div class="toast" id="toast"></div>

        <div class="minimap-wrap" id="minimap-wrap" title="Click to open Full Map (M)">
          <canvas id="minimap" width="280" height="176"></canvas>
          <div class="gta-bars">
            <div class="gta-bar-track"><div class="gta-bar-health" id="gta-health"></div></div>
            <div class="gta-bar-track"><div class="gta-bar-armor"></div></div>
            <div class="gta-bar-track"><div class="gta-bar-special" id="gta-special"></div></div>
          </div>
        </div>

        <div class="controls-strip" id="controls-strip">
          <span><b>WASD</b> Drive</span>
          <span><b>Shift</b> Boost</span>
          <span><b>Space</b> Drift</span>
          <span><b>F</b> Exit/Enter</span>
          <span><b>M</b> Map</span>
          <span><b>T</b> Chat</span>
          <span><b>C</b> Cam</span>
          <span><b>Esc</b> Menu</span>
        </div>

        <!-- Floating Multiplayer Chat Feed -->
        <div class="mp-chat-feed" id="mp-chat-feed"></div>
        <div class="mp-chat-bar" id="mp-chat-bar">
          <input type="text" id="mp-chat-input" maxlength="140" placeholder="Say something to players... (Enter to send, Esc to close)" />
          <button class="chip-btn active" id="mp-chat-send">Send</button>
        </div>

        <div class="npc-prompt" id="npc-prompt">
          <span class="key-cap">E</span>
          <span id="npc-prompt-label">Talk</span>
        </div>

        <div class="speedo-card">
          <div class="shift-leds" id="shift-leds">
            <div class="shift-led"></div>
            <div class="shift-led"></div>
            <div class="shift-led"></div>
            <div class="shift-led"></div>
            <div class="shift-led"></div>
            <div class="shift-led"></div>
          </div>
          <div class="speedo-main">
            <div class="speed-value" id="speed-value">0</div>
            <div class="speed-meta">
              <div class="gear-badge" id="gear-badge">1</div>
              <div class="unit-label" id="unit-label">KM/H</div>
            </div>
          </div>
          <div class="rpm-bar-track"><div class="rpm-bar-fill" id="rpm-fill"></div></div>
          <div class="kers-row">
            <span id="kers-label">SPECIAL</span>
            <div class="kers-track"><div class="kers-fill" id="kers-fill"></div></div>
          </div>
          <div class="gta-location-label">LaFerrari • Solaria Bay</div>
        </div>
      </div>

      <!-- CarX Street-style Mobile Racing UI (shown cleanly whenever Touch Controls are ON!) -->
      <div class="touch-controls" id="touch-controls">
        <!-- Top-Right Circular Analog Tachometer / Speedometer Gauge -->
        <div class="mobile-gauge" id="mobile-gauge">
          <svg viewBox="0 0 160 160" class="mobile-gauge-svg">
            <!-- Translucent frosted circular dial backing -->
            <circle cx="80" cy="80" r="64" fill="rgba(16, 22, 32, 0.42)" stroke="rgba(255,255,255,0.48)" stroke-width="1.8" />
            <!-- Outer HY-KERS / NITRO background track (right/bottom arc) -->
            <path d="M 80 8 A 72 72 0 1 1 20 120" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="4.5" stroke-linecap="round" />
            <!-- Zero-cost outer cyan glow halo -->
            <path id="mg-nitro-halo" d="M 80 8 A 72 72 0 1 1 20 120" fill="none" stroke="rgba(38,247,200,0.34)" stroke-width="9" stroke-linecap="round" stroke-dasharray="300" stroke-dashoffset="0" />
            <!-- Outer live cyan HY-KERS / NITRO arc -->
            <path id="mg-nitro-arc" d="M 80 8 A 72 72 0 1 1 20 120" fill="none" stroke="#26f7c8" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="300" stroke-dashoffset="0" />
            <!-- Redline RPM arc (8k–10k) -->
            <path d="M 122 44 A 56 56 0 0 1 131 104" fill="none" stroke="#ff2f40" stroke-width="4.5" stroke-linecap="round" />
            <!-- Subtle inner tick ring -->
            <circle cx="80" cy="80" r="56" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2" stroke-dasharray="2 10.6" />
            <!-- Scale numbers (0–10 x1000 RPM) -->
            <g fill="rgba(255,255,255,0.9)" font-size="10.5" font-weight="800" text-anchor="middle" font-family="system-ui, sans-serif">
              <text x="41" y="106">0</text>
              <text x="34" y="88">1</text>
              <text x="37" y="69">2</text>
              <text x="48" y="51">3</text>
              <text x="64" y="40">4</text>
              <text x="82" y="36">5</text>
              <text x="101" y="41">6</text>
              <text x="116" y="52">7</text>
              <text x="124" y="69" fill="#ff7680">8</text>
              <text x="125" y="89" fill="#ff5560">9</text>
              <text x="118" y="100" fill="#ff3b4a">10</text>
            </g>
            <!-- Sweeping red RPM needle -->
            <g id="mg-needle" transform="rotate(-128 80 80)">
              <polygon points="78,84 82,84 80,25" fill="#ff2d3c" />
              <circle cx="80" cy="80" r="6" fill="#18202c" stroke="#ffffff" stroke-width="1.5" />
            </g>
          </svg>
          <!-- Crisp digital LCD gear + speed box inside dial -->
          <div class="mg-lcd">
            <span class="mg-gear" id="mg-gear">1</span>
            <span class="mg-speed" id="mg-speed">0</span>
          </div>
          <div class="mg-unit" id="mg-unit">KM/H</div>
          <div class="mg-badges">
            <span class="mg-badge" id="mg-tcs">TCS</span>
            <span class="mg-badge mg-lights" id="mg-lights">◉</span>
          </div>
        </div>

        <!-- Bottom-Left: Translucent Glass Steering Pair + Action Circles (NITRO / DRIFT) -->
        <div class="touch-left-cluster">
          <button class="touch-btn touch-exit-pill" id="tc-exit" aria-label="Exit or enter car">EXIT / F</button>
          <div class="touch-left-row">
            <div class="touch-steer-pad" id="tc-steer-pad">
              <button class="touch-btn touch-glass-rect touch-steer-btn" data-tc="left" aria-label="Steer left">
                <svg viewBox="0 0 36 36" class="tc-icon"><path d="M22 9L13 18l9 9M14 9l-9 9 9 9" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
              <button class="touch-btn touch-glass-rect touch-steer-btn" data-tc="right" aria-label="Steer right">
                <svg viewBox="0 0 36 36" class="tc-icon"><path d="M14 9l9 9-9 9M22 9l9 9-9 9" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
            </div>
            <div class="touch-action-stack">
              <button class="touch-btn touch-glass-circle touch-boost-btn" data-tc="boost" aria-label="Nitro boost">
                <svg viewBox="0 0 28 28" class="tc-icon-sm"><path d="M16 3L6 16h7l-1 9 10-13h-7l1-9z" fill="currentColor"/></svg>
              </button>
              <button class="touch-btn touch-glass-circle touch-drift-btn" data-tc="handbrake" aria-label="Handbrake drift">
                <svg viewBox="0 0 28 28" class="tc-icon-sm"><path d="M6 19h16M8 14l4-5 6 1 3 4M7 22h14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </button>
            </div>
          </div>
        </div>

        <!-- Bottom-Right: Vertical Stacked Translucent Glass Pedals (GAS over BRK!) -->
        <div class="touch-right-cluster" id="tc-pedal-stack">
          <button class="touch-btn touch-glass-rect touch-gas-btn" data-tc="throttle" aria-label="Accelerate">
            <svg viewBox="0 0 36 36" class="tc-icon"><path d="M9 17l9-9 9 9M9 26l9-9 9 9" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <button class="touch-btn touch-glass-rect touch-brake-btn" data-tc="brake" aria-label="Brake or reverse">
            <svg viewBox="0 0 36 36" class="tc-icon"><path d="M9 13l9 9 9-9" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
        </div>
      </div>

      <!-- Full-Screen Zoomable/Pannable Map (Press M) -->
      <div class="fullmap-overlay" id="fullmap-overlay">
        <div class="fullmap-topbar">
          <h2>Solaria Island Map</h2>
          <div class="chip-row">
            <button class="chip-btn" id="fsmap-travel-wp">Fast Travel to Waypoint</button>
            <button class="chip-btn" id="fsmap-clear-wp">Clear Waypoint</button>
            <button class="chip-btn active" id="fsmap-close">Close (M)</button>
          </div>
        </div>
        <div class="fullmap-canvas-wrap" id="fsmap-wrap">
          <canvas id="fsmap-canvas"></canvas>
          <div class="fullmap-legend">
            <span>Drag to Pan • Scroll to Zoom • Click to Set Waypoint</span>
            <span style="color:#2de2e6;">● Explored</span>
            <span style="color:#ff5ea8;">◆ Waypoint</span>
            <span style="color:#f4c400;">▲ You</span>
          </div>
          <div class="fullmap-controls">
            <button class="chip-btn" id="fsmap-zoom-in">+</button>
            <button class="chip-btn" id="fsmap-zoom-out">−</button>
            <button class="chip-btn" id="fsmap-center">Center</button>
          </div>
        </div>
      </div>

      <!-- Photo Mode Bar -->
      <div class="photo-bar" id="photo-bar">
        <span>PHOTO MODE — Drag to Orbit • Scroll to Zoom</span>
        <button class="chip-btn" id="photo-exit">Exit (P)</button>
      </div>

      <!-- Conversational NPC Dialogue Card -->
      <div class="dialogue-panel" id="dialogue-panel">
        <div class="dialogue-header">
          <span class="dialogue-speaker" id="dialogue-speaker">Elena</span>
          <button class="chip-btn" id="dialogue-close">Close</button>
        </div>
        <div class="dialogue-text" id="dialogue-text"></div>
        <div class="dialogue-choices" id="dialogue-choices"></div>
      </div>

      <!-- Pause / Settings Modal -->
      <div class="modal-backdrop" id="pause-modal">
        <div class="modal-card">
          <div class="modal-header">
            <h2>Solaria Bay — Settings & Map</h2>
            <button class="chip-btn active" id="btn-resume">Resume</button>
          </div>
          <div class="settings-grid">
            <div class="setting-group">
              <h3>Time & Weather</h3>
              <div class="setting-row">
                <span>Time of Day</span>
                <input type="range" id="set-time" min="0" max="24" step="0.1" value="16.8" />
              </div>
              <div class="chip-row" style="margin-bottom:10px;">
                <button class="chip-btn" data-time="6.6">Dawn</button>
                <button class="chip-btn" data-time="12.5">Noon</button>
                <button class="chip-btn" data-time="18.1">Vice Sunset</button>
                <button class="chip-btn" data-time="22.0">Night</button>
              </div>
              <div class="setting-row">
                <span>Auto Day/Night Cycle</span>
                <input type="checkbox" id="set-auto-time" />
              </div>
              <div class="chip-row" id="weather-chips">
                <button class="chip-btn active" data-weather="clear">Clear</button>
                <button class="chip-btn" data-weather="extrasunny">Sunny</button>
                <button class="chip-btn" data-weather="haze">Sunset Haze</button>
                <button class="chip-btn" data-weather="foggy">Foggy</button>
                <button class="chip-btn" data-weather="overcast">Overcast</button>
                <button class="chip-btn" data-weather="rain">Rain</button>
              </div>
            </div>

            <div class="setting-group">
              <h3>Graphics & Performance</h3>
              <div class="chip-row" id="quality-chips" style="margin-bottom:10px;">
                <button class="chip-btn" data-q="performance">Perf</button>
                <button class="chip-btn active" data-q="balanced">Balanced</button>
                <button class="chip-btn" data-q="ultra">Ultra</button>
              </div>
              <div class="setting-row">
                <span>Shadows</span>
                <input type="checkbox" id="set-shadows" checked />
              </div>
              <div class="setting-row">
                <span>Traffic Density</span>
                <input type="range" id="set-traffic" min="0" max="1" step="0.1" value="0.85" />
              </div>
              <div class="setting-row">
                <span>Pedestrians</span>
                <input type="range" id="set-peds" min="0" max="1" step="0.1" value="0.8" />
              </div>
              <div class="setting-row">
                <span>On-Screen Touch Controls</span>
                <input type="checkbox" id="set-touch" />
              </div>
            </div>

            <div class="setting-group">
              <h3>Driving & Assists</h3>
              <div class="setting-row">
                <span>Units</span>
                <div class="chip-row">
                  <button class="chip-btn active" id="unit-kmh">KM/H</button>
                  <button class="chip-btn" id="unit-mph">MPH</button>
                </div>
              </div>
              <div class="setting-row">
                <span>Transmission</span>
                <div class="chip-row">
                  <button class="chip-btn active" id="tx-auto">Auto</button>
                  <button class="chip-btn" id="tx-manual">Manual (Z/X)</button>
                </div>
              </div>
              <div class="setting-row">
                <span>Traction Control (TCS)</span>
                <input type="checkbox" id="set-tcs" checked />
              </div>
              <div class="setting-row">
                <span>ABS Brakes</span>
                <input type="checkbox" id="set-abs" checked />
              </div>
            </div>

            <div class="setting-group">
              <h3>Audio & NPC Voice</h3>
              <div class="setting-row">
                <span>Master Volume</span>
                <input type="range" id="set-master" min="0" max="1" step="0.05" value="0.72" />
              </div>
              <div class="setting-row">
                <span>V12 Engine</span>
                <input type="range" id="set-engine" min="0" max="1" step="0.05" value="0.8" />
              </div>
              <div class="setting-row">
                <span>Coastal Ambience</span>
                <input type="range" id="set-ambient" min="0" max="1" step="0.05" value="0.45" />
              </div>
              <div class="setting-row">
                <span>Radio Music (Q)</span>
                <input type="checkbox" id="set-radio-on" />
              </div>
              <div class="setting-row">
                <span>Radio Volume</span>
                <input type="range" id="set-radio-vol" min="0" max="1" step="0.05" value="0.65" />
              </div>
              <div class="setting-row">
                <span>NPC Voice Output</span>
                <input type="checkbox" id="set-voice" />
              </div>
            </div>

            <div class="setting-group" style="grid-column: 1 / -1;">
              <h3>Interactive Island Map (Click Anywhere to Fast Travel)</h3>
              <canvas id="full-city-map" width="460" height="520" style="width:100%; max-width:340px; height:360px; margin:0 auto 12px; border-radius:14px; border:1px solid rgba(255,255,255,0.16); cursor:crosshair; display:block;"></canvas>
              <div class="chip-row" id="teleport-chips" style="justify-content:center;"></div>
              <div style="margin-top:12px; display:flex; gap:10px; flex-wrap:wrap; align-items:center; justify-content:space-between;">
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button class="chip-btn active" id="btn-pause-mp">Multiplayer Servers / Invite Link</button>
                  <button class="chip-btn" id="btn-reset-car">Reset Car to Nearest Road (R)</button>
                </div>
                <span style="font-size:11px; opacity:0.6;">LaFerrari 3D model: deepa.gurnani.ntpc (CC BY 4.0)</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Multiplayer Server Browser & Invite Link Modal -->
      <div class="modal-backdrop" id="mp-modal">
        <div class="modal-card mp-modal-card">
          <div class="modal-header">
            <div>
              <h2>Multiplayer Servers</h2>
              <div class="mp-status-line" id="mp-status-line">Offline • Playing Single-Player</div>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              <button class="chip-btn" id="mp-disconnect-btn" style="display:none;">Disconnect</button>
              <button class="chip-btn active" id="mp-close-btn">Close</button>
            </div>
          </div>

          <div class="mp-grid">
            <div class="setting-group">
              <h3>Your Driver Profile</h3>
              <div class="mp-field">
                <label for="mp-name-input">Driver Name</label>
                <input type="text" id="mp-name-input" maxlength="20" placeholder="Enter your name" />
              </div>
              <div class="mp-field">
                <label>LaFerrari Paint Color</label>
                <div class="mp-swatches" id="mp-swatches"></div>
              </div>
              <div class="mp-field">
                <label for="mp-room-input">Private Room Code</label>
                <div class="mp-inline-row">
                  <input type="text" id="mp-room-input" maxlength="28" placeholder="e.g. miami-42" />
                  <button class="chip-btn" id="mp-random-room" title="Generate random room code">Random</button>
                  <button class="chip-btn active" id="mp-join-room">Join / Create</button>
                </div>
              </div>
              <div class="mp-field">
                <label>Shareable Invite Link</label>
                <div class="mp-inline-row">
                  <input type="text" id="mp-invite-link" readonly />
                  <button class="chip-btn active" id="mp-copy-link">Copy Link</button>
                </div>
                <div class="mp-note" id="mp-lan-note">Friends on the same Wi-Fi can open this link directly. For players anywhere on the internet, run the server on a public host or tunnel (e.g. Cloudflare Tunnel / Render) and paste that URL below.</div>
              </div>
            </div>

            <div class="setting-group">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <h3 style="margin:0;">Public Servers</h3>
                <button class="chip-btn" id="mp-refresh-btn">Refresh</button>
              </div>
              <div class="mp-server-list" id="mp-server-list">
                <div class="mp-empty">Loading servers...</div>
              </div>
              <div class="mp-field" style="margin-top:12px;">
                <label for="mp-custom-server">Custom Server URL (optional ws:// or wss://)</label>
                <div class="mp-inline-row">
                  <input type="text" id="mp-custom-server" placeholder="Leave blank for this site's server" />
                  <button class="chip-btn" id="mp-apply-server">Use</button>
                </div>
              </div>
            </div>
          </div>

          <div class="setting-group" style="margin-top:14px;">
            <h3>Server Chat</h3>
            <div class="mp-modal-chat-log" id="mp-modal-chat-log">
              <div class="mp-chat-msg system">Join any server above to drive together and chat live!</div>
            </div>
            <div class="mp-inline-row" style="margin-top:8px;">
              <input type="text" id="mp-modal-chat-input" maxlength="140" placeholder="Type a message to everyone in this server..." />
              <button class="chip-btn active" id="mp-modal-chat-send">Send</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.titleEl = container.querySelector('#title-screen')!;
    this.hudEl = container.querySelector('#hud')!;
    this.districtEl = container.querySelector('#hud-district')!;
    this.clockEl = container.querySelector('#hud-clock')!;
    this.weatherEl = container.querySelector('#hud-weather')!;
    this.fpsEl = container.querySelector('#hud-fps')!;
    this.speedEl = container.querySelector('#speed-value')!;
    this.unitEl = container.querySelector('#unit-label')!;
    this.gearEl = container.querySelector('#gear-badge')!;
    this.rpmFillEl = container.querySelector('#rpm-fill')!;
    this.kersFillEl = container.querySelector('#kers-fill')!;
    this.kersLabelEl = container.querySelector('#kers-label')!;
    this.shiftLeds = Array.from(container.querySelectorAll('#shift-leds .shift-led'));
    this.controlsStripEl = container.querySelector('#controls-strip')!;
    this.toastEl = container.querySelector('#toast')!;
    this.rainOverlayEl = container.querySelector('#rain-overlay')!;
    this.raceBadgeEl = container.querySelector('#race-badge')!;
    this.raceNameEl = container.querySelector('#race-name')!;
    this.raceTimeEl = container.querySelector('#race-time')!;
    this.npcPromptEl = container.querySelector('#npc-prompt')!;
    this.dialoguePanelEl = container.querySelector('#dialogue-panel')!;
    this.dialogueSpeakerEl = container.querySelector('#dialogue-speaker')!;
    this.dialogueTextEl = container.querySelector('#dialogue-text')!;
    this.dialogueChoicesEl = container.querySelector('#dialogue-choices')!;
    this.pauseModalEl = container.querySelector('#pause-modal')!;
    this.mpModalEl = container.querySelector('#mp-modal')!;
    this.mpBtnBadgeEl = container.querySelector('#mp-badge')!;
    this.mpChatFeedEl = container.querySelector('#mp-chat-feed')!;
    this.mpChatBarEl = container.querySelector('#mp-chat-bar')!;
    this.mpChatInputEl = container.querySelector('#mp-chat-input') as HTMLInputElement;
    this.photoBarEl = container.querySelector('#photo-bar')!;

    const mm = container.querySelector('#minimap') as HTMLCanvasElement;
    this.minimapCtx = mm.getContext('2d')!;
    this.fullMapOverlayEl = container.querySelector('#fullmap-overlay')!;
    this.fsMapCanvas = container.querySelector('#fsmap-canvas')!;
    this.fsMapCtx = this.fsMapCanvas.getContext('2d')!;
    this.fullMapCanvas = container.querySelector('#full-city-map') as HTMLCanvasElement;
    this.fullMapCtx = this.fullMapCanvas.getContext('2d')!;
    this.touchControlsEl = container.querySelector('#touch-controls')!;

    // Auto-enable touch controls on mobile/tablet touchscreens
    const isCoarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    if (isCoarse) this.setTouchControls(true);

    container.querySelector('#btn-touch')?.addEventListener('click', () => {
      this.setTouchControls(!this.touchEnabled);
      this.showToast(this.touchEnabled ? 'Touch Controls ON' : 'Touch Controls OFF');
    });
    container.querySelector('#set-touch')?.addEventListener('change', (e) => {
      this.setTouchControls((e.target as HTMLInputElement).checked);
    });
    container.querySelector('#tc-exit')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onToggleEnterExit();
    });

    // Multi-touch pointer tracking so GAS + NITRO + steer + slide-to-steer never fight each other!
    const steerPad = container.querySelector('#tc-steer-pad') as HTMLElement | null;
    const leftBtn = container.querySelector('[data-tc="left"]') as HTMLElement | null;
    const rightBtn = container.querySelector('[data-tc="right"]') as HTMLElement | null;
    const activeSteerPointers = new Map<number, 'left' | 'right'>();
    const syncSteerVisual = () => {
      const vals = Array.from(activeSteerPointers.values());
      const l = vals.includes('left');
      const r = vals.includes('right');
      this.touchState.left = l;
      this.touchState.right = r;
      leftBtn?.classList.toggle('pressed', l);
      rightBtn?.classList.toggle('pressed', r);
    };
    const resolveSteerSide = (clientX: number): 'left' | 'right' => {
      if (!steerPad) return 'left';
      const rect = steerPad.getBoundingClientRect();
      return clientX < rect.left + rect.width * 0.5 ? 'left' : 'right';
    };
    if (steerPad) {
      steerPad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        steerPad.setPointerCapture?.(e.pointerId);
        activeSteerPointers.set(e.pointerId, resolveSteerSide(e.clientX));
        syncSteerVisual();
      });
      steerPad.addEventListener('pointermove', (e) => {
        if (!activeSteerPointers.has(e.pointerId)) return;
        e.preventDefault();
        const side = resolveSteerSide(e.clientX);
        if (activeSteerPointers.get(e.pointerId) !== side) {
          activeSteerPointers.set(e.pointerId, side);
          syncSteerVisual();
        }
      });
      const releaseSteer = (e: PointerEvent) => {
        if (activeSteerPointers.delete(e.pointerId)) syncSteerVisual();
      };
      steerPad.addEventListener('pointerup', releaseSteer);
      steerPad.addEventListener('pointercancel', releaseSteer);
      steerPad.addEventListener('lostpointercapture', releaseSteer);
    }

    // Multi-touch slide-to-pedal stack on the right (slide smoothly between GAS & BRK!)
    const pedalStack = container.querySelector('#tc-pedal-stack') as HTMLElement | null;
    const gasBtn = container.querySelector('[data-tc="throttle"]') as HTMLElement | null;
    const brkBtn = container.querySelector('[data-tc="brake"]') as HTMLElement | null;
    const activePedalPointers = new Map<number, 'throttle' | 'brake'>();
    const syncPedalVisual = () => {
      const vals = Array.from(activePedalPointers.values());
      const g = vals.includes('throttle');
      const b = vals.includes('brake');
      this.touchState.throttle = g;
      this.touchState.brake = b;
      gasBtn?.classList.toggle('pressed', g);
      brkBtn?.classList.toggle('pressed', b);
    };
    const resolvePedalKey = (clientY: number): 'throttle' | 'brake' => {
      if (!brkBtn) return 'throttle';
      const br = brkBtn.getBoundingClientRect();
      return clientY >= br.top - 6 ? 'brake' : 'throttle';
    };
    if (pedalStack) {
      pedalStack.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        pedalStack.setPointerCapture?.(e.pointerId);
        activePedalPointers.set(e.pointerId, resolvePedalKey(e.clientY));
        syncPedalVisual();
      });
      pedalStack.addEventListener('pointermove', (e) => {
        if (!activePedalPointers.has(e.pointerId)) return;
        e.preventDefault();
        const k = resolvePedalKey(e.clientY);
        if (activePedalPointers.get(e.pointerId) !== k) {
          activePedalPointers.set(e.pointerId, k);
          syncPedalVisual();
        }
      });
      const releasePedal = (e: PointerEvent) => {
        if (activePedalPointers.delete(e.pointerId)) syncPedalVisual();
      };
      pedalStack.addEventListener('pointerup', releasePedal);
      pedalStack.addEventListener('pointercancel', releasePedal);
      pedalStack.addEventListener('lostpointercapture', releasePedal);
    }

    // Multi-touch bindings for action circles (NITRO, DRIFT)
    container.querySelectorAll('[data-tc="boost"], [data-tc="handbrake"]').forEach((btn) => {
      const key = (btn as HTMLElement).dataset.tc as keyof TouchInputState;
      const heldIds = new Set<number>();
      const syncBtn = () => {
        const on = heldIds.size > 0;
        this.touchState[key] = on;
        btn.classList.toggle('pressed', on);
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const pe = e as PointerEvent;
        (btn as HTMLElement).setPointerCapture?.(pe.pointerId);
        heldIds.add(pe.pointerId);
        syncBtn();
      });
      const release = (e: Event) => {
        const pe = e as PointerEvent;
        if (heldIds.delete(pe.pointerId)) syncBtn();
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    });

    this.loadExplored();
    this.topoMapCanvas = this.bakeTopographicMap();

    // Click corner minimap to pop open full-screen map
    container.querySelector('#minimap-wrap')?.addEventListener('click', () => this.cb.onToggleMap());
    container.querySelector('#btn-map')?.addEventListener('click', () => this.cb.onToggleMap());
    container.querySelector('#fsmap-close')?.addEventListener('click', () => this.cb.onToggleMap());
    container.querySelector('#fsmap-zoom-in')?.addEventListener('click', () => {
      this.mapZoom = Math.min(5.0, this.mapZoom * 1.32);
    });
    container.querySelector('#fsmap-zoom-out')?.addEventListener('click', () => {
      this.mapZoom = Math.max(0.7, this.mapZoom / 1.32);
    });
    container.querySelector('#fsmap-center')?.addEventListener('click', () => {
      if (this.lastTelemetry) {
        this.mapPanX = this.lastTelemetry.x;
        this.mapPanZ = this.lastTelemetry.z;
        this.mapZoom = 2.0;
      } else {
        this.mapPanX = 0;
        this.mapPanZ = 0;
        this.mapZoom = 1.0;
      }
    });
    container.querySelector('#fsmap-clear-wp')?.addEventListener('click', () => {
      this.waypoint = null;
      this.showToast('Waypoint cleared');
    });
    container.querySelector('#fsmap-travel-wp')?.addEventListener('click', () => {
      if (this.waypoint) {
        this.cb.onTeleport(this.waypoint.x, this.waypoint.z, Math.PI);
        this.cb.onToggleMap();
      } else {
        this.showToast('Click anywhere on map first to set a waypoint');
      }
    });

    // Full-screen map drag-to-pan, wheel-to-zoom, click-to-set-waypoint (strictly gated when visible!)
    const fsWrap = container.querySelector('#fsmap-wrap') as HTMLElement;
    fsWrap.addEventListener('pointerdown', (e) => {
      if (!this.fullMapOverlayEl.classList.contains('visible')) return;
      if (e.target !== this.fsMapCanvas) return;
      this.mapDragging = true;
      this.mapDragMoved = false;
      this.mapLastX = e.clientX;
      this.mapLastY = e.clientY;
    });
    window.addEventListener('pointerup', (e) => {
      if (!this.mapDragging) return;
      const wasOpen = this.fullMapOverlayEl.classList.contains('visible');
      const clickedCanvas = e.target === this.fsMapCanvas;
      if (wasOpen && !this.mapDragMoved && clickedCanvas) {
        const rect = this.fsMapCanvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const scale = this.getFullMapScale(rect.width, rect.height);
        const wx = Math.max(-1050, Math.min(1050, this.mapPanX + (px - rect.width * 0.5) / scale));
        const wz = Math.max(-1420, Math.min(1420, this.mapPanZ + (py - rect.height * 0.5) / scale));
        this.waypoint = { x: wx, z: wz };
        this.showToast('GPS Waypoint set — click Fast Travel to snap to nearest road');
      }
      this.mapDragging = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.mapDragging || !this.fullMapOverlayEl.classList.contains('visible')) return;
      const dx = e.clientX - this.mapLastX;
      const dy = e.clientY - this.mapLastY;
      if (Math.hypot(dx, dy) > 4) this.mapDragMoved = true;
      this.mapLastX = e.clientX;
      this.mapLastY = e.clientY;
      const rect = this.fsMapCanvas.getBoundingClientRect();
      const scale = this.getFullMapScale(rect.width, rect.height);
      this.mapPanX = Math.max(-1150, Math.min(1150, this.mapPanX - dx / scale));
      this.mapPanZ = Math.max(-1500, Math.min(1500, this.mapPanZ - dy / scale));
    });
    fsWrap.addEventListener(
      'wheel',
      (e) => {
        if (!this.fullMapOverlayEl.classList.contains('visible')) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
        this.mapZoom = Math.max(0.7, Math.min(5.0, this.mapZoom * factor));
      },
      { passive: false }
    );

    // Pause-menu mini overview map click -> safe teleport to nearest road!
    this.fullMapCanvas.addEventListener('click', (e) => {
      const rect = this.fullMapCanvas.getBoundingClientRect();
      const u = (e.clientX - rect.left) / rect.width;
      const v = (e.clientY - rect.top) / rect.height;
      const wx = this.topoBounds.minX + u * (this.topoBounds.maxX - this.topoBounds.minX);
      const wz = this.topoBounds.minZ + v * (this.topoBounds.maxZ - this.topoBounds.minZ);
      this.waypoint = { x: wx, z: wz };
      this.cb.onTeleport(wx, wz, Math.PI);
      this.cb.onTogglePause();
    });

    window.addEventListener('resize', () => {
      if (this.fullMapOverlayEl.classList.contains('visible')) {
        this.resizeFullMapCanvas();
      }
    });

    this.wireEvents();
  }

  private wireEvents(): void {
    this.root.querySelector('#btn-drive')?.addEventListener('click', () => this.cb.onStartGame());
    this.root.querySelector('#btn-title-mp')?.addEventListener('click', () => this.cb.onOpenMultiplayer());
    this.root.querySelector('#btn-mp')?.addEventListener('click', () => this.cb.onOpenMultiplayer());
    this.root.querySelector('#btn-pause-mp')?.addEventListener('click', () => {
      this.cb.onTogglePause();
      this.cb.onOpenMultiplayer();
    });
    this.wireMultiplayerUI();

    this.root.querySelectorAll('#title-quality button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = (btn as HTMLElement).dataset.q as QualityPreset;
        this.cb.onSettingsChange({ quality: q });
        this.syncSettingsUI({ ...this.currentSettings, quality: q });
      });
    });

    this.root.querySelector('#btn-cam')?.addEventListener('click', () => this.cb.onCycleCamera());
    this.root.querySelector('#btn-radio')?.addEventListener('click', () => this.cb.onToggleRadio());
    this.root.querySelector('#btn-lights')?.addEventListener('click', () => this.cb.onToggleLights());
    this.root.querySelector('#btn-photo')?.addEventListener('click', () => this.cb.onTogglePhotoMode());
    this.root.querySelector('#photo-exit')?.addEventListener('click', () => this.cb.onTogglePhotoMode());
    this.root.querySelector('#btn-mute')?.addEventListener('click', () => {
      this.muted = !this.muted;
      this.root.querySelector('#btn-mute')?.classList.toggle('active', this.muted);
      this.cb.onToggleMute();
    });
    this.root.querySelector('#btn-pause')?.addEventListener('click', () => this.cb.onTogglePause());
    this.root.querySelector('#btn-resume')?.addEventListener('click', () => this.cb.onTogglePause());
    this.root.querySelector('#btn-reset-car')?.addEventListener('click', () => {
      this.cb.onResetCar();
      this.cb.onTogglePause();
    });

    this.npcPromptEl.addEventListener('click', () => this.cb.onTriggerNPCInteract());
    this.root.querySelector('#dialogue-close')?.addEventListener('click', () => this.cb.onCloseDialogue());

    // Settings controls
    this.root.querySelector('#set-time')?.addEventListener('input', (e) => {
      const val = parseFloat((e.target as HTMLInputElement).value);
      this.cb.onSettingsChange({ timeOfDay: val, autoTimeCycle: false });
    });
    this.root.querySelectorAll('[data-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = parseFloat((btn as HTMLElement).dataset.time!);
        (this.root.querySelector('#set-time') as HTMLInputElement).value = String(val);
        this.cb.onSettingsChange({ timeOfDay: val, autoTimeCycle: false });
      });
    });
    this.root.querySelector('#set-auto-time')?.addEventListener('change', (e) => {
      this.cb.onSettingsChange({ autoTimeCycle: (e.target as HTMLInputElement).checked });
    });
    this.root.querySelectorAll('#weather-chips button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const w = (btn as HTMLElement).dataset.weather as WeatherType;
        this.cb.onSettingsChange({ weather: w });
      });
    });
    this.root.querySelectorAll('#quality-chips button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = (btn as HTMLElement).dataset.q as QualityPreset;
        this.cb.onSettingsChange({ quality: q });
      });
    });
    this.root.querySelector('#set-shadows')?.addEventListener('change', (e) => {
      this.cb.onSettingsChange({ shadows: (e.target as HTMLInputElement).checked });
    });
    this.root.querySelector('#set-traffic')?.addEventListener('input', (e) => {
      this.cb.onSettingsChange({ trafficDensity: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-peds')?.addEventListener('input', (e) => {
      this.cb.onSettingsChange({ pedestrianDensity: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#unit-kmh')?.addEventListener('click', () => this.cb.onSettingsChange({ units: 'kmh' }));
    this.root.querySelector('#unit-mph')?.addEventListener('click', () => this.cb.onSettingsChange({ units: 'mph' }));
    this.root.querySelector('#tx-auto')?.addEventListener('click', () => this.cb.onSettingsChange({ transmission: 'auto' }));
    this.root.querySelector('#tx-manual')?.addEventListener('click', () => this.cb.onSettingsChange({ transmission: 'manual' }));
    this.root.querySelector('#set-tcs')?.addEventListener('change', (e) => {
      this.cb.onSettingsChange({ tcs: (e.target as HTMLInputElement).checked });
    });
    this.root.querySelector('#set-abs')?.addEventListener('change', (e) => {
      this.cb.onSettingsChange({ abs: (e.target as HTMLInputElement).checked });
    });
    this.root.querySelector('#set-master')?.addEventListener('input', (e) => {
      this.cb.onSettingsChange({ masterVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-engine')?.addEventListener('input', (e) => {
      this.cb.onSettingsChange({ engineVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-ambient')?.addEventListener('input', (e) => {
      this.cb.onSettingsChange({ ambientVolume: parseFloat((e.target as HTMLInputElement).value) });
    });
    this.root.querySelector('#set-voice')?.addEventListener('change', (e) => {
      this.cb.onSettingsChange({ voiceEnabled: (e.target as HTMLInputElement).checked });
    });
    this.root.querySelector('#set-radio-on')?.addEventListener('change', () => {
      this.cb.onToggleRadio();
    });
    this.root.querySelector('#set-radio-vol')?.addEventListener('input', (e) => {
      this.cb.onRadioVolumeChange(parseFloat((e.target as HTMLInputElement).value));
    });

    // Teleport buttons
    const tpRow = this.root.querySelector('#teleport-chips')!;
    for (const spot of TELEPORT_SPOTS) {
      const b = document.createElement('button');
      b.className = 'chip-btn';
      b.textContent = spot.label;
      b.addEventListener('click', () => {
        this.cb.onTeleport(spot.x, spot.z, spot.headingRad);
        this.cb.onTogglePause();
      });
      tpRow.appendChild(b);
    }
  }

  public syncSettingsUI(s: GameSettings): void {
    this.currentSettings = { ...s };
    this.root.querySelectorAll('#title-quality button, #quality-chips button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.q === s.quality);
    });
    this.root.querySelectorAll('#weather-chips button').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.weather === s.weather);
    });
    (this.root.querySelector('#set-time') as HTMLInputElement).value = String(s.timeOfDay);
    (this.root.querySelector('#set-auto-time') as HTMLInputElement).checked = s.autoTimeCycle;
    (this.root.querySelector('#set-shadows') as HTMLInputElement).checked = s.shadows;
    (this.root.querySelector('#set-traffic') as HTMLInputElement).value = String(s.trafficDensity);
    (this.root.querySelector('#set-peds') as HTMLInputElement).value = String(s.pedestrianDensity);
    (this.root.querySelector('#set-tcs') as HTMLInputElement).checked = s.tcs;
    (this.root.querySelector('#set-abs') as HTMLInputElement).checked = s.abs;
    (this.root.querySelector('#set-master') as HTMLInputElement).value = String(s.masterVolume);
    (this.root.querySelector('#set-engine') as HTMLInputElement).value = String(s.engineVolume);
    (this.root.querySelector('#set-ambient') as HTMLInputElement).value = String(s.ambientVolume);
    (this.root.querySelector('#set-voice') as HTMLInputElement).checked = s.voiceEnabled;
    this.root.querySelector('#unit-kmh')?.classList.toggle('active', s.units === 'kmh');
    this.root.querySelector('#unit-mph')?.classList.toggle('active', s.units === 'mph');
    this.root.querySelector('#tx-auto')?.classList.toggle('active', s.transmission === 'auto');
    this.root.querySelector('#tx-manual')?.classList.toggle('active', s.transmission === 'manual');
  }

  /**
   * Bakes a crisp, pixel-accurate, hillshaded topographic relief map directly from
   * the live 3D world's getGroundHeight(), shoreline SDF, and Inland Salt Lake!
   * Cached once in an offscreen canvas for buttery 60 FPS rendering on both maps.
   */
  private bakeTopographicMap(): HTMLCanvasElement {
    const w = 384;
    const h = 500;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const { minX, maxX, minZ, maxZ } = this.topoBounds;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;

    for (let py = 0; py < h; py++) {
      const wz = minZ + (py / (h - 1)) * spanZ;
      for (let px = 0; px < w; px++) {
        const wx = minX + (px / (w - 1)) * spanX;
        const idx = (py * w + px) * 4;

        const sd = getIslandSignedDist(wx, wz);
        const y = getGroundHeight(wx, wz);
        const lakeD = isInInlandLake(wx, wz);

        let r = 10, g = 42, b = 70;

        if (y < -0.35 || lakeD < -0.02) {
          // Ocean bathymetry & turquoise coastal shelf
          const depth = Math.max(0, Math.min(1, lakeD < 0 ? (-lakeD) * 2.2 : sd / 160));
          r = 12 + (1 - depth) * 26;
          g = 46 + (1 - depth) * 86;
          b = 78 + (1 - depth) * 76;
          // Crisp surf edge contour line
          if ((sd > -8 && sd < 6) || (lakeD > -0.06 && lakeD < 0.01)) {
            r = 195; g = 224; b = 236;
          }
        } else {
          // Directional NW sun hillshade from real terrain elevation gradient!
          const hx = getGroundHeight(wx + 12, wz) - getGroundHeight(wx - 12, wz);
          const hz = getGroundHeight(wx, wz + 12) - getGroundHeight(wx, wz - 12);
          const shade = Math.max(0.55, Math.min(1.28, 0.94 - (hx * 0.045 + hz * 0.045)));

          if (sd > -58 || (lakeD < 0.2 && lakeD >= -0.02)) {
            r = 216; g = 198; b = 152; // Beach sand
          } else if (wz > 370 && wz < 1030 && wx > -510 && wx < 420) {
            r = 88; g = 94; b = 104; // Urban Downtown Basin
          } else if (wz > -410 && wz < -90 && wx > -60 && wx < 580) {
            r = 198; g = 172; b = 122; // Arid Desert Floor
          } else if (y > 95) {
            const t = Math.min(1, (y - 95) / 65);
            r = 96 + t * 44; g = 96 + t * 42; b = 102 + t * 42; // Granite alpine peak
          } else if (y > 32) {
            const t = Math.min(1, (y - 32) / 58);
            r = 78 + t * 20; g = 104 - t * 8; b = 62 + t * 34; // Foothill scrub/rock
          } else {
            r = 68; g = 102; b = 56; // Lush chaparral plains
          }

          r *= shade;
          g *= shade;
          b *= shade;
        }

        data[idx] = Math.max(0, Math.min(255, r));
        data[idx + 1] = Math.max(0, Math.min(255, g));
        data[idx + 2] = Math.max(0, Math.min(255, b));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Upscale to 768x1000 & bake ALL 171 dark-outlined roads + pier ONCE onto cached texture!
    // Cuts 342 canvas stroke() calls per frame down to 1 single drawImage() (~95% faster!)
    const hi = document.createElement('canvas');
    hi.width = 768;
    hi.height = 1000;
    const hctx = hi.getContext('2d')!;
    hctx.imageSmoothingEnabled = true;
    hctx.drawImage(c, 0, 0, hi.width, hi.height);

    const sx = hi.width / spanX;
    const sz = hi.height / spanZ;
    const toPx = (wx: number, wz: number): [number, number] => [
      (wx - minX) * sx,
      (wz - minZ) * sz,
    ];
    const avgScale = (sx + sz) * 0.5;
    hctx.lineCap = 'round';
    for (const r of ROADS) {
      const [x1, y1] = toPx(r.x1, r.z1);
      const [x2, y2] = toPx(r.x2, r.z2);
      const baseW = (r.id === 'airport_runway_main' ? 44 : r.width) * avgScale;
      hctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
      hctx.lineWidth = baseW + 2.2;
      hctx.beginPath();
      hctx.moveTo(x1, y1);
      hctx.lineTo(x2, y2);
      hctx.stroke();

      hctx.strokeStyle = 'rgba(224, 228, 234, 0.92)';
      hctx.lineWidth = Math.max(1.6, baseW * 0.85);
      hctx.beginPath();
      hctx.moveTo(x1, y1);
      hctx.lineTo(x2, y2);
      hctx.stroke();
    }

    // West Beach Pier baked onto map
    hctx.strokeStyle = '#c89b6e';
    hctx.lineWidth = Math.max(3, 22 * avgScale);
    const [p1x, p1y] = toPx(-740, 680);
    const [p2x, p2y] = toPx(-955, 680);
    hctx.beginPath();
    hctx.moveTo(p1x, p1y);
    hctx.lineTo(p2x, p2y);
    hctx.stroke();

    return hi;
  }

  public setTouchControls(enabled: boolean): void {
    this.touchEnabled = enabled;
    const cb = this.root.querySelector('#set-touch') as HTMLInputElement | null;
    if (cb) cb.checked = enabled;
    this.root.querySelector('#btn-touch')?.classList.toggle('active', enabled);
    this.hudEl.classList.toggle('touch-active', enabled);
    this.touchControlsEl.classList.toggle('visible', enabled && !this.hudEl.classList.contains('hidden'));
  }

  public setMode(mode: 'title' | 'playing' | 'paused' | 'photo' | 'map'): void {
    this.titleEl.classList.toggle('hidden', mode !== 'title');
    this.hudEl.classList.toggle('hidden', mode !== 'playing');
    this.pauseModalEl.classList.toggle('visible', mode === 'paused');
    this.photoBarEl.classList.toggle('visible', mode === 'photo');
    this.fullMapOverlayEl.classList.toggle('visible', mode === 'map');
    this.touchControlsEl.classList.toggle('visible', mode === 'playing' && this.touchEnabled);
    if (mode === 'map') {
      // Center cleanly on the full island overview when opened (no weird offset bug!)
      this.mapPanX = 0;
      this.mapPanZ = 0;
      this.mapZoom = 1.0;
      this.resizeFullMapCanvas();
    }
  }

  private resizeFullMapCanvas(): void {
    const parent = this.fsMapCanvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = parent.clientWidth || window.innerWidth;
    const h = parent.clientHeight || window.innerHeight - 64;
    this.fsMapCanvas.width = Math.max(1, Math.round(w * dpr));
    this.fsMapCanvas.height = Math.max(1, Math.round(h * dpr));
    this.fsMapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private getFullMapScale(w: number, h: number): number {
    return Math.min(w / 2400, h / 3100) * this.mapZoom;
  }

  private loadExplored(): void {
    try {
      const raw = localStorage.getItem('solaria_explored');
      if (raw) this.exploredCells = new Set(JSON.parse(raw));
    } catch {
      // ignore
    }
  }

  private recordExplored(x: number, z: number): void {
    const cx = Math.round(x / 65);
    const cz = Math.round(z / 65);
    const key = `${cx},${cz}`;
    if (!this.exploredCells.has(key)) {
      this.exploredCells.add(key);
      if (this.exploredCells.size % 5 === 0) {
        try {
          localStorage.setItem('solaria_explored', JSON.stringify(Array.from(this.exploredCells)));
        } catch {
          // ignore
        }
      }
    }
  }

  public setSpeedoVisible(visible: boolean): void {
    const el = this.root.querySelector('.speedo-card') as HTMLElement | null;
    if (el) el.style.display = visible ? '' : 'none';
  }

  public setRadioActive(on: boolean): void {
    this.root.querySelector('#btn-radio')?.classList.toggle('active', on);
    const cb = this.root.querySelector('#set-radio-on') as HTMLInputElement | null;
    if (cb) cb.checked = on;
  }

  public showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('visible');
    this.toastTimer = 2.6;
  }

  public setNearbyNPC(npc: NPCProfile | null): void {
    if (npc && !this.activeNPC) {
      this.npcPromptEl.classList.add('visible');
      this.root.querySelector('#npc-prompt-label')!.textContent = `Talk to ${npc.name} (${npc.role})`;
    } else {
      this.npcPromptEl.classList.remove('visible');
    }
  }

  public openDialogue(npc: NPCProfile, nodeId: string, ctx: DialogueContext): string {
    this.activeNPC = npc;
    const node = npc.nodes[nodeId] || npc.nodes[npc.greetingNodeId];
    const text = typeof node.text === 'function' ? node.text(ctx) : node.text;
    this.dialogueSpeakerEl.textContent = `${node.speaker} — ${npc.role}`;
    this.dialogueTextEl.textContent = text;
    this.dialogueChoicesEl.innerHTML = '';

    for (const c of node.choices) {
      const btn = document.createElement('button');
      btn.className = 'dialogue-choice';
      btn.textContent = c.label;
      btn.addEventListener('click', () => this.cb.onNPCChoice(npc, c));
      this.dialogueChoicesEl.appendChild(btn);
    }

    this.dialoguePanelEl.classList.add('visible');
    this.npcPromptEl.classList.remove('visible');
    return text;
  }

  public closeDialogue(): void {
    this.activeNPC = null;
    this.dialoguePanelEl.classList.remove('visible');
  }

  public isDialogueOpen(): boolean {
    return this.activeNPC !== null;
  }

  public update(
    dt: number,
    t: CarTelemetry,
    settings: GameSettings,
    cameraMode: CameraMode,
    fps: number,
    traffic: TrafficDot[],
    race: ActiveRaceState | null,
    nextCheckpoint: { x: number; z: number } | null
  ): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('visible');
    }

    // Cockpit rain glass overlay
    this.rainOverlayEl.classList.toggle(
      'active',
      cameraMode === 'cockpit' && settings.weather === 'rain'
    );

    // Top-left metadata
    this.districtEl.textContent = getDistrictLabel(getDistrict(t.x, t.z));
    const hrs = Math.floor(settings.timeOfDay) % 24;
    const mins = Math.floor((settings.timeOfDay - Math.floor(settings.timeOfDay)) * 60);
    this.clockEl.textContent = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
    this.weatherEl.textContent = settings.weather.toUpperCase();
    this.fpsEl.textContent = `${Math.round(fps)} FPS`;

    // Speedometer & gear
    const dispSpeed = settings.units === 'mph' ? t.speedKmh * 0.621371 : t.speedKmh;
    this.speedEl.textContent = String(Math.round(dispSpeed));
    this.unitEl.textContent = settings.units === 'mph' ? 'MPH' : 'KM/H';
    this.gearEl.textContent = t.gear === -1 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);

    const rpmNorm = Math.max(0, Math.min(1, t.rpm / t.redline));
    this.rpmFillEl.style.width = `${(rpmNorm * 100).toFixed(1)}%`;
    this.kersFillEl.style.width = `${(t.kersCharge * 100).toFixed(1)}%`;
    this.kersLabelEl.textContent = t.boostActive ? 'BOOST!' : 'SPECIAL';
    const gtaSpec = this.root.querySelector('#gta-special') as HTMLElement | null;
    if (gtaSpec) gtaSpec.style.width = `${(t.kersCharge * 100).toFixed(1)}%`;

    for (let i = 0; i < this.shiftLeds.length; i++) {
      const active = rpmNorm >= 0.64 + i * 0.06;
      this.shiftLeds[i].style.background = active
        ? i >= 4
          ? '#ff2a3c'
          : i >= 2
          ? '#f4c400'
          : '#22ff66'
        : 'rgba(255,255,255,0.14)';
    }

    // Fade controls hint while speeding
    this.controlsStripEl.classList.toggle('faded', t.speedKmh > 25);

    // Lights button highlight
    this.root.querySelector('#btn-lights')?.classList.toggle('active', t.headlightsOn);

    // Update CarX Street-style circular analog tachometer & digital LCD readout when mobile UI is active
    if (this.touchEnabled) {
      const needle = this.root.querySelector('#mg-needle');
      if (needle) {
        const deg = -128 + rpmNorm * 256;
        needle.setAttribute('transform', `rotate(${deg.toFixed(1)} 80 80)`);
      }
      const arc = this.root.querySelector('#mg-nitro-arc');
      const halo = this.root.querySelector('#mg-nitro-halo');
      if (arc || halo) {
        const total = 300;
        const offset = total * (1 - Math.max(0, Math.min(1, t.kersCharge)));
        arc?.setAttribute('stroke-dashoffset', offset.toFixed(1));
        halo?.setAttribute('stroke-dashoffset', offset.toFixed(1));
      }
      const mgGear = this.root.querySelector('#mg-gear');
      const mgSpeed = this.root.querySelector('#mg-speed');
      const mgUnit = this.root.querySelector('#mg-unit');
      const mgTcs = this.root.querySelector('#mg-tcs');
      const mgLights = this.root.querySelector('#mg-lights');
      if (mgGear) mgGear.textContent = t.gear === -1 ? 'R' : t.gear === 0 ? 'N' : String(t.gear);
      if (mgSpeed) mgSpeed.textContent = String(Math.round(dispSpeed));
      if (mgUnit) mgUnit.textContent = settings.units === 'mph' ? 'MPH' : 'KM/H';
      if (mgTcs) mgTcs.classList.toggle('on', settings.tcs);
      if (mgLights) mgLights.classList.toggle('on', t.headlightsOn);
    }

    // Active race readout
    this.raceBadgeEl.classList.toggle('visible', race !== null);
    if (race) {
      this.raceNameEl.textContent = `${race.courseName} — ${race.checkpointIndex}/${race.totalCheckpoints}`;
      this.raceTimeEl.textContent = `${race.elapsedSec.toFixed(1)}s`;
    }

    this.pulseTime += dt;
    this.lastExploredRecord += dt;
    if (this.lastExploredRecord > 0.35) {
      this.lastExploredRecord = 0;
      this.recordExplored(t.x, t.z);
    }

    this.lastTelemetry = t;
    this.drawMinimap(t, traffic, nextCheckpoint);
    if (this.pauseModalEl.classList.contains('visible')) {
      this.drawFullCityMap(t);
    }
    if (this.fullMapOverlayEl.classList.contains('visible')) {
      this.drawInteractiveFullMap(t, traffic, nextCheckpoint);
    }
  }

  public initMultiplayerProfile(name: string, color: string, customServer: string, inviteRoom: string | null): void {
    const nameEl = this.root.querySelector('#mp-name-input') as HTMLInputElement | null;
    if (nameEl) nameEl.value = name;
    this.mpSelectedColor = color;
    this.root.querySelectorAll('#mp-swatches .mp-swatch').forEach((s) => {
      s.classList.toggle('active', (s as HTMLElement).dataset.color === color);
    });
    const srvEl = this.root.querySelector('#mp-custom-server') as HTMLInputElement | null;
    if (srvEl) srvEl.value = customServer;
    const roomEl = this.root.querySelector('#mp-room-input') as HTMLInputElement | null;
    if (roomEl && inviteRoom) roomEl.value = inviteRoom;

    const banner = this.root.querySelector('#invite-banner') as HTMLElement | null;
    if (banner && inviteRoom) {
      banner.style.display = 'block';
      banner.textContent = `Invite link detected — Click Drive or Online to join Room "${inviteRoom.toUpperCase()}"`;
    }
    this.refreshInviteLinkUI();
  }

  public setMultiplayerModalVisible(visible: boolean): void {
    this.mpModalEl.classList.toggle('visible', visible);
    if (visible) {
      this.refreshInviteLinkUI();
      this.refreshServerListUI();
    }
  }

  public isMultiplayerModalOpen(): boolean {
    return this.mpModalEl.classList.contains('visible');
  }

  public isChatInputOpen(): boolean {
    return this.mpChatOpen;
  }

  public setChatInputOpen(open: boolean): void {
    this.mpChatOpen = open;
    this.mpChatBarEl.classList.toggle('visible', open);
    if (open) {
      setTimeout(() => this.mpChatInputEl.focus(), 10);
    } else {
      this.mpChatInputEl.blur();
    }
  }

  public updateMultiplayerStatus(st: MultiplayerStatus): void {
    this.mpStatus = st;
    const line = this.root.querySelector('#mp-status-line') as HTMLElement | null;
    const disc = this.root.querySelector('#mp-disconnect-btn') as HTMLElement | null;
    const btn = this.root.querySelector('#btn-mp') as HTMLElement | null;

    if (line) {
      if (st.state === 'online') {
        const ping = st.pingMs !== null ? ` • ${st.pingMs} ms` : '';
        line.innerHTML = `<span class="mp-dot online"></span>Online • <b>${st.serverLabel}</b> • ${st.playerCount} ${st.playerCount === 1 ? 'Player' : 'Players'}${ping}`;
      } else if (st.state === 'connecting') {
        line.innerHTML = `<span class="mp-dot connecting"></span>Connecting to ${st.serverUrl}...`;
      } else if (st.state === 'error') {
        line.innerHTML = `<span class="mp-dot error"></span>${st.error || 'Server unreachable'}`;
      } else {
        line.textContent = 'Offline • Playing Single-Player';
      }
    }
    if (disc) disc.style.display = st.state === 'online' || st.state === 'connecting' ? '' : 'none';
    if (btn) btn.classList.toggle('active', st.state === 'online');
    this.mpBtnBadgeEl.textContent = st.state === 'online' ? String(st.playerCount) : '';
    this.mpBtnBadgeEl.classList.toggle('visible', st.state === 'online');
    this.refreshInviteLinkUI();
  }

  public setRemotePlayerDots(dots: RemotePlayerDot[]): void {
    this.mpRemoteDots = dots;
  }

  public pushChatMessage(msg: ChatMessage): void {
    // 1. Append to modal chat log
    const log = this.root.querySelector('#mp-modal-chat-log') as HTMLElement | null;
    if (log) {
      const row = document.createElement('div');
      row.className = `mp-chat-msg${msg.system ? ' system' : ''}`;
      if (msg.system) {
        row.textContent = msg.text;
      } else {
        const nameSpan = document.createElement('span');
        nameSpan.className = 'mp-chat-name';
        nameSpan.style.color = msg.color;
        nameSpan.textContent = `${msg.name}: `;
        row.appendChild(nameSpan);
        row.appendChild(document.createTextNode(msg.text));
      }
      log.appendChild(row);
      while (log.children.length > 50) log.removeChild(log.firstChild!);
      log.scrollTop = log.scrollHeight;
    }

    // 2. Append transient floating HUD line
    const toastRow = document.createElement('div');
    toastRow.className = `mp-feed-line${msg.system ? ' system' : ''}`;
    if (msg.system) {
      toastRow.textContent = msg.text;
    } else {
      const ns = document.createElement('b');
      ns.style.color = msg.color;
      ns.textContent = `${msg.name}: `;
      toastRow.appendChild(ns);
      toastRow.appendChild(document.createTextNode(msg.text));
    }
    this.mpChatFeedEl.appendChild(toastRow);
    while (this.mpChatFeedEl.children.length > 5) this.mpChatFeedEl.removeChild(this.mpChatFeedEl.firstChild!);
    setTimeout(() => toastRow.classList.add('fade'), 7500);
    setTimeout(() => toastRow.remove(), 8400);
  }

  private refreshInviteLinkUI(): void {
    const input = this.root.querySelector('#mp-invite-link') as HTMLInputElement | null;
    const roomInput = this.root.querySelector('#mp-room-input') as HTMLInputElement | null;
    const targetRoom = roomInput?.value.trim() || this.mpStatus.room || 'global';
    if (input) input.value = this.cb.onMpGetInviteLink(targetRoom);

    const note = this.root.querySelector('#mp-lan-note') as HTMLElement | null;
    if (note) {
      const isLocal =
        typeof window !== 'undefined' &&
        (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost');
      if (isLocal && this.mpStatus.lanUrls.length > 0) {
        note.textContent = `Same Wi-Fi friends can join using this LAN link (${this.mpStatus.lanUrls[0]}). For players over the internet, deploy or tunnel port 4173 and paste that URL in Custom Server URL.`;
      } else if (isLocal) {
        note.textContent = 'Currently on localhost (127.0.0.1). Start the multiplayer server ("npm start") to expose your Wi-Fi link, or host online to play with anyone over the internet.';
      } else {
        note.textContent = 'Share this link with anyone — opening it joins this exact server and room automatically.';
      }
    }
  }

  private async refreshServerListUI(): Promise<void> {
    const listEl = this.root.querySelector('#mp-server-list') as HTMLElement | null;
    if (!listEl) return;
    listEl.innerHTML = '<div class="mp-empty">Checking live servers...</div>';
    const res = await this.cb.onMpRefreshServers();
    listEl.innerHTML = '';

    if (!res.reachable) {
      const warn = document.createElement('div');
      warn.className = 'mp-empty mp-warn';
      warn.textContent = 'No live multiplayer server detected at this URL yet. Start with "npm start" or enter a hosted wss:// URL below.';
      listEl.appendChild(warn);
    }

    for (const s of res.servers) {
      const row = document.createElement('div');
      const isCurrent = this.mpStatus.state === 'online' && this.mpStatus.room === s.id;
      row.className = `mp-server-row${isCurrent ? ' current' : ''}`;
      row.innerHTML = `
        <div class="mp-server-info">
          <div class="mp-server-name">${s.label}${s.isCustom ? ' <span class="mp-tag">ROOM</span>' : ''}</div>
          <div class="mp-server-desc">${s.description}</div>
        </div>
        <div class="mp-server-right">
          <span class="mp-player-count">${s.players} online</span>
          <button class="chip-btn${isCurrent ? '' : ' active'}">${isCurrent ? 'Joined' : 'Join'}</button>
        </div>
      `;
      row.querySelector('button')?.addEventListener('click', () => {
        this.applyProfileFromUI();
        this.cb.onMpJoinRoom(s.id);
        this.setMultiplayerModalVisible(false);
      });
      listEl.appendChild(row);
    }
    this.refreshInviteLinkUI();
  }

  private applyProfileFromUI(): void {
    const nameEl = this.root.querySelector('#mp-name-input') as HTMLInputElement | null;
    this.cb.onMpProfileChange(nameEl?.value || 'Driver', this.mpSelectedColor);
  }

  private wireMultiplayerUI(): void {
    const swatchWrap = this.root.querySelector('#mp-swatches')!;
    for (const c of PAINT_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mp-swatch';
      btn.dataset.color = c.hex;
      btn.title = c.name;
      btn.style.background = c.hex;
      btn.addEventListener('click', () => {
        this.mpSelectedColor = c.hex;
        swatchWrap.querySelectorAll('.mp-swatch').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        this.applyProfileFromUI();
      });
      swatchWrap.appendChild(btn);
    }

    this.root.querySelector('#mp-close-btn')?.addEventListener('click', () => this.setMultiplayerModalVisible(false));
    this.root.querySelector('#mp-disconnect-btn')?.addEventListener('click', () => this.cb.onMpDisconnect());
    this.root.querySelector('#mp-refresh-btn')?.addEventListener('click', () => this.refreshServerListUI());
    this.root.querySelector('#mp-name-input')?.addEventListener('change', () => this.applyProfileFromUI());
    this.root.querySelector('#mp-room-input')?.addEventListener('input', () => this.refreshInviteLinkUI());
    this.root.querySelector('#mp-random-room')?.addEventListener('click', () => {
      const code = `bay-${Math.floor(100 + Math.random() * 899)}`;
      (this.root.querySelector('#mp-room-input') as HTMLInputElement).value = code;
      this.refreshInviteLinkUI();
    });
    this.root.querySelector('#mp-join-room')?.addEventListener('click', () => {
      this.applyProfileFromUI();
      const raw = (this.root.querySelector('#mp-room-input') as HTMLInputElement).value.trim() || 'global';
      this.cb.onMpJoinRoom(raw);
      this.setMultiplayerModalVisible(false);
    });
    this.root.querySelector('#mp-copy-link')?.addEventListener('click', async () => {
      const link = (this.root.querySelector('#mp-invite-link') as HTMLInputElement).value;
      try {
        await navigator.clipboard.writeText(link);
        this.showToast('Invite link copied!');
      } catch {
        const inp = this.root.querySelector('#mp-invite-link') as HTMLInputElement;
        inp.select();
        document.execCommand('copy');
        this.showToast('Invite link copied!');
      }
    });
    this.root.querySelector('#mp-apply-server')?.addEventListener('click', () => {
      const url = (this.root.querySelector('#mp-custom-server') as HTMLInputElement).value.trim();
      this.cb.onMpCustomServerChange(url);
      this.refreshServerListUI();
      this.showToast(url ? 'Custom server saved' : 'Using default server');
    });

    const sendModalChat = () => {
      const inp = this.root.querySelector('#mp-modal-chat-input') as HTMLInputElement;
      if (inp.value.trim()) {
        this.cb.onMpSendChat(inp.value);
        inp.value = '';
      }
    };
    this.root.querySelector('#mp-modal-chat-send')?.addEventListener('click', sendModalChat);
    this.root.querySelector('#mp-modal-chat-input')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') sendModalChat();
    });

    const sendHudChat = () => {
      if (this.mpChatInputEl.value.trim()) {
        this.cb.onMpSendChat(this.mpChatInputEl.value);
        this.mpChatInputEl.value = '';
      }
      this.setChatInputOpen(false);
    };
    this.root.querySelector('#mp-chat-send')?.addEventListener('click', sendHudChat);
    this.mpChatInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendHudChat();
      if (e.key === 'Escape') this.setChatInputOpen(false);
    });
  }

  private drawInteractiveFullMap(
    t: CarTelemetry,
    traffic: TrafficDot[],
    nextCheckpoint: { x: number; z: number } | null
  ): void {
    const parent = this.fsMapCanvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth || window.innerWidth;
    const h = parent.clientHeight || window.innerHeight - 64;
    if (Math.abs(this.fsMapCanvas.clientWidth - w) > 2) this.resizeFullMapCanvas();

    const ctx = this.fsMapCtx;
    const scale = this.getFullMapScale(w, h);
    const toPx = (wx: number, wz: number): [number, number] => [
      w * 0.5 + (wx - this.mapPanX) * scale,
      h * 0.5 + (wz - this.mapPanZ) * scale,
    ];

    // Deep coastal ocean background
    ctx.fillStyle = '#0a2a46';
    ctx.fillRect(0, 0, w, h);

    // Draw real pixel-accurate hillshaded topographic island map!
    const { minX, maxX, minZ, maxZ } = this.topoBounds;
    const [tx0, ty0] = toPx(minX, minZ);
    const [tx1, ty1] = toPx(maxX, maxZ);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.topoMapCanvas, tx0, ty0, tx1 - tx0, ty1 - ty0);

    // Explored area subtle cyan discovery dots!
    ctx.fillStyle = 'rgba(45, 226, 230, 0.28)';
    for (const key of this.exploredCells) {
      const [cx, cz] = key.split(',').map(Number);
      const [ex, ey] = toPx(cx * 65, cz * 65);
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(3, 38 * scale), 0, Math.PI * 2);
      ctx.fill();
    }

    // Roads & pier are pre-baked onto topoMapCanvas!

    // Region Labels
    ctx.font = `bold ${Math.max(10, Math.min(14, 11 * Math.sqrt(this.mapZoom)))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    const labels: Array<[string, number, number]> = [
      ['MT. SOLARIA PEAK', -115, -900],
      ['NORTH CAPE', -120, -1290],
      ['SALT LAKE', 50, -495],
      ['DESERT AIRSTRIP', 405, -170],
      ['DOWNTOWN BASIN', -100, 680],
      ['WEST PIER', -850, 610],
      ['INTL. AIRPORT', -440, 1180],
      ['SOUTH HARBOR', 130, 1180],
    ];
    for (const [text, wx, wz] of labels) {
      const [tx, ty] = toPx(wx, wz);
      const tw = ctx.measureText(text).width + 10;
      ctx.fillStyle = 'rgba(8, 15, 26, 0.72)';
      ctx.fillRect(tx - tw * 0.5, ty - 11, tw, 15);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fillText(text, tx, ty);
    }

    // Traffic dots
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    for (const car of traffic) {
      const [tx, ty] = toPx(car.x, car.z);
      ctx.beginPath();
      ctx.arc(tx, ty, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // NPC Markers
    for (const npc of NPCS) {
      const [nx, ny] = toPx(npc.x, npc.z);
      ctx.fillStyle = npc.accentColor;
      ctx.beginPath();
      ctx.arc(nx, ny, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Mission Checkpoint Marker
    if (nextCheckpoint) {
      const [rx, ry] = toPx(nextCheckpoint.x, nextCheckpoint.z);
      const pulse = 7 + Math.sin(this.pulseTime * 5) * 3;
      ctx.strokeStyle = '#2de2e6';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(rx, ry, pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // GPS Waypoint marker & direct route line!
    if (this.waypoint) {
      const [wx, wy] = toPx(this.waypoint.x, this.waypoint.z);
      const [px, py] = toPx(t.x, t.z);
      ctx.strokeStyle = 'rgba(255, 94, 168, 0.78)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.setLineDash([]);

      const wpPulse = 7 + Math.sin(this.pulseTime * 5) * 2.5;
      ctx.fillStyle = '#ff5ea8';
      ctx.beginPath();
      ctx.moveTo(wx, wy - wpPulse);
      ctx.lineTo(wx + wpPulse, wy);
      ctx.lineTo(wx, wy + wpPulse);
      ctx.lineTo(wx - wpPulse, wy);
      ctx.closePath();
      ctx.fill();
    }

    // Remote Multiplayer Players (colored chevrons + name pills!)
    for (const rp of this.mpRemoteDots) {
      const [rx, ry] = toPx(rp.x, rp.z);
      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(-rp.headingRad + Math.PI);
      ctx.fillStyle = rp.color || '#2de2e6';
      ctx.strokeStyle = '#08121e';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(6.5, 7);
      ctx.lineTo(0, 3.5);
      ctx.lineTo(-6.5, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(8,15,26,0.82)';
      const nw = ctx.measureText(rp.name).width + 8;
      ctx.fillRect(rx - nw * 0.5, ry - 22, nw, 13);
      ctx.fillStyle = rp.color || '#ffffff';
      ctx.fillText(rp.name, rx, ry - 12.5);
    }

    // Live player Ferrari chevron
    const [ux, uy] = toPx(t.x, t.z);
    ctx.save();
    ctx.translate(ux, uy);
    ctx.rotate(-t.headingRad + Math.PI);
    ctx.fillStyle = '#f4c400';
    ctx.strokeStyle = '#08121e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawFullCityMap(t: CarTelemetry): void {
    const ctx = this.fullMapCtx;
    const w = this.fullMapCanvas.width;
    const h = this.fullMapCanvas.height;
    ctx.fillStyle = '#0a2a46';
    ctx.fillRect(0, 0, w, h);

    // Draw real hillshaded topographic relief map matching exact island aspect ratio
    ctx.drawImage(this.topoMapCanvas, 0, 0, w, h);

    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx - this.topoBounds.minX) / (this.topoBounds.maxX - this.topoBounds.minX)) * w,
      ((wz - this.topoBounds.minZ) / (this.topoBounds.maxZ - this.topoBounds.minZ)) * h,
    ];

    // Roads & pier are pre-baked onto topoMapCanvas!

    // Shared GPS Waypoint marker on Pause overview map too!
    if (this.waypoint) {
      const [wx, wy] = toPx(this.waypoint.x, this.waypoint.z);
      ctx.fillStyle = '#ff5ea8';
      ctx.beginPath();
      ctx.moveTo(wx, wy - 7);
      ctx.lineTo(wx + 7, wy);
      ctx.lineTo(wx, wy + 7);
      ctx.lineTo(wx - 7, wy);
      ctx.closePath();
      ctx.fill();
    }

    // Region labels with pill backing
    ctx.font = 'bold 9.5px system-ui, sans-serif';
    ctx.textAlign = 'center';
    const labels: Array<[string, number, number]> = [
      ['MT. SOLARIA PEAK', -115, -900],
      ['NORTH CAPE', -120, -1290],
      ['SALT LAKE', 50, -495],
      ['DESERT AIRSTRIP', 405, -170],
      ['DOWNTOWN', -100, 680],
      ['WEST PIER', -850, 600],
      ['AIRPORT', -440, 1180],
      ['HARBOR', 130, 1180],
    ];
    for (const [text, wx, wz] of labels) {
      const [tx, ty] = toPx(wx, wz);
      const tw = ctx.measureText(text).width + 6;
      ctx.fillStyle = 'rgba(8, 15, 26, 0.72)';
      ctx.fillRect(tx - tw * 0.5, ty - 9, tw, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fillText(text, tx, ty);
    }

    // NPC beacons
    for (const npc of NPCS) {
      const [nx, ny] = toPx(npc.x, npc.z);
      ctx.fillStyle = npc.accentColor;
      ctx.beginPath();
      ctx.arc(nx, ny, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Remote Multiplayer Players on pause overview map
    for (const rp of this.mpRemoteDots) {
      const [rx, ry] = toPx(rp.x, rp.z);
      ctx.fillStyle = rp.color || '#2de2e6';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rx, ry, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Player Ferrari arrow
    const [ux, uy] = toPx(t.x, t.z);
    ctx.save();
    ctx.translate(ux, uy);
    ctx.rotate(-t.headingRad + Math.PI);
    ctx.fillStyle = '#f4c400';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawMinimap(
    t: CarTelemetry,
    traffic: TrafficDot[],
    nextCheckpoint: { x: number; z: number } | null
  ): void {
    const ctx = this.minimapCtx;
    const w = 280;
    const h = 176;
    const cx = w * 0.5;
    const cy = h * 0.62; // Classic GTA V forward look-ahead positioning!

    // Smooth speed-dependent radar zoom
    const speedZoom = 1 / (1 + Math.max(0, t.speedKmh - 40) / 260);
    const scale = 0.22 + 0.16 * speedZoom;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0a253b';
    ctx.fillRect(0, 0, w, h);

    // Rotate entire world around player so heading always points straight UP (GTA V style!)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t.headingRad - Math.PI);
    ctx.scale(scale, scale);
    ctx.translate(-t.x, -t.z);

    // Real pixel-accurate hillshaded topographic island terrain!
    ctx.drawImage(
      this.topoMapCanvas,
      this.topoBounds.minX,
      this.topoBounds.minZ,
      this.topoBounds.maxX - this.topoBounds.minX,
      this.topoBounds.maxZ - this.topoBounds.minZ
    );

    // Roads & pier are pre-baked onto topoMapCanvas for ultra-fast 1-drawCall rendering!

    // Signature GTA V purple/magenta GPS route line!
    if (this.waypoint) {
      ctx.strokeStyle = '#c84dff';
      ctx.lineWidth = 16;
      ctx.beginPath();
      ctx.moveTo(t.x, t.z);
      ctx.lineTo(this.waypoint.x, this.waypoint.z);
      ctx.stroke();
    }

    // Traffic dots
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    for (const car of traffic) {
      ctx.beginPath();
      ctx.arc(car.x, car.z, 10, 0, Math.PI * 2);
      ctx.fill();
    }

    // NPC beacons
    for (const npc of NPCS) {
      ctx.fillStyle = npc.accentColor;
      ctx.beginPath();
      ctx.arc(npc.x, npc.z, 22, 0, Math.PI * 2);
      ctx.fill();
    }

    // Race checkpoint marker
    if (nextCheckpoint) {
      ctx.strokeStyle = '#ffd83d';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(nextCheckpoint.x, nextCheckpoint.z, 26 + Math.sin(this.pulseTime * 5) * 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Remote Multiplayer Players on GTA V Minimap
    for (const rp of this.mpRemoteDots) {
      ctx.save();
      ctx.translate(rp.x, rp.z);
      ctx.rotate(-rp.headingRad + Math.PI);
      ctx.fillStyle = rp.color || '#2de2e6';
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(0, -34);
      ctx.lineTo(24, 28);
      ctx.lineTo(0, 14);
      ctx.lineTo(-24, 28);
      ctx.closePath();
      ctx.stroke();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();

    // Subtle GTA V north badge pinned cleanly to top-center / compass edge
    const nAng = t.headingRad - Math.PI - Math.PI * 0.5;
    const nx = Math.max(16, Math.min(w - 16, cx + Math.cos(nAng) * 105));
    const ny = Math.max(14, Math.min(h - 14, cy + Math.sin(nAng) * 76));
    ctx.fillStyle = '#000000';
    ctx.fillRect(nx - 9, ny - 8, 18, 16);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 0.5);

    // Distance badge to GPS Waypoint
    if (this.waypoint) {
      const distM = Math.hypot(this.waypoint.x - t.x, this.waypoint.z - t.z);
      const distLabel = distM >= 1000 ? `${(distM / 1000).toFixed(1)} KM` : `${Math.round(distM)} M`;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.fillRect(8, h - 22, 56, 17);
      ctx.fillStyle = '#df80ff';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(distLabel, 36, h - 13);
    }

    // Iconic crisp GTA V WHITE player chevron with black outline!
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 11);
    ctx.lineTo(cx + 8, cy + 9);
    ctx.lineTo(cx, cy + 5);
    ctx.lineTo(cx - 8, cy + 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
