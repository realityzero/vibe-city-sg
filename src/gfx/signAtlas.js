// Shop signboard atlas for the facade shader: 60 invented Singapore shop boards (4 x 15 grid of 512x128) in
// period styles, a row of painted HDB block-number glyphs (alpha = paint mask), and the hawker centre's own pool:
// stall lightboxes (dish photo, Chinese and English dish name, stall number), the tray-return board and the NEA
// hygiene-grade sticker. Built once at load.
import * as THREE from 'three';

// row 15 = block-number glyphs (BLOCK_GLYPHS, 20 cells of 102 x 128); rows 16-20 = hawker boards: FOOD_FIRST + k for
// k < FOOD_COUNT, then tray return, then the sticker; row 21 = the night market's header banners, two to a cell (top
// and bottom half of PASAR_FIRST + k / 2), then Maxwell's famous chicken rice stall (TIAN_TIAN)
export const SIGN_COLS = 4, SIGN_ROWS = 22, SIGN_COUNT = 60, FOOD_FIRST = 64, FOOD_COUNT = 18, PASAR_FIRST = 84, TIAN_TIAN = 87;
export const BLOCK_GLYPHS = '0123456789ABCDEFGHIJ';
/** an HDB block number ("119B") as the facade record holds it: number + 1000 x suffix letter (A = 1); 0 = none */
export const blockCode = hn => { const m = /^(\d{1,3})([A-J]?)$/.exec(hn || ''); return m ? +m[1] + 1000 * (m[2] ? m[2].charCodeAt(0) - 64 : 0) : 0; };

// District sign pools (atlas indices): Clarke Quay and Boat Quay pour drinks and serve food, Chinatown keeps its Chinese
// trades, Kampong Glam and Little India their Malay and Indian ones (and Haji Lane's cafes), the CBD has offices, a
// bank, kopi and convenience. The city builder deals each shop wall a run through its district's pool (no board within
// six units of its twin), the facade shader reads the run back (signCode, materials.js SIGN_GLSL).
const ALL = Array.from({ length: SIGN_COUNT }, (_, i) => i);
export const SIGN_POOLS = [
  ALL,
  ALL.slice(0, 34),
  [52, 57, 56, 58, 55, 21, 29, 46, 44, 59, 45, 19, 26, 12, 7, 42, 34, 53],
  [34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 53],
  [30, 51, 54, 49, 47, 50, 48, 44, 6, 10, 27, 14, 35],
];
export const DISTRICT_POOL = { 'Chinatown': 1, 'Clarke Quay': 2, 'Boat Quay': 2, 'Robertson Quay': 2, 'Kampong Glam': 3, 'Little India': 3, 'Downtown Core': 4 };
/** a wall's run of boards: board k shows SIGN_POOLS[pool][(base + k * stride) % n] (stride coprime with n) */
export const signCode = (pool, base, stride) => 1 + pool + 8 * (base + 64 * stride);
// the trade behind each board, as the interior atlas's family (interiorAtlas.js): the shop under a medical hall's
// board is a medical hall; a bank's, an agency's or an office's is a banking hall / front office
export const SIGN_TRADE = [
  5, 6, 8, 4, 5, 1, 1, 1, 6, 11, 4, 12, 1, 1, 0, 8, 7, 4, 7, 1, 9, 10, 8, 5, 6, 4, 1, 12, 6, 1, 12, 9, 0, 0,
  1, 1, 11, 7, 0, 11, 11, 11, 1, 11,
  1, 1, 1, 12, 1, 0, 0, 12, 10, 1, 12, 10, 10, 10, 10, 1,
];
/** the pools and trades as GLSL constants for the facade shader */
export const SIGN_GLSL = (() => {
  const flat = SIGN_POOLS.flat(), start = []; let o = 0;
  for (const p of SIGN_POOLS) { start.push(o); o += p.length; }
  return /* glsl */`
      const int SIGN_POOL[${flat.length}] = int[](${flat.join(', ')});
      const int POOL_START[${start.length}] = int[](${start.join(', ')});
      const int POOL_N[${start.length}] = int[](${SIGN_POOLS.map(p => p.length).join(', ')});
      const int SIGN_TRADE[${SIGN_TRADE.length}] = int[](${SIGN_TRADE.join(', ')});`;
})();

// [english, chinese] — invented names in the style of old Chinatown / Kampong Glam / Little India boards
const SHOPS = [
  ['TONG HENG CONFECTIONERY', '東興餅家'], ['HIN LEE TRADING CO.', '興利貿易'], ['KIM SENG MEDICAL HALL', '金成藥行'],
  ['NAM SENG GOLDSMITH', '南成金莊'], ['HUAT SENG BAK KWA', '發成肉乾'], ['YUAN CHUN TEA HOUSE', '源春茶室'],
  ['KHEONG KEE COFFEE SHOP', '強記咖啡店'], ['SIN HUAT EATING HOUSE', '新發飲食店'], ['HOCK SOON HARDWARE', '福順五金'],
  ['TAI SENG TAILOR', '泰成洋服'], ['LEE KUM SANG MONEY CHANGER', '李金生找換'], ['LAM CLAN ASSOCIATION', '林氏公會'],
  ['WAH KEE PRAWN NOODLE', '華記蝦麵'], ['GOLDEN LOTUS VEGETARIAN', '金蓮素食'], ['SENG HUAT PROVISION', '成發雜貨'],
  ['YONG SHENG CHINESE MEDICINE', '永生中藥'], ['KWONG WAH PHOTO STUDIO', '光華影相'], ['TECK HIN JEWELLERS', '德興珠寶'],
  ['HUP LEE LAUNDRY', '合利洗衣'], ['CHUAN KEE DIM SUM', '泉記點心'], ['FOOT REFLEXOLOGY', '足底按摩'],
  ['KARAOKE KTV', '卡拉OK'], ['THYE SHAN HERBAL TEA', '泰山涼茶'], ['ENG HOE KUEH', '榮和糕粿'],
  ['POH CHENG ANTIQUES', '寶成古董'], ['KIAN SENG CLOCK & WATCH', '建成鐘錶'], ['HONG LIM ROAST DUCK', '芳林燒鴨'],
  ['LUCKY TRAVEL AGENCY', '幸運旅行社'], ['SOON LEE SIGNBOARD', '順利招牌'], ['CHILLI CRAB SEAFOOD', '辣椒螃蟹'],
  ['LION CITY BANK', '獅城銀行'], ['MEI LING HAIR SALON', '美玲髮廊'], ['SHENG XING BOOKSTORE', '勝興書局'],
  ['HAPPY DURIAN', '快樂榴槤'],
];
const LATIN = [
  'RESTORAN AL-BARAKAH', 'KEDAI KOPI BAHAGIA', 'TOKO SAWAH TEXTILES', 'HAJI ISMAIL PERFUMES', 'MUTHU STORES',
  'RAHMAN SONGKOK', 'SRI MURUGAN FLOWERS', 'MOHAMED SALLEH SAREE', 'NASI PADANG SEDAP', 'ZAINAB BATIK',
];
const MODERN = [
  'VIBE COFFEE ROASTERS', 'BUBBLE TEA LAB', 'BAO & CO.', 'HAWKER DAO', 'THE KOPI CO.', 'STARTUP PANTRY',
  'MINI MART 24H', 'CO-WORK HUSTLE', 'NATURAL WINE BAR', 'SPECIALTY MATCHA', 'CLAUDIA AI LAB', 'OMAKASE 8',
  'RIVERSIDE TAVERN', 'CRAFT BEER TAPS', 'TAPAS & COCKTAILS', 'LAKSA LAB',
];
// background, primary text, secondary text, frame
const STYLES = [
  ['#121212', '#d9b44a', '#c9a64a', '#6b5a2a'],   // black lacquer, gold
  ['#8f1418', '#f2c94c', '#f6e3a3', '#5a0c0e'],   // red, gold
  ['#f3efe4', '#b3151b', '#1c1c1c', '#7a7a70'],   // white board, red + black
  ['#14452f', '#f4f1e6', '#d8e6d0', '#0b2a1c'],   // dark green, white
  ['#163a73', '#ffffff', '#cfdaf0', '#0d2348'],   // blue, white
  ['#f2c230', '#c0161c', '#2a2a2a', '#a07a10'],   // yellow, red (lightbox)
  ['#efe3c6', '#4a2a14', '#6a4a2a', '#8a6a3a'],   // cream, brown
];
const CN = '"Songti SC", "STSong", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", "PingFang SC", "Microsoft YaHei", serif';
const CN_SANS = '"PingFang SC", "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';
const SANS = '"Arial Black", "Helvetica Neue", Arial, sans-serif';

// hawker stall lightboxes: [chinese (halal stalls: a Malay subtitle), english, board, text, accent, dish photo, stall
// number, halal]
const FOOD = [
  ['海南鸡饭', 'HAINANESE CHICKEN RICE', '#fbf7ee', '#c4161c', '#1c1c1c', 'chicken', '#01-10', 0],
  ['炒粿条', 'CHAR KWAY TEOW', '#f4c430', '#b3121a', '#2a2a2a', 'ckt', '#01-27', 0],
  ['鱼圆面', 'FISHBALL NOODLE', '#1d4f9c', '#ffffff', '#ffe27a', 'fishball', '#01-05', 0],
  ['菜头粿', 'FRIED CARROT CAKE', '#b5161c', '#ffd84a', '#ffffff', 'carrot', '#01-33', 0],
  ['云吞面', 'WANTON MEE', '#fbf7ee', '#1d4f9c', '#c4161c', 'wanton', '#01-18', 0],
  ['AYAM GORENG · SAMBAL', 'NASI LEMAK', '#1d7a3e', '#ffffff', '#ffe27a', 'nasilemak', '#01-41', 1],
  ['LONTONG · SOTO AYAM', 'MEE REBUS', '#e9f4e4', '#16632f', '#7a3a10', 'meerebus', '#01-22', 1],
  ['MURTABAK · TEH TARIK', 'ROTI PRATA', '#e8731c', '#ffffff', '#fff1c7', 'prata', '#01-09', 1],
  ['经济饭', 'ECONOMIC RICE', '#ffe14d', '#c4161c', '#2a2a2a', 'economic', '#01-14', 0],
  ['甘蔗水', 'SUGARCANE JUICE', '#5fae3a', '#ffffff', '#fdf6c3', 'sugarcane', '#01-38', 0],
  ['饮料', 'DRINKS · KOPI · TEH', '#5a3418', '#ffe7b0', '#ffffff', 'kopi', '#01-01', 0],
  ['叻沙', 'KATONG LAKSA', '#f28a1e', '#7a1414', '#ffffff', 'laksa', '#01-29', 0],
  ['AYAM · DAGING · KETUPAT', 'SATAY', '#7a1414', '#ffd84a', '#ffffff', 'satay', '#01-45', 1],
  ['福建虾面', 'HOKKIEN PRAWN MEE', '#fbf7ee', '#b3121a', '#2a2a2a', 'hokkien', '#01-31', 0],
  ['肉脞面', 'BAK CHOR MEE', '#141414', '#e8c15a', '#e8c15a', 'bcm', '#01-07', 0],
  ['卤鸭饭', 'BRAISED DUCK RICE', '#9c1518', '#ffe7a0', '#ffffff', 'duck', '#01-24', 0],
  ['酿豆腐', 'YONG TAU FOO', '#e9f4e4', '#16632f', '#c4161c', 'ytf', '#01-36', 0],
  ['蚝煎', 'FRIED OYSTER', '#163a73', '#ffffff', '#ffd84a', 'oyster', '#01-12', 0],
];
/** the sugarcane stall's board (FOOD_FIRST + it), which the night markets' drinks stalls hang too */
export const FOOD_SUGARCANE = FOOD.findIndex(f => f[5] === 'sugarcane');

// night-market stall banners: [name, subtitle, board, text, accent, dish]
export const PASAR_FOOD = [
  ['RAMLY BURGER', 'BURGER SPECIAL · TELUR · KEJU', '#c8161c', '#ffe14d', '#ffffff', 'burger'],
  ['APAM BALIK', 'PEANUT · CORN · 曼煎粿', '#1d7a3e', '#ffffff', '#ffe27a', 'apam'],
  ['TAKOYAKI', 'たこ焼き · 6 FOR $5', '#f4f1ea', '#b3121a', '#1c1c1c', 'takoyaki'],
  ['TURKISH ICE CREAM', 'DONDURMA · REAL GOAT MILK', '#1d4f9c', '#ffffff', '#ffd84a', 'icecream'],
  ['LOK LOK', '串串 · 60¢ A STICK', '#f28a1e', '#5a1010', '#ffffff', 'loklok'],
  ['MALA XIANG GUO', '麻辣香锅 · 小辣 中辣 大辣', '#141414', '#ff3a1e', '#ffd84a', 'mala'],
];
// a dish photo in a square at (x, y) of side s: a plate or bowl seen from above, food painted with a few primitives
function dishPhoto(g, x, y, s, dish, rnd) {
  g.save(); g.beginPath(); g.rect(x, y, s, s); g.clip();
  g.fillStyle = '#2b2622'; g.fillRect(x, y, s, s);
  const cx = x + s / 2, cy = y + s / 2, R = s * 0.43;
  const disc = (px, py, r, col) => { g.fillStyle = col; g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fill(); };
  const blob = (px, py, rx, ry, rot, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(px, py, rx, ry, rot, 0, Math.PI * 2); g.fill(); };
  const strands = (col, n, w, r = R * 0.7) => {
    g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round';
    for (let k = 0; k < n; k++) { const a = rnd() * 6.28, d = rnd() * r * 0.8; const px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d, b = rnd() * 6.28, l = r * (0.4 + rnd() * 0.5); g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(px + Math.cos(b + 1) * l * 0.5, py + Math.sin(b + 1) * l * 0.5, px + Math.cos(b) * l, py + Math.sin(b) * l); g.stroke(); }
  };
  const dots = (col, n, r, spread = R * 0.75) => { for (let k = 0; k < n; k++) { const a = rnd() * 6.28, d = Math.sqrt(rnd()) * spread; disc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r * (0.7 + rnd() * 0.6), col); } };
  const plate = () => { disc(cx, cy, R, '#f4f1ea'); disc(cx, cy, R * 0.86, '#e6e1d6'); };
  const bowl = soup => { disc(cx, cy, R, '#e9e4da'); disc(cx, cy, R * 0.82, soup); };
  switch (dish) {
    case 'chicken': plate(); blob(cx - R * 0.25, cy, R * 0.45, R * 0.5, 0, '#f3ead2'); for (let k = 0; k < 5; k++) blob(cx + R * 0.25, cy - R * 0.45 + k * R * 0.22, R * 0.32, R * 0.1, -0.3, k % 2 ? '#f2dca0' : '#e9cf8a'); dots('#5f9e3a', 4, R * 0.1); disc(cx - R * 0.55, cy + R * 0.5, R * 0.14, '#d8321e'); break;
    case 'ckt': plate(); strands('#5a3418', 26, s * 0.045); strands('#efe6c8', 10, s * 0.018); dots('#3f7a2a', 6, R * 0.06); dots('#7a2a1a', 6, R * 0.07); break;
    case 'fishball': bowl('#e7d7a8'); strands('#e8c860', 20, s * 0.02); dots('#f7f4ec', 6, R * 0.16, R * 0.5); dots('#4f8f30', 5, R * 0.08); break;
    case 'carrot': plate(); for (let k = 0; k < 14; k++) { const px = cx + (rnd() - 0.5) * R * 1.3, py = cy + (rnd() - 0.5) * R * 1.3; g.fillStyle = k % 3 ? '#efe0a8' : '#3a2416'; g.fillRect(px, py, R * 0.24, R * 0.2); } dots('#5f9e3a', 5, R * 0.05); break;
    case 'wanton': plate(); strands('#e3b84a', 22, s * 0.02); for (let k = 0; k < 4; k++) blob(cx + R * 0.35, cy - R * 0.3 + k * R * 0.2, R * 0.25, R * 0.09, 0.4, '#b8322a'); dots('#4f8f30', 4, R * 0.1); dots('#efe2c4', 3, R * 0.14, R * 0.4); break;
    case 'nasilemak': plate(); blob(cx, cy - R * 0.1, R * 0.38, R * 0.32, 0, '#f6f2e6'); disc(cx + R * 0.45, cy + R * 0.35, R * 0.25, '#ffffff'); disc(cx + R * 0.45, cy + R * 0.35, R * 0.11, '#f2b01e'); blob(cx - R * 0.45, cy + R * 0.4, R * 0.2, R * 0.13, 0, '#c7271a'); dots('#8a5a2a', 9, R * 0.05, R * 0.3); for (let k = 0; k < 3; k++) disc(cx - R * 0.55 + k * R * 0.2, cy - R * 0.5, R * 0.1, '#7cb85a'); break;
    case 'meerebus': bowl('#b9681e'); strands('#f0c84a', 14, s * 0.022); disc(cx + R * 0.2, cy - R * 0.2, R * 0.18, '#fbf3d8'); disc(cx + R * 0.2, cy - R * 0.2, R * 0.08, '#f2b01e'); dots('#3f7a2a', 6, R * 0.05); break;
    case 'prata': plate(); disc(cx - R * 0.15, cy + R * 0.05, R * 0.55, '#d9a24a'); strands('#b77a2a', 8, s * 0.012, R * 0.45); disc(cx + R * 0.5, cy - R * 0.45, R * 0.28, '#e9e4da'); disc(cx + R * 0.5, cy - R * 0.45, R * 0.22, '#c9661a'); break;
    case 'economic': plate(); blob(cx - R * 0.3, cy + R * 0.25, R * 0.38, R * 0.3, 0, '#f6f2e6'); blob(cx + R * 0.35, cy + R * 0.2, R * 0.3, R * 0.25, 0, '#e07a1a'); blob(cx - R * 0.15, cy - R * 0.4, R * 0.32, R * 0.22, 0, '#3f7a2a'); blob(cx + R * 0.35, cy - R * 0.35, R * 0.26, R * 0.2, 0, '#6b3a1a'); break;
    case 'sugarcane': g.fillStyle = '#e9efe6'; g.fillRect(cx - R * 0.42, cy - R * 0.75, R * 0.84, R * 1.5); g.fillStyle = '#b9d66a'; g.fillRect(cx - R * 0.36, cy - R * 0.45, R * 0.72, R * 1.14); disc(cx + R * 0.2, cy - R * 0.55, R * 0.1, '#7cc04a'); break;
    case 'kopi': disc(cx, cy, R, '#efe9de'); disc(cx, cy, R * 0.62, '#f8f6f0'); disc(cx, cy, R * 0.5, '#6a3a1a'); disc(cx - R * 0.1, cy - R * 0.1, R * 0.2, '#8a5a32'); break;
    case 'laksa': bowl('#e0782a'); strands('#f3e6b8', 14, s * 0.025); dots('#c7271a', 5, R * 0.08); dots('#5f9e3a', 7, R * 0.05); disc(cx + R * 0.2, cy + R * 0.1, R * 0.16, '#fbf3d8'); break;
    case 'satay': plate(); for (let k = 0; k < 5; k++) { const py = cy - R * 0.5 + k * R * 0.24; g.strokeStyle = '#c9a46a'; g.lineWidth = s * 0.015; g.beginPath(); g.moveTo(cx - R * 0.8, py); g.lineTo(cx + R * 0.5, py); g.stroke(); for (let m = 0; m < 4; m++) blob(cx - R * 0.5 + m * R * 0.25, py, R * 0.12, R * 0.08, 0, '#8a3a12'); } disc(cx + R * 0.55, cy + R * 0.45, R * 0.25, '#b9681e'); break;
    case 'hokkien': plate(); strands('#efe0a0', 22, s * 0.022); strands('#f6f2e6', 8, s * 0.03); for (let k = 0; k < 3; k++) blob(cx - R * 0.3 + k * R * 0.3, cy - R * 0.2, R * 0.16, R * 0.08, 0.6, '#ef7a3a'); disc(cx + R * 0.5, cy + R * 0.45, R * 0.12, '#6fbf3a'); break;
    case 'bcm': bowl('#4a2a16'); strands('#e3c070', 18, s * 0.02); dots('#7a4a2a', 16, R * 0.06, R * 0.45); dots('#3f7a2a', 6, R * 0.05); break;
    case 'duck': plate(); blob(cx - R * 0.3, cy, R * 0.4, R * 0.5, 0, '#f3ead2'); for (let k = 0; k < 5; k++) blob(cx + R * 0.28, cy - R * 0.45 + k * R * 0.22, R * 0.3, R * 0.1, -0.3, k % 2 ? '#5a2a12' : '#6e3818'); dots('#4f8f30', 3, R * 0.08); break;
    case 'ytf': bowl('#e2cf9a'); for (let k = 0; k < 6; k++) { const a = k * 1.05, px = cx + Math.cos(a) * R * 0.4, py = cy + Math.sin(a) * R * 0.4; g.fillStyle = k % 2 ? '#f4e7b8' : '#f6f2e6'; g.fillRect(px - R * 0.12, py - R * 0.1, R * 0.24, R * 0.2); } dots('#3f7a2a', 6, R * 0.09, R * 0.3); break;
    case 'oyster': plate(); blob(cx, cy, R * 0.66, R * 0.56, 0.3, '#e9b84a'); dots('#8a8478', 8, R * 0.07, R * 0.45); dots('#3f7a2a', 6, R * 0.05, R * 0.5); disc(cx + R * 0.6, cy - R * 0.5, R * 0.14, '#d8321e'); break;
    case 'burger': disc(cx, cy, R * 0.95, '#d89a42'); disc(cx, cy, R * 0.82, '#5a2a12'); blob(cx, cy, R * 0.86, R * 0.5, 0.4, '#f2e8c0'); disc(cx, cy, R * 0.62, '#f2b01e'); disc(cx - R * 0.2, cy - R * 0.2, R * 0.28, '#d8321e'); dots('#7cb85a', 6, R * 0.08, R * 0.6); break;
    case 'apam': blob(cx, cy, R * 0.9, R * 0.62, 0, '#e8b85a'); blob(cx, cy + R * 0.1, R * 0.78, R * 0.4, 0, '#f2d08a'); dots('#a8642a', 26, R * 0.06, R * 0.6); dots('#f6e05a', 8, R * 0.07, R * 0.5); break;
    case 'takoyaki': g.fillStyle = '#e9e6dc'; g.fillRect(cx - R * 0.9, cy - R * 0.62, R * 1.8, R * 1.24); for (let k = 0; k < 6; k++) { const px = cx - R * 0.55 + (k % 3) * R * 0.55, py = cy - R * 0.28 + Math.floor(k / 3) * R * 0.56; disc(px, py, R * 0.25, '#b8742a'); disc(px - R * 0.06, py - R * 0.06, R * 0.12, '#5a2a12'); } strands('#f4f1ea', 6, s * 0.01, R * 0.8); dots('#4f8f30', 8, R * 0.04); break;
    case 'icecream': g.fillStyle = '#d8a050'; g.beginPath(); g.moveTo(cx - R * 0.35, cy - R * 0.05); g.lineTo(cx + R * 0.35, cy - R * 0.05); g.lineTo(cx, cy + R * 0.9); g.fill(); disc(cx, cy - R * 0.3, R * 0.42, '#f6f2e6'); disc(cx + R * 0.15, cy - R * 0.55, R * 0.25, '#f2b8c8'); break;
    case 'loklok': for (let k = 0; k < 5; k++) { const px = cx - R * 0.6 + k * R * 0.3; g.strokeStyle = '#c9a46a'; g.lineWidth = s * 0.02; g.beginPath(); g.moveTo(px, cy + R * 0.9); g.lineTo(px + R * 0.1, cy - R * 0.9); g.stroke(); for (let m = 0; m < 3; m++) blob(px + R * 0.05 * m, cy - R * 0.55 + m * R * 0.3, R * 0.12, R * 0.09, 0, ['#e0782a', '#f6f2e6', '#c8281e', '#8a5a2a', '#3f7a2a'][(k + m) % 5]); } break;
    case 'mala': bowl('#a8180e'); strands('#e8c860', 10, s * 0.02); dots('#3f7a2a', 8, R * 0.09); dots('#f6f2e6', 6, R * 0.1, R * 0.5); dots('#e04a1a', 10, R * 0.05); break;
    case 'tray': g.fillStyle = '#e9e6dc'; g.fillRect(cx - R * 0.8, cy - R * 0.55, R * 1.6, R * 1.1); disc(cx - R * 0.35, cy, R * 0.3, '#ffffff'); disc(cx + R * 0.35, cy, R * 0.3, '#ffffff'); disc(cx + R * 0.35, cy, R * 0.2, '#e6e1d6'); break;
  }
  // soft shading over the square: a little vignette and a top highlight, like a backlit photo
  const vg = g.createRadialGradient(cx, cy, s * 0.2, cx, cy, s * 0.75); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = vg; g.fillRect(x, y, s, s);
  g.restore();
}

// one hawker lightbox in the 512x128 cell at (x, y): photo square on the left, the dish name, the stall number
function foodBoard(g, x, y, bw, bh, f, rnd) {
  const [zh, en, bg, fg, acc, dish, no, halal] = f;
  g.fillStyle = '#d9d9d4'; g.fillRect(x, y, bw, bh);
  g.fillStyle = bg; g.fillRect(x + 5, y + 5, bw - 10, bh - 10);
  const gr = g.createLinearGradient(0, y, 0, y + bh); gr.addColorStop(0, 'rgba(255,255,255,0.18)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = gr; g.fillRect(x + 5, y + 5, bw - 10, bh - 10);
  dishPhoto(g, x + 9, y + 9, bh - 18, dish, rnd);
  const tx = x + bh + 4, tw = bw - bh - 92, tcx = tx + tw / 2;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (!halal) {
    g.fillStyle = fg; fit(g, zh, `900 $px ${CN_SANS}`, tw, 66);
    g.fillText(zh, tcx, y + bh * 0.4);
    g.fillStyle = acc; fit(g, en, `bold $px ${SANS}`, tw + 50, 24);
    g.fillText(en, tcx + 25, y + bh * 0.82);
  } else {
    g.fillStyle = fg; fit(g, en, `900 $px ${SANS}`, tw, 50);
    g.fillText(en, tcx, y + bh * 0.42);
    g.fillStyle = acc; fit(g, zh, `bold $px ${SANS}`, tw + 50, 20);
    g.fillText(zh, tcx + 25, y + bh * 0.82);
  }
  // stall number plate (and the halal mark) at the top right
  g.fillStyle = '#ffffff'; g.fillRect(x + bw - 84, y + 12, 72, 30);
  g.fillStyle = '#1c1c1c'; g.font = `bold 20px ${SANS}`; g.fillText(no, x + bw - 48, y + 28);
  if (halal) { g.fillStyle = '#16632f'; g.beginPath(); g.arc(x + bw - 48, y + 72, 17, 0, Math.PI * 2); g.fill(); g.fillStyle = '#ffffff'; g.font = `bold 10px ${SANS}`; g.fillText('HALAL', x + bw - 48, y + 73); }
}

function fit(g, text, font, maxW, size) {
  let s = size;
  g.font = `${font.replace('$', s)}`;
  while (g.measureText(text).width > maxW && s > 10) { s -= 2; g.font = `${font.replace('$', s)}`; }
  return s;
}

/** the atlas, made once: the facade shader's boards and the night market's banners share it */
let signAtlas = null;
export const getSignAtlas = () => signAtlas ||= makeSignAtlas();
function makeSignAtlas() {
  const W = 2048, bw = W / SIGN_COLS, bh = 128, H = bh * SIGN_ROWS;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let rs = 7;
  const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
  for (let i = 0; i < SIGN_COUNT; i++) {
    const x = (i % SIGN_COLS) * bw, y = Math.floor(i / SIGN_COLS) * bh;
    const kind = i < 34 ? 'cn' : i < 44 ? 'latin' : 'modern';
    const st = STYLES[kind === 'modern' ? 2 + Math.floor(rnd() * 5) : kind === 'latin' ? [3, 4, 2, 6][i % 4] : Math.floor(rnd() * 5)];
    // board with a raised frame and a little sun-bleaching gradient
    g.fillStyle = st[3]; g.fillRect(x, y, bw, bh);
    g.fillStyle = st[0]; g.fillRect(x + 6, y + 6, bw - 12, bh - 12);
    const gr = g.createLinearGradient(0, y, 0, y + bh); gr.addColorStop(0, 'rgba(255,255,255,0.10)'); gr.addColorStop(1, 'rgba(0,0,0,0.18)');
    g.fillStyle = gr; g.fillRect(x + 6, y + 6, bw - 12, bh - 12);
    const cx = x + bw / 2;
    if (kind === 'cn') {
      const [en, zh] = SHOPS[i];
      g.fillStyle = st[1];
      fit(g, zh, `bold $px ${CN}`, bw - 60, 70);
      g.fillText(zh.split('').join(zh.length < 5 ? ' ' : ''), cx, y + bh * 0.42);
      g.fillStyle = st[2];
      fit(g, en, 'bold $px Georgia, "Times New Roman", serif', bw - 50, 24);
      g.fillText(en, cx, y + bh * 0.82);
    } else if (kind === 'latin') {
      const en = LATIN[i - 34];
      g.fillStyle = st[1];
      fit(g, en, 'bold $px Georgia, "Times New Roman", serif', bw - 50, 50);
      g.fillText(en, cx, y + bh * 0.5);
      g.fillStyle = st[2]; g.fillRect(x + 40, y + bh * 0.82, bw - 80, 3);
    } else {
      const en = MODERN[i - 44];
      g.fillStyle = st[1];
      fit(g, en, '900 $px "Arial Black", "Helvetica Neue", Arial, sans-serif', bw - 50, 56);
      g.fillText(en, cx, y + bh * 0.52);
    }
  }
  // painted block-number glyphs: white paint mask in alpha, coloured in the shader. Heavy grotesque (HDB's numerals are
  // fat sans-serif signwriting), stroked a little fatter still so they hold up as small as a phone draws them
  const dy = 15 * bh, dw = W / BLOCK_GLYPHS.length;
  g.clearRect(0, dy, W, bh);
  g.fillStyle = g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.lineJoin = 'round';
  g.font = `bold ${Math.round(bh * 0.86)}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  for (let d = 0; d < BLOCK_GLYPHS.length; d++) {
    const ch = BLOCK_GLYPHS[d], x = d * dw + dw / 2, y = dy + bh * 0.55;
    g.fillText(ch, x, y); g.strokeText(ch, x, y);
  }
  // the hawker centre: stall lightboxes, the tray-return board, the NEA grade sticker (a square cell at the left)
  const cell = i => [(i % SIGN_COLS) * bw, Math.floor(i / SIGN_COLS) * bh];
  FOOD.forEach((f, k) => foodBoard(g, ...cell(FOOD_FIRST + k), bw, bh, f, rnd));
  {
    const [x, y] = cell(FOOD_FIRST + FOOD_COUNT);
    g.fillStyle = '#d9d9d4'; g.fillRect(x, y, bw, bh); g.fillStyle = '#145c36'; g.fillRect(x + 5, y + 5, bw - 10, bh - 10);
    dishPhoto(g, x + 9, y + 9, bh - 18, 'tray', rnd);
    g.textAlign = 'center'; g.fillStyle = '#ffffff'; fit(g, 'TRAY RETURN', `900 $px ${SANS}`, bw - bh - 30, 46);
    g.fillText('TRAY RETURN', x + bh + (bw - bh) / 2, y + bh * 0.38);
    g.fillStyle = '#dff2e4'; fit(g, '托盘回收处 · CLEAN TABLE', `bold $px ${CN_SANS}`, bw - bh - 30, 26);
    g.fillText('托盘回收处 · CLEAN TABLE', x + bh + (bw - bh) / 2, y + bh * 0.78);
  }
  {
    const [x, y] = cell(FOOD_FIRST + FOOD_COUNT + 1);
    g.fillStyle = '#ffffff'; g.fillRect(x, y, bh, bh);
    g.strokeStyle = '#1d4f9c'; g.lineWidth = 10; g.strokeRect(x + 8, y + 8, bh - 16, bh - 16);
    g.fillStyle = '#1d4f9c'; g.font = `900 78px ${SANS}`; g.fillText('A', x + bh / 2, y + bh * 0.5);
    g.font = `bold 13px ${SANS}`; g.fillText('NEA', x + bh / 2, y + bh * 0.86);
  }
  // the night market's banners, half a cell each: dish photo at the left, the name big, a subtitle under it
  PASAR_FOOD.forEach(([en, sub, bg, fg, acc, dish], k) => {
    const [x, y0] = cell(PASAR_FIRST + (k >> 1)), y = y0 + (k & 1) * 64, h = 64;
    g.fillStyle = '#f2f0ea'; g.fillRect(x, y, bw, h); g.fillStyle = bg; g.fillRect(x + 3, y + 3, bw - 6, h - 6);
    dishPhoto(g, x + 6, y + 6, h - 12, dish, rnd);
    g.textAlign = 'center'; g.fillStyle = fg; fit(g, en, `900 $px ${SANS}`, bw - h - 24, 34);
    g.fillText(en, x + h + (bw - h) / 2, y + 23);
    g.fillStyle = acc; fit(g, sub, `bold $px ${CN_SANS}`, bw - h - 30, 15);
    g.fillText(sub, x + h + (bw - h) / 2, y + 49);
  });
  foodBoard(g, ...cell(TIAN_TIAN), bw, bh, ['天天海南鸡饭', 'TIAN TIAN HAINANESE CHICKEN RICE', '#f6b21a', '#9c1518', '#1c1c1c', 'chicken', '#01-10', 0], rnd);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  return tex;
}

// Words bent in neon tube over the shopfronts at night (world/nightglow.js): the bar-street staples, and what this
// city's founders drink to
export const NEON_WORDS = [
  'BAR', 'KTV', 'LIVE BAND', '酒吧', 'OPEN 24H', 'SERIES A BAR', 'PIVOT CLUB', 'HAPPY HOUR',
  '卡拉OK', 'SHIOK!', 'BURN RATE', 'COCKTAILS', 'KIASU KTV', '火锅', 'SEED ROUND', 'ATAS BAR',
];
export const NEON_COLS = 2, NEON_ROWS = 8; // cells of 256 x 64
// The words down the blade signs, one upright character under the other, by length: a blade holds 2, 3 or 4 of them
export const NEON_BLADES = [['酒吧', '茶室', '啤酒', '海鲜'], ['BAR', 'KTV', 'PUB', '肉骨茶'], ['卡拉OK', 'LIVE', 'CLUB', 'BEER']];
const BLADE_GLYPHS = [...new Set(NEON_BLADES.flat().flatMap(w => Array.from(w)))];
export const NEON_BLADE_ROWS = Math.ceil(BLADE_GLYPHS.length / 8); // cells of 64 x 64 under the words, 8 a row
/** GLSL: BLADE[((len - 2) * 4 + word) * 4 + char] = the character's glyph cell */
export const NEON_BLADE_GLSL = `const float BLADE[48] = float[48](${NEON_BLADES.flat().flatMap(w => { const g = Array.from(w).map(c => BLADE_GLYPHS.indexOf(c)); return [...g, ...Array(4 - g.length).fill(0)]; }).map(i => i.toFixed(1)).join(', ')});`;

/** The neon words as a coverage mask (R8, 2 x 8 cells of 256 x 64, then the blades' characters in cells of 64 x 64;
 * mip-mapped: far away a word is its average glow) */
export function makeNeonWordAtlas() {
  const W = 256 * NEON_COLS, H = 64 * (NEON_ROWS + NEON_BLADE_ROWS);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  NEON_WORDS.forEach((w, i) => {
    const x = (i % NEON_COLS) * 256 + 128, y = Math.floor(i / NEON_COLS) * 64 + 33;
    // tube-weight strokes (~6 px at 40 px letters), a little air round each word so mips never bleed into the next
    const cjk = /[^\x00-\x7f]/.test(w);
    fit(g, w, cjk ? `$px ${CN}` : '600 $px "Avenir Next", "Helvetica Neue", Arial, sans-serif', 228, 42);
    g.fillText(w, x, y);
  });
  BLADE_GLYPHS.forEach((ch, i) => {
    const x = (i % 8) * 64 + 32, y = (NEON_ROWS + Math.floor(i / 8)) * 64 + 33;
    fit(g, ch, /[^\x00-\x7f]/.test(ch) ? `$px ${CN}` : '600 $px "Avenir Next", "Helvetica Neue", Arial, sans-serif', 44, 44);
    g.fillText(ch, x, y);
  });
  const rgba = g.getImageData(0, 0, W, H).data, px = new Uint8Array(W * H);
  for (let i = 0; i < px.length; i++) px[i] = rgba[i * 4];
  c.width = c.height = 0;
  const tex = new THREE.DataTexture(px, W, H, THREE.RedFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
  tex.flipY = false; tex.needsUpdate = true; tex.userData.releaseSource = true;
  return tex;
}
