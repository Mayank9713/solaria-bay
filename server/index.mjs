import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 64 * 1024;
const BROADCAST_INTERVAL_MS = 50; // 20 Hz room snapshot broadcast

const PRESET_SERVERS = [
  { id: 'global', label: 'Global Cruise', description: 'Main open-world free roam server' },
  { id: 'downtown', label: 'Downtown Meet', description: 'Skyscraper car meet & street cruising' },
  { id: 'airport', label: 'Airport Drag Strip', description: '680m runway top-speed pulls' },
  { id: 'coastal', label: 'Coastal Ring Run', description: 'Full-island highway laps & sunset cruise' },
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
};

function getLanUrls() {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${PORT}`);
      }
    }
  }
  return urls;
}

function sanitizeRoomId(raw) {
  const clean = String(raw || 'global')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 28);
  return clean || 'global';
}

function sanitizeName(raw, fallback) {
  const clean = String(raw || '')
    .replace(/[\r\n\t<>]/g, '')
    .trim()
    .slice(0, 20);
  return clean || fallback;
}

function sanitizeColor(raw) {
  const str = String(raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(str) ? str : '#f7f4ed';
}

function getRoomLabel(roomId) {
  const preset = PRESET_SERVERS.find((s) => s.id === roomId);
  return preset ? preset.label : `Room ${roomId.toUpperCase()}`;
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendJson(client, obj) {
  if (!client || client.closed || client.socket.destroyed) return;
  try {
    const payload = Buffer.from(JSON.stringify(obj), 'utf8');
    client.socket.write(encodeWsFrame(0x1, payload));
  } catch {
    closeClient(client);
  }
}

/** @type {Map<string, Map<string, any>>} */
const rooms = new Map();
/** @type {Set<any>} */
const allClients = new Set();

function getRoomMap(roomId) {
  let map = rooms.get(roomId);
  if (!map) {
    map = new Map();
    rooms.set(roomId, map);
  }
  return map;
}

function broadcastRoom(roomId, obj, excludeId = null) {
  const map = rooms.get(roomId);
  if (!map) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const frame = encodeWsFrame(0x1, payload);
  for (const c of map.values()) {
    if (excludeId && c.id === excludeId) continue;
    if (c.closed || c.socket.destroyed) continue;
    try {
      c.socket.write(frame);
    } catch {
      closeClient(c);
    }
  }
}

function publicPlayerData(c) {
  return {
    id: c.id,
    name: c.name,
    color: c.color,
    x: c.state.x,
    y: c.state.y,
    z: c.state.z,
    vx: c.state.vx,
    vz: c.state.vz,
    headingRad: c.state.headingRad,
    pitchRad: c.state.pitchRad,
    rollRad: c.state.rollRad,
    steering: c.state.steering,
    speedKmh: c.state.speedKmh,
    headlightsOn: c.state.headlightsOn,
    brake: c.state.brake,
    onFoot: c.state.onFoot,
    anim: c.state.anim,
    carX: c.state.carX,
    carY: c.state.carY,
    carZ: c.state.carZ,
    carHeading: c.state.carHeading,
  };
}

function leaveCurrentRoom(client) {
  if (!client.room) return;
  const oldRoom = client.room;
  const map = rooms.get(oldRoom);
  if (map) {
    map.delete(client.id);
    if (map.size === 0) {
      rooms.delete(oldRoom);
    } else {
      broadcastRoom(oldRoom, {
        type: 'player_leave',
        id: client.id,
        name: client.name,
        playerCount: map.size,
      });
    }
  }
  client.room = null;
}

function closeClient(client) {
  if (client.closed) return;
  client.closed = true;
  allClients.delete(client);
  leaveCurrentRoom(client);
  try {
    if (!client.socket.destroyed) {
      client.socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
    }
  } catch {
    // ignore
  }
}

function handleMessage(client, msg) {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'ping') {
    sendJson(client, { type: 'pong', ts: Number(msg.ts) || Date.now() });
    return;
  }

  if (msg.type === 'join') {
    const roomId = sanitizeRoomId(msg.room);
    const name = sanitizeName(msg.name, `Driver ${client.id.slice(0, 4).toUpperCase()}`);
    const color = sanitizeColor(msg.color);

    leaveCurrentRoom(client);
    client.room = roomId;
    client.name = name;
    client.color = color;
    if (typeof msg.x === 'number' && Number.isFinite(msg.x)) {
      client.state.x = msg.x;
      client.state.y = Number.isFinite(msg.y) ? msg.y : 1;
      client.state.z = Number.isFinite(msg.z) ? msg.z : 740;
      client.state.headingRad = Number.isFinite(msg.headingRad) ? msg.headingRad : Math.PI;
    }

    const map = getRoomMap(roomId);
    map.set(client.id, client);

    const others = [];
    for (const other of map.values()) {
      if (other.id !== client.id) others.push(publicPlayerData(other));
    }

    sendJson(client, {
      type: 'welcome',
      id: client.id,
      room: roomId,
      serverLabel: getRoomLabel(roomId),
      players: others,
      playerCount: map.size,
      lanUrls: getLanUrls(),
    });

    broadcastRoom(
      roomId,
      {
        type: 'player_join',
        player: publicPlayerData(client),
        playerCount: map.size,
      },
      client.id
    );
    return;
  }

  if (msg.type === 'leave') {
    leaveCurrentRoom(client);
    return;
  }

  if (!client.room) return;

  if (msg.type === 'state') {
    const num = (v, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    client.state.x = num(msg.x, client.state.x);
    client.state.y = num(msg.y, client.state.y);
    client.state.z = num(msg.z, client.state.z);
    client.state.vx = num(msg.vx, 0);
    client.state.vz = num(msg.vz, 0);
    client.state.headingRad = num(msg.headingRad, 0);
    client.state.pitchRad = num(msg.pitchRad, 0);
    client.state.rollRad = num(msg.rollRad, 0);
    client.state.steering = Math.max(-1, Math.min(1, num(msg.steering, 0)));
    client.state.speedKmh = Math.max(0, Math.min(500, num(msg.speedKmh, 0)));
    client.state.headlightsOn = Boolean(msg.headlightsOn);
    client.state.brake = Math.max(0, Math.min(1, num(msg.brake, 0)));
    client.state.onFoot = Boolean(msg.onFoot);
    client.state.anim = msg.anim === 'run' || msg.anim === 'walk' ? msg.anim : 'idle';
    client.state.carX = num(msg.carX, client.state.x);
    client.state.carY = num(msg.carY, client.state.y);
    client.state.carZ = num(msg.carZ, client.state.z);
    client.state.carHeading = num(msg.carHeading, client.state.headingRad);
    client.dirty = true;
    return;
  }

  if (msg.type === 'profile') {
    client.name = sanitizeName(msg.name, client.name);
    client.color = sanitizeColor(msg.color);
    client.dirty = true;
    broadcastRoom(client.room, {
      type: 'player_profile',
      id: client.id,
      name: client.name,
      color: client.color,
    });
    return;
  }

  if (msg.type === 'horn') {
    broadcastRoom(client.room, { type: 'horn', id: client.id }, client.id);
    return;
  }

  if (msg.type === 'chat') {
    const text = String(msg.text || '')
      .replace(/[\r\n\t]/g, ' ')
      .trim()
      .slice(0, 140);
    if (!text) return;
    broadcastRoom(client.room, {
      type: 'chat',
      id: client.id,
      name: client.name,
      color: client.color,
      text,
      ts: Date.now(),
    });
  }
}

// Periodic 20 Hz snapshot broadcaster (only transmits dirty rooms!)
setInterval(() => {
  for (const [roomId, map] of rooms.entries()) {
    if (map.size < 2) {
      for (const c of map.values()) c.dirty = false;
      continue;
    }
    const updates = [];
    for (const c of map.values()) {
      if (c.dirty) {
        updates.push(publicPlayerData(c));
        c.dirty = false;
      }
    }
    if (updates.length > 0) {
      broadcastRoom(roomId, {
        type: 'snapshot',
        players: updates,
        playerCount: map.size,
      });
    }
  }
}, BROADCAST_INTERVAL_MS);

// Keepalive ping every 25s
setInterval(() => {
  const pingFrame = encodeWsFrame(0x9, Buffer.alloc(0));
  for (const c of allClients) {
    if (c.closed || c.socket.destroyed) {
      closeClient(c);
      continue;
    }
    try {
      c.socket.write(pingFrame);
    } catch {
      closeClient(c);
    }
  }
}, 25000);

function getServerListPayload() {
  const list = PRESET_SERVERS.map((s) => ({
    id: s.id,
    label: s.label,
    description: s.description,
    players: rooms.get(s.id)?.size || 0,
    isCustom: false,
  }));
  for (const [roomId, map] of rooms.entries()) {
    if (!PRESET_SERVERS.some((s) => s.id === roomId) && map.size > 0) {
      list.push({
        id: roomId,
        label: `Room ${roomId.toUpperCase()}`,
        description: 'Player-created room',
        players: map.size,
        isCustom: true,
      });
    }
  }
  return {
    servers: list,
    totalOnline: allClients.size,
    lanUrls: getLanUrls(),
    port: PORT,
  };
}

function serveStaticFile(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const resolved = path.resolve(DIST_DIR, `.${rel}`);
  if (!resolved.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  let target = resolved;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(404);
    res.end('Build not found. Run npm run build first.');
    return;
  }
  const stat = fs.statSync(target);
  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [startStr, endStr] = range.replace('bytes=', '').split('-');
    const start = startStr ? Math.max(0, Number(startStr)) : 0;
    const end = endStr ? Math.min(stat.size - 1, Number(endStr)) : stat.size - 1;
    if (start >= stat.size || end < start) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    fs.createReadStream(target, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  // CORS headers for cross-origin custom server browser queries
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === '/api/servers') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(getServerListPayload()));
    return;
  }

  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, online: allClients.size, rooms: rooms.size }));
    return;
  }

  serveStaticFile(req, res, url.pathname);
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key || typeof key !== 'string') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n')
  );
  socket.setNoDelay(true);

  const client = {
    id: crypto.randomBytes(6).toString('hex'),
    name: 'Driver',
    color: '#f7f4ed',
    room: null,
    socket,
    closed: false,
    dirty: false,
    state: {
      x: -100,
      y: 0.98,
      z: 740,
      vx: 0,
      vz: 0,
      headingRad: Math.PI,
      pitchRad: 0,
      rollRad: 0,
      steering: 0,
      speedKmh: 0,
      headlightsOn: false,
      brake: 0,
      onFoot: false,
      anim: 'idle',
      carX: -100,
      carY: 0.98,
      carZ: 740,
      carHeading: Math.PI,
    },
  };
  allClients.add(client);

  let buffer = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const b0 = buffer[0];
      const b1 = buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        const bigLen = buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          closeClient(client);
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        closeClient(client);
        return;
      }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + payloadLen) return;

      const mask = masked ? buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const raw = Buffer.from(buffer.subarray(offset, offset + payloadLen));
      buffer = buffer.subarray(offset + payloadLen);

      if (mask) {
        for (let i = 0; i < raw.length; i++) raw[i] ^= mask[i & 3];
      }

      if (opcode === 0x8) {
        closeClient(client);
        return;
      }
      if (opcode === 0x9) {
        try {
          socket.write(encodeWsFrame(0xa, raw));
        } catch {
          closeClient(client);
        }
        continue;
      }
      if (opcode === 0xa) continue;

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          if (opcode === 0x1) {
            try {
              handleMessage(client, JSON.parse(raw.toString('utf8')));
            } catch {
              // ignore malformed JSON
            }
          }
        } else {
          fragOpcode = opcode;
          fragChunks = [raw];
        }
      } else if (opcode === 0x0 && fragOpcode !== 0) {
        fragChunks.push(raw);
        if (fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = 0;
          fragChunks = [];
          if (op === 0x1 && full.length <= MAX_FRAME_BYTES) {
            try {
              handleMessage(client, JSON.parse(full.toString('utf8')));
            } catch {
              // ignore malformed JSON
            }
          }
        }
      }
    }
  });

  socket.on('error', () => closeClient(client));
  socket.on('close', () => closeClient(client));
});

server.listen(PORT, HOST, () => {
  const lan = getLanUrls();
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Solaria Bay Multiplayer Server RUNNING!');
  console.log(`  Local:  http://127.0.0.1:${PORT}`);
  for (const u of lan) {
    console.log(`  Wi-Fi:  ${u}`);
  }
  console.log(`  WS:     ws://127.0.0.1:${PORT}/ws`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
});
