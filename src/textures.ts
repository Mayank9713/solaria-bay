import * as THREE from 'three';

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  sandMap: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  carbonMap: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  brakeDiscMap: THREE.CanvasTexture;
  ferrariCrestMap: THREE.CanvasTexture;
  palmBarkMap: THREE.CanvasTexture;
  palmFrondMap: THREE.CanvasTexture;
  skyscraperGlass: THREE.CanvasTexture[];
  skyscraperEmissive: THREE.CanvasTexture[];
  artDecoFacade: THREE.CanvasTexture[];
  artDecoEmissive: THREE.CanvasTexture[];
  woodDeckMap: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  smokeMap: THREE.CanvasTexture;
  tireSidewallMap: THREE.CanvasTexture;
}

function setupTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

export function createProceduralTextures(): ProceduralTextureSet {
  const rand = seededRand(42026);

  // 1. Crisp Asphalt Road Texture (4-lane boulevard cross-section mapped V=along, U=across)
  const [asphC, asph] = createCanvas(512, 512);
  const [asphRC, asphR] = createCanvas(512, 512);
  asph.fillStyle = '#2d3138';
  asph.fillRect(0, 0, 512, 512);
  asphR.fillStyle = '#b8b8b8';
  asphR.fillRect(0, 0, 512, 512);

  // Aggregate stone speckle
  for (let i = 0; i < 18000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const v = 32 + Math.floor(rand() * 34);
    asph.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    asph.fillRect(x, y, rand() > 0.7 ? 2 : 1, rand() > 0.7 ? 2 : 1);
    const rv = 150 + Math.floor(rand() * 80);
    asphR.fillStyle = `rgb(${rv},${rv},${rv})`;
    asphR.fillRect(x, y, 2, 2);
  }

  // Tire wear tracks (slightly smoother & darker in lane centers)
  const trackXs = [78, 122, 185, 224, 288, 326, 390, 432];
  for (const tx of trackXs) {
    const g = asph.createLinearGradient(tx - 16, 0, tx + 16, 0);
    g.addColorStop(0, 'rgba(18,20,24,0)');
    g.addColorStop(0.5, 'rgba(14,16,20,0.28)');
    g.addColorStop(1, 'rgba(18,20,24,0)');
    asph.fillStyle = g;
    asph.fillRect(tx - 16, 0, 32, 512);

    const rg = asphR.createLinearGradient(tx - 14, 0, tx + 14, 0);
    rg.addColorStop(0, 'rgba(100,100,100,0)');
    rg.addColorStop(0.5, 'rgba(85,85,85,0.45)');
    rg.addColorStop(1, 'rgba(100,100,100,0)');
    asphR.fillStyle = rg;
    asphR.fillRect(tx - 14, 0, 28, 512);
  }

  // Shoulder gutters
  asph.fillStyle = 'rgba(200,194,180,0.12)';
  asph.fillRect(0, 0, 18, 512);
  asph.fillRect(494, 0, 18, 512);

  // Outer solid white edge lines
  asph.fillStyle = 'rgba(238,240,242,0.82)';
  asph.fillRect(26, 0, 7, 512);
  asph.fillRect(479, 0, 7, 512);

  // Center double yellow lines
  asph.fillStyle = 'rgba(240,192,62,0.92)';
  asph.fillRect(247, 0, 6, 512);
  asph.fillRect(259, 0, 6, 512);

  // Dashed white lane dividers
  asph.fillStyle = 'rgba(235,238,242,0.78)';
  for (let y = 0; y < 512; y += 128) {
    asph.fillRect(142, y + 18, 6, 58);
    asph.fillRect(364, y + 18, 6, 58);
  }

  const asphaltMap = setupTex(asphC, 1, 1, true);
  const asphaltRoughness = setupTex(asphRC, 1, 1, false);

  // 2. Sidewalk concrete paver texture
  const [swC, sw] = createCanvas(256, 256);
  sw.fillStyle = '#c8c3b8';
  sw.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) {
    const v = 175 + Math.floor(rand() * 35);
    sw.fillStyle = `rgba(${v},${v - 4},${v - 10},0.45)`;
    sw.fillRect(rand() * 256, rand() * 256, 2, 2);
  }
  sw.strokeStyle = 'rgba(110,105,96,0.45)';
  sw.lineWidth = 2;
  for (let p = 0; p <= 256; p += 64) {
    sw.beginPath();
    sw.moveTo(p, 0);
    sw.lineTo(p, 256);
    sw.stroke();
    sw.beginPath();
    sw.moveTo(0, p);
    sw.lineTo(256, p);
    sw.stroke();
  }
  const sidewalkMap = setupTex(swC, 20, 20, true);

  // 3. Organic Multi-Scale Terrain Surface Texture (blends seamlessly with biome vertex colors!)
  const [sandC, sand] = createCanvas(512, 512);
  sand.fillStyle = '#ece8df';
  sand.fillRect(0, 0, 512, 512);
  // Broad organic mottling patches (eliminates repetitive tiling look!)
  for (let i = 0; i < 65; i++) {
    const px = rand() * 512;
    const py = rand() * 512;
    const r = 28 + rand() * 68;
    const dark = rand() > 0.5;
    const g = sand.createRadialGradient(px, py, 2, px, py, r);
    g.addColorStop(0, dark ? 'rgba(165,158,142,0.16)' : 'rgba(255,252,245,0.18)');
    g.addColorStop(1, 'rgba(220,215,205,0)');
    sand.fillStyle = g;
    sand.fillRect(px - r, py - r, r * 2, r * 2);
  }
  // Fine mineral grain & pebble micro-detail
  for (let i = 0; i < 24000; i++) {
    const b = 185 + Math.floor(rand() * 65);
    sand.fillStyle = `rgba(${b},${b - 4},${b - 10},0.22)`;
    sand.fillRect(rand() * 512, rand() * 512, rand() > 0.8 ? 2 : 1, 1);
  }
  const sandMap = setupTex(sandC, 22, 28, true);

  // 4. Coastal Grass / Hillside Scrub
  const [grC, gr] = createCanvas(256, 256);
  gr.fillStyle = '#4e7340';
  gr.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const g = 88 + Math.floor(rand() * 55);
    const r = Math.floor(g * 0.68);
    const b = Math.floor(g * 0.45);
    gr.fillStyle = `rgb(${r},${g},${b})`;
    gr.fillRect(rand() * 256, rand() * 256, 2, 3);
  }
  const grassMap = setupTex(grC, 30, 30, true);

  // 5. Carbon Fiber 2x2 Twill Weave (for LaFerrari roof, splitter, skirts, cockpit!)
  const [cfC, cf] = createCanvas(128, 128);
  const [cfBC, cfB] = createCanvas(128, 128);
  cf.fillStyle = '#0e1013';
  cf.fillRect(0, 0, 128, 128);
  cfB.fillStyle = '#404040';
  cfB.fillRect(0, 0, 128, 128);
  const cell = 8;
  for (let y = 0; y < 128; y += cell) {
    for (let x = 0; x < 128; x += cell) {
      const diag = ((x / cell + y / cell) % 4) < 2;
      if (diag) {
        const g = cf.createLinearGradient(x, y, x + cell, y);
        g.addColorStop(0, '#12151a');
        g.addColorStop(0.5, '#2b3038');
        g.addColorStop(1, '#101318');
        cf.fillStyle = g;
        cfB.fillStyle = '#c8c8c8';
      } else {
        const g = cf.createLinearGradient(x, y, x, y + cell);
        g.addColorStop(0, '#0a0c0f');
        g.addColorStop(0.5, '#1d2128');
        g.addColorStop(1, '#090b0e');
        cf.fillStyle = g;
        cfB.fillStyle = '#707070';
      }
      cf.fillRect(x, y, cell, cell);
      cfB.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }
  const carbonMap = setupTex(cfC, 6, 6, true);
  const carbonBump = setupTex(cfBC, 6, 6, false);

  // 6. Perforated Carbon-Ceramic Brake Rotor
  const [bdC, bd] = createCanvas(256, 256);
  bd.fillStyle = '#4b4e54';
  bd.beginPath();
  bd.arc(128, 128, 122, 0, Math.PI * 2);
  bd.fill();
  for (let r = 56; r < 116; r += 3) {
    bd.strokeStyle = r % 6 === 0 ? 'rgba(130,134,142,0.45)' : 'rgba(42,44,48,0.45)';
    bd.lineWidth = 1.5;
    bd.beginPath();
    bd.arc(128, 128, r, 0, Math.PI * 2);
    bd.stroke();
  }
  // Cross-drilled cooling holes
  bd.fillStyle = '#181a1e';
  for (let a = 0; a < 16; a++) {
    const base = (a / 16) * Math.PI * 2;
    for (let k = 0; k < 4; k++) {
      const rr = 64 + k * 14;
      const ang = base + k * 0.08;
      bd.beginPath();
      bd.arc(128 + Math.cos(ang) * rr, 128 + Math.sin(ang) * rr, 2.8, 0, Math.PI * 2);
      bd.fill();
    }
  }
  // Center aluminum bell hat
  bd.fillStyle = '#25272b';
  bd.beginPath();
  bd.arc(128, 128, 50, 0, Math.PI * 2);
  bd.fill();
  const brakeDiscMap = setupTex(bdC, 1, 1, true);

  // 7. Yellow Shield Crest Emblem (Ferrari-inspired original prancing silhouette badge)
  const [crC, cr] = createCanvas(128, 160);
  cr.clearRect(0, 0, 128, 160);
  cr.beginPath();
  cr.moveTo(14, 14);
  cr.lineTo(114, 14);
  cr.lineTo(114, 86);
  cr.quadraticCurveTo(114, 134, 64, 150);
  cr.quadraticCurveTo(14, 134, 14, 86);
  cr.closePath();
  cr.fillStyle = '#f5cb00';
  cr.fill();
  cr.lineWidth = 5;
  cr.strokeStyle = '#1b1b1b';
  cr.stroke();
  // Tricolore top band
  cr.fillStyle = '#009246';
  cr.fillRect(19, 19, 30, 12);
  cr.fillStyle = '#ffffff';
  cr.fillRect(49, 19, 30, 12);
  cr.fillStyle = '#ce2b37';
  cr.fillRect(79, 19, 30, 12);
  // Stylized rearing crest icon
  cr.fillStyle = '#121212';
  cr.beginPath();
  cr.moveTo(56, 122);
  cr.quadraticCurveTo(50, 96, 62, 74);
  cr.quadraticCurveTo(70, 56, 56, 46);
  cr.quadraticCurveTo(74, 42, 78, 58);
  cr.quadraticCurveTo(86, 68, 76, 90);
  cr.quadraticCurveTo(84, 108, 76, 124);
  cr.lineTo(66, 108);
  cr.closePath();
  cr.fill();
  const ferrariCrestMap = new THREE.CanvasTexture(crC);
  ferrariCrestMap.colorSpace = THREE.SRGBColorSpace;

  // 8. Palm Bark
  const [pbC, pb] = createCanvas(128, 256);
  pb.fillStyle = '#735a44';
  pb.fillRect(0, 0, 128, 256);
  for (let y = 0; y < 256; y += 14) {
    pb.fillStyle = y % 28 === 0 ? '#5c4633' : '#856b52';
    pb.fillRect(0, y, 128, 6);
    pb.fillStyle = 'rgba(40,28,18,0.45)';
    pb.fillRect(0, y + 6, 128, 2);
  }
  const palmBarkMap = setupTex(pbC, 1, 5, true);

  // 9. Palm Frond Alpha-Cutout Texture
  const [pfC, pf] = createCanvas(256, 128);
  pf.clearRect(0, 0, 256, 128);
  // Center spine
  pf.strokeStyle = '#3d6e2d';
  pf.lineWidth = 4;
  pf.beginPath();
  pf.moveTo(0, 64);
  pf.quadraticCurveTo(128, 58, 252, 66);
  pf.stroke();
  // Leaflets
  for (let x = 14; x < 248; x += 7) {
    const t = x / 256;
    const len = Math.sin(t * Math.PI) * 56 + 6;
    for (const dir of [-1, 1]) {
      pf.fillStyle = rand() > 0.35 ? '#2f722c' : '#3f8a36';
      pf.beginPath();
      pf.moveTo(x, 63);
      pf.quadraticCurveTo(x + 12, 63 + dir * len * 0.65, x + 22, 63 + dir * len);
      pf.quadraticCurveTo(x + 8, 63 + dir * len * 0.45, x + 5, 63);
      pf.fill();
    }
  }
  const palmFrondMap = new THREE.CanvasTexture(pfC);
  palmFrondMap.colorSpace = THREE.SRGBColorSpace;

  // 10. Skyscraper Glass Facades (+ night emissive maps!)
  const skyscraperGlass: THREE.CanvasTexture[] = [];
  const skyscraperEmissive: THREE.CanvasTexture[] = [];
  const glassPalettes = [
    ['#1d3a56', '#2c5577', '#6da7cc'],
    ['#203445', '#344c61', '#7f9cb3'],
    ['#233b42', '#3a626b', '#88bac4'],
  ];
  for (let p = 0; p < glassPalettes.length; p++) {
    const [base, mid, glint] = glassPalettes[p];
    const [gc, g] = createCanvas(256, 512);
    const [ec, e] = createCanvas(256, 512);
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 512);
    e.fillStyle = '#000000';
    e.fillRect(0, 0, 256, 512);

    const cols = 8;
    const rows = 20;
    const cw = 256 / cols;
    const rh = 512 / rows;
    for (let r = 0; r < rows; r++) {
      // Spandrel band
      g.fillStyle = '#16212c';
      g.fillRect(0, r * rh, 256, 5);
      for (let c = 0; c < cols; c++) {
        const shade = rand();
        g.fillStyle = shade > 0.7 ? glint : shade > 0.25 ? mid : base;
        g.fillRect(c * cw + 3, r * rh + 6, cw - 6, rh - 8);
        // Night lit office lights
        if (rand() > 0.56) {
          const warm = rand() > 0.35;
          e.fillStyle = warm
            ? `rgba(255,${205 + Math.floor(rand() * 40)},${135 + Math.floor(rand() * 45)},0.92)`
            : `rgba(170,220,255,0.85)`;
          e.fillRect(c * cw + 4, r * rh + 7, cw - 8, rh - 10);
        }
      }
    }
    skyscraperGlass.push(setupTex(gc, 1, 1, true));
    skyscraperEmissive.push(setupTex(ec, 1, 1, true));
  }

  // 11. Art Deco Pastel Coastal Hotel Facades (+ emissive)
  const artDecoFacade: THREE.CanvasTexture[] = [];
  const artDecoEmissive: THREE.CanvasTexture[] = [];
  const decoPalettes = [
    ['#f2dfd5', '#ff9bb3'],
    ['#e6f0ee', '#5ce1e6'],
    ['#f5e9c9', '#ffd166'],
    ['#eae4f2', '#c89bff'],
  ];
  for (let p = 0; p < decoPalettes.length; p++) {
    const [wall, trim] = decoPalettes[p];
    const [dc, d] = createCanvas(256, 256);
    const [ec, e] = createCanvas(256, 256);
    d.fillStyle = wall;
    d.fillRect(0, 0, 256, 256);
    e.fillStyle = '#000000';
    e.fillRect(0, 0, 256, 256);

    // Horizontal Art Deco eyebrow ledges
    for (let r = 0; r < 6; r++) {
      const y = 20 + r * 38;
      d.fillStyle = '#ffffff';
      d.fillRect(0, y - 4, 256, 4);
      d.fillStyle = trim;
      d.fillRect(0, y, 256, 2);
      if (r === 0 || r === 5) {
        e.fillStyle = trim;
        e.fillRect(0, y - 2, 256, 4);
      }
      for (let c = 0; c < 6; c++) {
        const x = 14 + c * 40;
        d.fillStyle = '#243442';
        d.fillRect(x, y + 6, 26, 22);
        // Balcony rail
        d.fillStyle = 'rgba(255,255,255,0.65)';
        d.fillRect(x - 2, y + 22, 30, 3);
        if (rand() > 0.5) {
          e.fillStyle = `rgba(255,212,145,${0.55 + rand() * 0.4})`;
          e.fillRect(x + 2, y + 8, 22, 16);
        }
      }
    }
    artDecoFacade.push(setupTex(dc, 1, 1, true));
    artDecoEmissive.push(setupTex(ec, 1, 1, true));
  }

  // 12. Wooden Boardwalk Deck
  const [wdC, wd] = createCanvas(256, 256);
  wd.fillStyle = '#9c7853';
  wd.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    const shade = 140 + Math.floor((rand() - 0.5) * 32);
    wd.fillStyle = `rgb(${shade},${Math.floor(shade * 0.77)},${Math.floor(shade * 0.54)})`;
    wd.fillRect(0, y + 1, 256, 14);
    wd.fillStyle = 'rgba(42,28,14,0.55)';
    wd.fillRect(0, y, 256, 2);
  }
  const woodDeckMap = setupTex(wdC, 2, 10, true);

  // 13. Soft Contact Shadow Blob (grounds the car dramatically!)
  const [csC, cs] = createCanvas(256, 256);
  const csg = cs.createRadialGradient(128, 128, 26, 128, 128, 120);
  csg.addColorStop(0, 'rgba(0,0,0,0.82)');
  csg.addColorStop(0.55, 'rgba(0,0,0,0.48)');
  csg.addColorStop(0.85, 'rgba(0,0,0,0.14)');
  csg.addColorStop(1, 'rgba(0,0,0,0)');
  cs.fillStyle = csg;
  cs.fillRect(0, 0, 256, 256);
  const contactShadowMap = new THREE.CanvasTexture(csC);

  // 14. Soft Tire Smoke Puff
  const [smC, sm] = createCanvas(128, 128);
  const smg = sm.createRadialGradient(64, 64, 8, 64, 64, 62);
  smg.addColorStop(0, 'rgba(245,245,248,0.85)');
  smg.addColorStop(0.45, 'rgba(230,234,240,0.45)');
  smg.addColorStop(1, 'rgba(220,225,232,0)');
  sm.fillStyle = smg;
  sm.fillRect(0, 0, 128, 128);
  const smokeMap = new THREE.CanvasTexture(smC);

  // 15. Tire Sidewall (low profile matte rubber with subtle lettering blocks)
  const [tsC, ts] = createCanvas(256, 256);
  ts.fillStyle = '#181a1e';
  ts.fillRect(0, 0, 256, 256);
  ts.strokeStyle = '#25282e';
  ts.lineWidth = 4;
  ts.beginPath();
  ts.arc(128, 128, 108, 0, Math.PI * 2);
  ts.stroke();
  ts.beginPath();
  ts.arc(128, 128, 94, 0, Math.PI * 2);
  ts.stroke();
  const tireSidewallMap = setupTex(tsC, 1, 1, true);

  return {
    asphaltMap,
    asphaltRoughness,
    sidewalkMap,
    sandMap,
    grassMap,
    carbonMap,
    carbonBump,
    brakeDiscMap,
    ferrariCrestMap,
    palmBarkMap,
    palmFrondMap,
    skyscraperGlass,
    skyscraperEmissive,
    artDecoFacade,
    artDecoEmissive,
    woodDeckMap,
    contactShadowMap,
    smokeMap,
    tireSidewallMap,
  };
}
