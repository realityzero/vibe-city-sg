// Interior back walls for the facade shader's interior mapping: fourteen shop/lobby scenes painted procedurally at
// load (8 x 2 cells of 256 px), a cell of the void-deck shops' boards, and a last cell of signage (hospital name board
// over the block plaques). Unlit albedo with mild baked shading; the shader lights it with the room's lamp colour.
// Families (a shop's comes from its signboard, signAtlas.js SIGN_TRADE):
//   0 provision shop  1 kopitiam    2 office tower lobby (lifts)  3 clinic / hospital reception
//   4 goldsmith       5 bakery      6 hardware                    7 pharmacy / beauty (and the void decks' minimarts)
//   8 medical hall    9 hair salon  10 bar                        11 textiles, sarees and garlands
//   12 banking hall / front office (a bank's, an agency's or a start-up's shop unit: no lifts in a shophouse)
//   13 Singapore Pools outlet (a void deck's)
import * as THREE from 'three';

// atlas layout: COLS x ROWS cells of CELL px from the top left; the void-deck shops' boards in BOARDS (four 4:1 boards
// down it: the Singapore Pools outlet's, two minimarts', a provision shop's), the signage in the last (SIGNS): the
// hospital board on its top half, drawn squeezed to half its width (the shader stretches it back), the plaques 4 x 2
// below
export const INTERIOR = { W: 2048, H: 512, CELL: 256, COLS: 8, ROWS: 2, BOARDS: 14, SIGNS: 15 };

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function makeInteriorAtlas() {
  const { W, H, CELL: C } = INTERIOR;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const R = rng(20261024);
  const pick = a => a[Math.floor(R() * a.length)];
  const rect = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const shade = (x, y, w, h, top = 0.0, bottom = 0.25) => { const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, `rgba(0,0,0,${top})`); gr.addColorStop(1, `rgba(0,0,0,${bottom})`); g.fillStyle = gr; g.fillRect(x, y, w, h); };
  const text = (s, x, y, size, col, font = 'sans-serif', weight = 'bold', align = 'center') => { g.fillStyle = col; g.font = `${weight} ${size}px ${font}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y); };
  const GOODS = ['#c8302a', '#e0a020', '#2a6fb0', '#3f8f48', '#e8e0d0', '#8a3f9a', '#d8642a', '#1e1e1e', '#f0c8a0', '#5aa0c8', '#b0b02a'];
  // shelves of packaged goods: rows of small boxes/bottles with gaps, a price strip on each shelf edge
  const shelves = (x, y, w, h, rows, wood = '#6b4a2a', goods = GOODS, dense = 0.85) => {
    rect(x, y, w, h, '#3a2c20');
    const rh = h / rows;
    for (let r = 0; r < rows; r++) {
      const sy = y + r * rh;
      let gx = x + 2;
      while (gx < x + w - 4) {
        const bw = 4 + R() * 10, bh = rh * (0.45 + R() * 0.45);
        if (R() < dense) { rect(gx, sy + rh - 4 - bh, bw, bh, pick(goods)); rect(gx, sy + rh - 4 - bh, bw, 2, 'rgba(255,255,255,0.25)'); }
        gx += bw + 1 + (R() < 0.1 ? 6 : 0);
      }
      rect(x, sy + rh - 4, w, 4, wood);
      rect(x, sy + rh - 4, w, 1, 'rgba(255,255,255,0.3)');
    }
  };
  // the Pools logo: a white disc round a red and a blue half
  const poolsLogo = (x, y, r) => {
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    g.fillStyle = '#d42a2a'; g.beginPath(); g.arc(x, y, r * 0.76, Math.PI, 0); g.fill();
    g.fillStyle = '#163f8f'; g.beginPath(); g.arc(x, y, r * 0.76, 0, Math.PI); g.fill();
  };
  const cell = (i, draw) => { const x = (i % INTERIOR.COLS) * C, y = Math.floor(i / INTERIOR.COLS) * C; g.save(); g.beginPath(); g.rect(x, y, C, C); g.clip(); g.translate(x, y); draw(); g.restore(); };
  const ceilingBand = (col = '#d8d4c8') => { rect(0, 0, C, 20, col); for (let i = 0; i < 4; i++) rect(20 + i * 62, 6, 34, 6, '#fffbe8'); };
  const floor = (col = '#8a8478') => { rect(0, 226, C, 30, col); shade(0, 226, C, 30, 0.1, 0.35); };

  // 0 provision shop: floor-to-ceiling shelves, a counter with a cashier till, hanging snacks, sacks of rice
  cell(0, () => {
    rect(0, 0, C, C, '#cfc6b0'); ceilingBand();
    shelves(8, 24, 240, 150, 6);
    for (let i = 0; i < 10; i++) rect(14 + i * 24, 26, 8, 22, pick(GOODS)); // hanging snack strips
    rect(30, 176, 196, 50, '#7a5a3a'); rect(30, 176, 196, 6, '#a07a50'); // counter
    rect(150, 160, 34, 18, '#2a2a2a'); rect(154, 163, 26, 8, '#5ab0ff'); // till
    for (let i = 0; i < 4; i++) rect(36 + i * 26, 196, 22, 30, '#d8c8a0'); // rice sacks
    text('雜貨', 70, 168, 14, '#c0201a');
    floor('#9a9080');
  });
  // 1 kopitiam: tiled wall, drinks stall with menu boards, fridge, tables and stools
  cell(1, () => {
    rect(0, 0, C, C, '#e8e4d8'); ceilingBand('#e0dcd0');
    for (let y = 20; y < 130; y += 10) for (let x = 0; x < C; x += 10) rect(x + 1, y + 1, 8, 8, (x + y) % 20 ? '#f2efe6' : '#e2ddd0');
    rect(14, 30, 228, 40, '#1c4a2a'); // menu board
    const items = ['KOPI 1.40', 'TEH 1.40', 'MILO 1.80', 'KAYA TOAST 2.20', 'BAK CHOR MEE 4.50', 'CHICKEN RICE 4.00'];
    items.forEach((s, k) => text(s, 22 + (k % 3) * 76, 42 + Math.floor(k / 3) * 18, 9, '#f2e8b0', 'sans-serif', 'bold', 'left'));
    rect(10, 120, 120, 70, '#c84030'); rect(10, 120, 120, 8, '#f0d060'); text('飲料', 70, 150, 18, '#fff3c0'); // drinks stall
    rect(170, 80, 70, 110, '#dfe6ea'); rect(175, 86, 60, 98, '#9ab8c8'); for (let i = 0; i < 5; i++) rect(178, 92 + i * 18, 54, 4, pick(GOODS)); // fridge
    // marble tables + stools (silhouettes in front)
    for (const tx of [20, 110, 190]) { rect(tx, 196, 48, 6, '#f4f2ee'); rect(tx + 20, 202, 6, 24, '#6a6a6a'); rect(tx - 8, 210, 12, 16, '#c0302a'); rect(tx + 44, 210, 12, 16, '#2a62b0'); }
    floor('#a8a094');
  });
  // 2 office tower lobby: timber feature wall with a lit logo, reception desk, plants, the lifts
  cell(2, () => {
    rect(0, 0, C, C, '#d6d2ca'); ceilingBand('#ece8e0');
    for (let x = 0; x < 150; x += 12) rect(x, 20, 11, 190, x % 24 ? '#8a6040' : '#7a5236'); // timber slats
    rect(26, 70, 98, 26, 'rgba(255,250,235,0.9)'); text(pick(['VIBE CAPITAL', 'MERLION VENTURES', 'TEMASICK', 'KOPI.AI', 'CHOPECHAIN']), 75, 83, 11, '#2a2a2a');
    rect(158, 40, 40, 170, '#b8bcc0'); rect(204, 40, 40, 170, '#b8bcc0'); rect(177, 40, 2, 170, '#6a6e72'); rect(223, 40, 2, 170, '#6a6e72'); // lift doors
    rect(156, 30, 90, 8, '#2a2a2a'); text('LIFTS 1-12', 201, 34, 7, '#e0e0e0');
    rect(20, 168, 120, 42, '#ece8e0'); rect(20, 168, 120, 5, '#c8b898'); // desk
    for (const px of [6, 140]) { rect(px + 2, 178, 14, 32, '#5a4a3a'); g.fillStyle = '#3f7a3a'; g.beginPath(); g.arc(px + 9, 166, 16, 0, 7); g.fill(); }
    floor('#b8b4ac');
  });
  // 3 clinic / hospital reception: white + teal, queue display, counters, rows of chairs, wayfinding signs
  cell(3, () => {
    rect(0, 0, C, C, '#eef0ee'); ceilingBand('#f6f6f4');
    rect(0, 96, C, 10, '#1d8a8a'); // teal band
    rect(16, 30, 110, 46, '#111'); text('NOW SERVING', 71, 40, 9, '#f0f0f0'); text('2041  2042  1187', 71, 60, 12, '#ff5040');
    rect(140, 28, 104, 22, '#1d6a8a'); text('◀ PHARMACY  ·  X-RAY ▶', 192, 39, 8, '#fff');
    rect(140, 54, 104, 22, '#c8202a'); text('EMERGENCY ▶', 192, 65, 10, '#fff');
    rect(10, 120, 236, 50, '#f8f8f6'); rect(10, 120, 236, 6, '#1d8a8a'); // registration counter
    for (let i = 0; i < 5; i++) { rect(22 + i * 46, 130, 30, 18, '#2a3a44'); text(String(i + 1), 37 + i * 46, 158, 9, '#1d6a8a'); }
    for (let i = 0; i < 9; i++) { rect(8 + i * 28, 196, 22, 12, '#3a8aa8'); rect(8 + i * 28, 186, 22, 10, '#4aa0c0'); } // waiting chairs
    floor('#d8dcd8');
  });
  // 4 goldsmith: red walls, gold-trimmed glass counters, lanterns, Chinese characters
  cell(4, () => {
    rect(0, 0, C, C, '#7a1418'); ceilingBand('#e8c870');
    text('金', 64, 70, 54, '#e8c060'); text('鋪', 192, 70, 54, '#e8c060');
    for (let i = 0; i < 3; i++) { g.fillStyle = '#d82a20'; g.beginPath(); g.ellipse(40 + i * 88, 40, 10, 14, 0, 0, 7); g.fill(); }
    rect(8, 120, 240, 90, '#3a0e10');
    for (let i = 0; i < 3; i++) { rect(14 + i * 80, 128, 72, 40, '#9ab0b0'); for (let k = 0; k < 14; k++) rect(18 + i * 80 + R() * 64, 140 + R() * 22, 3, 3, '#ffd860'); rect(14 + i * 80, 168, 72, 4, '#e8c060'); }
    floor('#6a4a3a');
  });
  // 5 bakery: bread racks, cake display fridge, chalkboard menu
  cell(5, () => {
    rect(0, 0, C, C, '#efe2c8'); ceilingBand('#f4ead8');
    rect(150, 26, 96, 70, '#2a2a28'); ['BUNS 1.20', 'EGG TART 1.80', 'KAYA PUFF 1.50', 'CHIFFON 12.00'].forEach((s, k) => text(s, 156, 38 + k * 15, 9, '#f0f0e8', 'sans-serif', 'normal', 'left'));
    for (let r = 0; r < 4; r++) { rect(10, 30 + r * 34, 130, 4, '#8a6a40'); for (let k = 0; k < 9; k++) { g.fillStyle = pick(['#d89848', '#c07830', '#e8b868', '#b06a28']); g.beginPath(); g.ellipse(18 + k * 14, 24 + r * 34, 6, 5, 0, 0, 7); g.fill(); } }
    rect(10, 160, 236, 50, '#dfe8ec'); rect(14, 164, 228, 30, '#f6f2ea'); for (let k = 0; k < 12; k++) rect(18 + k * 19, 176, 14, 12, pick(['#f0c0c8', '#f8f0e0', '#8a4a2a', '#f0d860', '#c8e0a0'])); // cake fridge
    floor('#b8a890');
  });
  // 6 hardware: pails, ropes, tools on pegboard, stacked boxes
  cell(6, () => {
    rect(0, 0, C, C, '#a89a80'); ceilingBand('#c8c0b0');
    rect(8, 24, 240, 100, '#c0a878'); for (let y = 30; y < 120; y += 8) for (let x = 12; x < 244; x += 8) rect(x, y, 2, 2, '#8a7450'); // pegboard
    for (let k = 0; k < 22; k++) rect(14 + R() * 224, 30 + R() * 80, 3 + R() * 6, 10 + R() * 18, pick(['#3a3a3a', '#c8302a', '#e8c020', '#6a6a6a', '#2a62b0']));
    for (let k = 0; k < 8; k++) { g.fillStyle = pick(['#e86a20', '#2a7ac8', '#e8e0d0', '#3a9a48']); g.fillRect(12 + k * 30, 150, 24, 26); }
    for (let k = 0; k < 6; k++) rect(14 + k * 40, 180, 36, 30, '#b88a58');
    floor('#7a7468');
  });
  // 7 pharmacy / beauty: bright white shelving, coloured product rows, mirror panel
  cell(7, () => {
    rect(0, 0, C, C, '#f4f4f2'); ceilingBand('#fafafa');
    shelves(8, 30, 160, 150, 7, '#e8e8e8', ['#f0a0b8', '#a0c8f0', '#f8f8f8', '#80d0a0', '#f0d080', '#d06080', '#4a8ad0'], 0.92);
    rect(176, 30, 70, 150, '#c8d6dc'); shade(176, 30, 70, 150, 0.0, 0.15); // mirror
    rect(176, 22, 70, 8, '#2a8a5a'); text('+ PHARMACY', 211, 26, 7, '#fff');
    rect(20, 186, 216, 26, '#ffffff'); rect(20, 186, 216, 4, '#2a8a5a');
    floor('#e0e0dc');
  });
  // 8 medical hall: a wall of timber herb drawers with paper labels and brass pulls, jars of dried goods above, a red
  // banner, the glass-topped counter with its brass scale
  cell(8, () => {
    rect(0, 0, C, C, '#c9b48e'); ceilingBand('#d8ccb4');
    rect(8, 22, 240, 28, '#9c1c1a'); text('參茸藥材', 128, 36, 18, '#f0c860', 'serif');
    for (let k = 0; k < 11; k++) { const x = 12 + k * 21; rect(x, 56, 15, 22, 'rgba(220,235,230,0.55)'); rect(x + 2, 64, 11, 13, pick(['#8a5a2a', '#c89048', '#6a3a1a', '#d8b878', '#5a2a1a'])); rect(x + 1, 54, 13, 4, '#c8a050'); }
    rect(8, 82, 240, 100, '#5a3418');
    for (let r = 0; r < 6; r++) for (let c = 0; c < 12; c++) {
      const x = 11 + c * 19.6, y = 85 + r * 16;
      rect(x, y, 17, 14, R() < 0.2 ? '#6e4424' : '#7a4c2a'); rect(x + 4, y + 2, 9, 5, '#efe6cc'); rect(x + 7, y + 9, 3, 3, '#d8b048');
    }
    rect(16, 184, 224, 40, '#3a2414'); rect(18, 186, 220, 14, '#b8d0cc'); for (let k = 0; k < 9; k++) rect(24 + k * 24, 189, 16, 9, pick(['#c89048', '#8a3a1a', '#e8d8a8', '#5a6a2a']));
    rect(188, 168, 34, 3, '#d8b048'); rect(204, 168, 2, 16, '#d8b048'); g.fillStyle = '#d8b048'; g.beginPath(); g.arc(192, 172, 7, 0, Math.PI); g.fill(); // scale
    floor('#7a6a58');
  });
  // 9 hair salon: framed mirrors ringed with bulbs over a shelf of bottles, the chairs in front, hairstyle posters
  cell(9, () => {
    rect(0, 0, C, C, '#f1e4e2'); ceilingBand('#f8f2f0');
    for (let k = 0; k < 3; k++) {
      const x = 14 + k * 80;
      rect(x, 40, 66, 96, '#3a3438'); rect(x + 4, 44, 58, 88, '#b8c8cc'); shade(x + 4, 44, 58, 88, 0.0, 0.18);
      for (let b = 0; b < 6; b++) { g.fillStyle = '#fff8d8'; g.beginPath(); g.arc(x + 2, 50 + b * 16, 3, 0, 7); g.arc(x + 64, 50 + b * 16, 3, 0, 7); g.fill(); }
      rect(x, 138, 66, 6, '#e8e0dc'); for (let b = 0; b < 7; b++) rect(x + 4 + b * 9, 126, 6, 12, pick(['#e070a0', '#60a0d0', '#f0f0f0', '#d8b040', '#303030']));
      rect(x + 18, 160, 30, 34, '#2a2a2e'); rect(x + 14, 150, 38, 12, '#3a3a40'); rect(x + 30, 194, 6, 22, '#9a9aa0'); // chair
    }
    for (let k = 0; k < 4; k++) { rect(20 + k * 58, 22, 34, 14, pick(['#d86a8a', '#6a8ad8', '#e8b060', '#8ac0a0'])); }
    floor('#d8ccc8');
  });
  // 10 bar: backlit shelves of bottles over the back bar, beer taps on the counter, stools along it
  cell(10, () => {
    rect(0, 0, C, C, '#2a1c16'); rect(0, 0, C, 20, '#1c1410');
    const gl = g.createLinearGradient(0, 30, 0, 150); gl.addColorStop(0, '#e0a050'); gl.addColorStop(1, '#7a4420');
    g.fillStyle = gl; g.fillRect(14, 30, 228, 118);
    for (let r = 0; r < 3; r++) {
      const y = 36 + r * 38;
      rect(14, y + 32, 228, 4, '#3a2a1c');
      for (let x = 18; x < 236; x += 8 + R() * 5) { const h = 18 + R() * 12, col = pick(['#5a2a0a', '#2a4a1a', '#c8a060', '#8a1a12', '#e8e0c0', '#3a3a3a']); rect(x, y + 32 - h, 6, h, col); rect(x + 2, y + 32 - h - 5, 2, 5, col); rect(x + 1, y + 32 - h + 3, 1, h - 6, 'rgba(255,240,200,0.45)'); }
    }
    rect(70, 8, 116, 16, '#1a1012'); text('COCKTAILS · CRAFT BEER', 128, 16, 9, '#ff5fb4');
    rect(0, 162, C, 40, '#5a3420'); rect(0, 162, C, 6, '#8a5a34'); // counter
    for (let k = 0; k < 5; k++) { rect(96 + k * 14, 140, 4, 22, '#c8ccd0'); rect(94 + k * 14, 136, 8, 6, pick(['#c8302a', '#2a62b0', '#e8c020', '#3a9a48', '#1e1e1e'])); }
    for (let k = 0; k < 6; k++) { rect(14 + k * 42, 204, 20, 6, '#1a1a1a'); rect(22 + k * 42, 210, 4, 16, '#8a8a8a'); }
    floor('#3a2a20');
  });
  // 11 textiles: bolts of cloth on shelves, sarees and batik hung from a rail, marigold garlands, the cutting counter
  cell(11, () => {
    rect(0, 0, C, C, '#e8dcc0'); ceilingBand('#f0e6d0');
    const CLOTH = ['#c8102e', '#f2a900', '#00843d', '#6a1b9a', '#e5007e', '#0072ce', '#ff6f00', '#8a5a00', '#d4af37', '#2a2a6a'];
    rect(8, 24, 4, 4, '#8a7a5a'); rect(8, 24, 240, 3, '#8a7a5a'); // rail
    for (let k = 0; k < 9; k++) {
      const x = 12 + k * 26, c1 = pick(CLOTH), c2 = pick(CLOTH);
      rect(x, 27, 22, 70, c1); rect(x, 87, 22, 10, c2); rect(x, 27, 22, 3, '#d4af37');
      for (let y = 34; y < 84; y += 9) rect(x + 3, y, 16, 2, 'rgba(255,230,150,0.5)');
    }
    for (let r = 0; r < 3; r++) for (let k = 0; k < 14; k++) { const x = 10 + k * 17, y = 104 + r * 26; rect(x, y, 15, 22, pick(CLOTH)); rect(x, y + 3, 15, 2, 'rgba(255,255,255,0.35)'); shade(x, y, 15, 22, 0.0, 0.3); }
    for (let k = 0; k < 3; k++) for (let b = 0; b < 9; b++) { g.fillStyle = b % 3 ? '#ff9a1a' : '#ffd23a'; g.beginPath(); g.arc(40 + k * 88, 26 + b * 7, 4, 0, 7); g.fill(); }
    rect(20, 186, 216, 30, '#8a6a44'); rect(20, 186, 216, 5, '#b08a5a'); rect(60, 181, 80, 6, pick(CLOTH));
    floor('#9a8a70');
  });
  // 12 banking hall / front office: a stone wall with the brand's lit panel and the queue display over a counter of
  // three stations with their screens and numbers; the outer fifth either side (what the party walls repeat) is plain
  // stone
  cell(12, () => {
    rect(0, 0, C, C, '#e6e0d4'); ceilingBand('#f2efe8');
    for (let x = 0; x < C; x += 32) rect(x, 20, 1, 196, 'rgba(120,110,95,0.22)'); // stone joints
    for (const y of [76, 132, 188]) rect(0, y, C, 2, 'rgba(120,110,95,0.22)');
    rect(78, 34, 100, 46, '#14284a'); rect(78, 76, 100, 4, '#c8a24a');
    g.fillStyle = '#e8c45a'; g.beginPath(); g.arc(98, 56, 11, 0, 7); g.fill(); g.fillStyle = '#14284a'; g.beginPath(); g.arc(98, 56, 6, 0, 7); g.fill();
    rect(116, 48, 52, 6, '#f2efe6'); rect(116, 59, 38, 4, '#c8d0e0'); // (the brand's name, read as bars of light)
    rect(186, 38, 34, 26, '#111'); text('2041', 203, 46, 8, '#ff5040'); text('→ 3', 203, 57, 8, '#f0f0f0'); // queue display
    rect(52, 150, 152, 66, '#d8d2c6'); rect(52, 146, 152, 8, '#7a5236'); rect(52, 146, 152, 2, '#a07a50'); // counter, timber top
    for (let k = 0; k < 3; k++) {
      const x = 62 + k * 48;
      rect(x - 4, 100, 40, 46, 'rgba(210,230,235,0.3)'); // glass screen over the counter
      rect(x + 2, 128, 28, 16, '#26303a'); rect(x + 4, 130, 24, 12, '#5a8ab8'); rect(x + 14, 144, 4, 3, '#2a2a2a');
      rect(x + 9, 162, 14, 12, '#14284a'); text(String(k + 1), x + 16, 168, 9, '#e8c45a');
    }
    floor('#cfcac0');
  });
  // 13 Singapore Pools outlet: results on the screens over the counter's three windows, the logo, the rack of betting
  // slips, the queue's rail
  cell(13, () => {
    rect(0, 0, C, C, '#e4eaf0'); ceilingBand('#f0f2f4');
    rect(0, 20, C, 14, '#163f8f'); rect(0, 34, C, 3, '#d42a2a');
    poolsLogo(28, 62, 17);
    for (let k = 0; k < 3; k++) {
      const x = 56 + k * 66;
      rect(x, 44, 58, 38, '#1a1a1a'); rect(x + 2, 46, 54, 34, '#05070a');
      text(['4D', 'TOTO', '4D'][k], x + 29, 53, 8, '#ffd23a');
      text(['3 8 1 6', '7 12 26 31', '0 9 4 2'][k], x + 29, 67, k === 1 ? 7 : 10, '#ff4a3a');
    }
    rect(10, 128, 236, 92, '#163f8f'); rect(10, 124, 236, 6, '#f4f4f2');
    for (let k = 0; k < 3; k++) {
      const x = 22 + k * 76;
      rect(x, 90, 64, 34, 'rgba(210,228,236,0.45)'); rect(x, 90, 64, 2, '#9aa8b4');
      g.fillStyle = '#2a2420'; g.beginPath(); g.arc(x + 32, 108, 8, 0, 7); g.fill(); rect(x + 22, 114, 20, 10, '#f2f2f0');
      rect(x + 26, 140, 12, 9, '#f4f4f2'); text(String(k + 1), x + 32, 145, 7, '#163f8f');
    }
    rect(214, 150, 30, 70, '#d8dde2'); for (let k = 0; k < 4; k++) rect(217, 154 + k * 16, 24, 10, ['#f4f4f2', '#f8c8d8', '#c8ecc8', '#f8f0b0'][k]);
    rect(0, 196, 210, 3, '#a8b0b8');
    floor('#b8bcc0');
  });
  // the void-deck shops' boards (cell BOARDS, four 256 x 64 down it)
  {
    const x0 = (INTERIOR.BOARDS % INTERIOR.COLS) * C, y0 = Math.floor(INTERIOR.BOARDS / INTERIOR.COLS) * C;
    const board = (k, bg, frame) => { rect(x0, y0 + k * 64, C, 64, frame); rect(x0 + 3, y0 + k * 64 + 3, C - 6, 58, bg); };
    const squeezed = (s, x, y, size, col, sx) => { g.save(); g.translate(x, y); g.scale(sx, 1); text(s, 0, 0, size, col, 'Helvetica, Arial, sans-serif', 'bold'); g.restore(); };
    board(0, '#163f8f', '#0c2a66');
    poolsLogo(x0 + 30, y0 + 32, 21);
    squeezed('SINGAPORE POOLS', x0 + 148, y0 + 25, 30, '#ffffff', 0.6);
    squeezed('4D · TOTO · SINGAPORE SWEEP', x0 + 148, y0 + 49, 15, '#ffd23a', 0.7);
    board(1, '#f2c230', '#a07a10');
    squeezed('HUAT HUAT MINIMART', x0 + 128, y0 + 88, 26, '#c0161c', 0.7);
    text('發發迷你超市 · 24小時', x0 + 128, y0 + 112, 14, '#2a2a2a');
    board(2, '#1d7a3e', '#0f4a24');
    squeezed('KAMPONG MINIMART', x0 + 128, y0 + 152, 26, '#ffffff', 0.7);
    text('甘榜便利店 · OPEN DAILY', x0 + 128, y0 + 176, 13, '#fdf6c3');
    board(3, '#f3efe4', '#7a7a70');
    text('合興雜貨', x0 + 128, y0 + 214, 24, '#b3151b', 'serif');
    squeezed('HUP HENG PROVISION', x0 + 128, y0 + 241, 14, '#1c1c1c', 0.9);
  }
  // signage (the last cell; drawn at half width): the hospital name board on its top half, block plaques 1..8 (4 x 2)
  // on its bottom half
  {
    const x0 = (INTERIOR.SIGNS % INTERIOR.COLS) * C, y0 = Math.floor(INTERIOR.SIGNS / INTERIOR.COLS) * C;
    rect(x0, y0, C, 128, '#000000');
    g.save(); g.translate(x0, y0); g.scale(0.5, 1);
    text('SINGAPORE', 256, 38, 44, '#ffffff', 'Helvetica, Arial, sans-serif', 'bold');
    text('GENERAL HOSPITAL', 256, 92, 44, '#ffffff', 'Helvetica, Arial, sans-serif', 'bold');
    g.restore();
    for (let k = 0; k < 8; k++) {
      g.save(); g.translate(x0 + (k % 4) * 64, y0 + 128 + Math.floor(k / 4) * 64); g.scale(0.5, 1);
      rect(0, 0, 128, 64, '#c8202a'); rect(3, 3, 122, 58, '#b01a24');
      text('BLOCK', 64, 18, 16, '#ffffff', 'Helvetica, Arial, sans-serif', 'bold');
      text(String(k + 1), 64, 44, 26, '#ffffff', 'Helvetica, Arial, sans-serif', 'bold');
      g.restore();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  return tex;
}
