import fs from 'node:fs';
import sharp from 'sharp';

// 从设定图 reference.png 提取动作帧，整理成硬边、固定色板的像素图集 sprites.png，并生成 skin.json。
// 加 --preview <文件> [帧名…] 只存一张放大的检查图，不写皮肤文件。
const dir = new URL('../../skins/blue-whale/', import.meta.url);
const atlasName = 'sprites.png';
// 原图没有严格的像素网格。每帧的 step 按头部大小定标，再细分，脸上的五官才放得下。
const density = 1.5;
const unit = 0.62 / density;

const palette = {
  k: '#10164a', n: '#23307a', d: '#33479a', b: '#465fb9', l: '#6c86d8', // 描边 → 头发亮部
  c: '#6cb4e8', a: '#b4e2f7', // 发梢
  w: '#ffffff', g: '#d3d5ec', // 布料
  s: '#ffeadb', p: '#fbc8ba', r: '#ec8683', // 皮肤、腮红、嘴
  y: '#f6b23c',
  i: '#3d7ccb', // 虹膜，只用于手绘的眼睛
};
const keys = Object.keys(palette);
const colors = keys.map((k) => [1, 3, 5].map((i) => parseInt(palette[k].slice(i, i + 2), 16)));
const EMPTY = '_';

const { data: source, info } = await sharp(new URL('reference.png', dir).pathname).removeAlpha().raw().toBuffer({ resolveWithObject: true });

/**
 * crop、contact、holes、polygon 都用设定图坐标。
 * contact 是 [中心 x, 接触线 y]，省略 y 时取清理后的最低点；坐姿的接触线在臀部。
 * hole 是呆毛环内要挖空的范围。环底的描边有缺口，不限定范围会漏进白色头饰。
 * shadow 以下的淡蓝色是地面投影。effects 保留爱心等与身体不相连的图案。
 * face 是脸上的一点。look 是手工定位的五官，坐标为输出像素。
 */
const frames = {
  neutral: { crop: [343, 204, 78, 92], step: 2.45, contact: [382], hole: [363, 210, 20, 11], face: [382, 253], look: { eyes: [[15, 26], [27, 26]], mouth: [23, 33, 'small'] } },
  walk0: { crop: [640, 50, 66, 91], step: 2.3, contact: [669], hole: [656, 55, 13, 8], shadow: 133, face: [656, 93], look: { eyes: [[11, 22]], lids: 'side', mouth: [9, 29, 'profile'] } },
  walk1: { crop: [706, 50, 66, 91], step: 2.3, contact: [733], hole: [720, 55, 14, 8], shadow: 133, face: [721, 93], look: { eyes: [[10, 22]], lids: 'side', mouth: [7, 29, 'profile'] } },
  walk2: { crop: [772, 50, 63, 91], step: 2.3, contact: [799], hole: [785, 54, 14, 8], shadow: 133, face: [787, 93], look: { eyes: [[10, 22]], lids: 'side', mouth: [7, 29, 'profile'] } },
  walk3: { crop: [835, 50, 68, 91], step: 2.3, contact: [864], hole: [849, 55, 15, 8], shadow: 133, face: [851, 93], look: { eyes: [[10, 22]], lids: 'side', mouth: [8, 29, 'profile'] } },
  love: { crop: [545, 874, 94, 102], step: 2.45, contact: [595], hole: [577, 893, 17, 8], effects: true, face: [595, 932], look: { eyes: [[22, 32], [34, 32]], lids: 'smile', mouth: [29, 36, 'smile'] } },
  book: { crop: [1230, 370, 95, 96], step: 2.55, contact: [1269], hole: [1252, 376, 19, 11], face: [1269, 418], look: { eyes: [[13, 26], [26, 26]], mouth: [22, 33, 'small'] } },
  laptop: { crop: [1062, 883, 98, 94], step: 2.35, contact: [1102], hole: [1084, 893, 19, 10], face: [1098, 935], look: { eyes: [[18, 31], [29, 31]], lids: 'smile', mouth: [24, 36, 'open'] } },
  think: { crop: [1128, 373, 89, 94], step: 2.5, contact: [1163], hole: [1146, 380, 19, 10], face: [1163, 422], look: { eyes: [[11, 25], [24, 25]], mouth: [19, 32, 'open'] },
    polygon: [[1128, 373], [1186, 373], [1191, 391], [1217, 401], [1217, 467], [1128, 467]] },
  // 鼠标指针压着头饰右侧，沿两者的缝隙裁开，不能切到头饰描边。
  held: { crop: [453, 723, 99, 80], step: 2.4, contact: [494], hole: [484, 729, 17, 9], face: [494, 768], look: { eyes: [[17, 25], [29, 25]], mouth: [25, 32, 'small'] },
    polygon: [[453, 723], [511, 723], [512, 741], [519, 747], [524, 757], [532, 768], [552, 768], [552, 803], [453, 803]] },
  jump: { crop: [1010, 529, 93, 99], step: 2.33, contact: [1051], hole: [1035, 535, 18, 10], face: [1051, 578], look: { eyes: [[17, 26], [30, 26]], mouth: [25, 32, 'open'] } },
  tumble: { crop: [1220, 737, 101, 63], step: 2.35, contact: [1269], face: [1259, 775],
    polygon: [[1220, 737], [1264, 737], [1270, 742], [1298, 743], [1321, 746], [1321, 800], [1220, 800]] },
  crouch: { crop: [578, 706, 98, 94], step: 2.35, contact: [626], hole: [612, 725, 16, 10], face: [627, 768], look: { eyes: [[22, 32], [35, 32]], mouth: [30, 39, 'smile'] } },
  prone: { crop: [544, 386, 116, 78], step: 2.4, contact: [584], hole: [565, 394, 19, 12], face: [580, 437], look: { eyes: [[13, 29], [26, 29]], mouth: [21, 36, 'open'] } },
  stretch: { crop: [901, 366, 96, 101], step: 2.4, contact: [948], hole: [920, 371, 19, 13], face: [946, 414], look: { eyes: [[19, 28], [30, 27]], lids: 'smile', mouth: [26, 33, 'smile'] },
    polygon: [[901, 366], [962, 366], [966, 394], [997, 400], [997, 467], [901, 467]] },
  sit: { crop: [339, 372, 86, 96], step: 2.45, contact: [379, 454], hole: [366, 381, 15, 8], face: [380, 424], look: { eyes: [[16, 28], [28, 28]], mouth: [24, 35, 'smile'] } },
  swing: { crop: [432, 370, 102, 98], step: 2.45, contact: [482, 448], hole: [467, 375, 19, 11], face: [482, 418], look: { eyes: [[22, 25], [34, 25]], mouth: [29, 32, 'smile'] } },
  peek: { crop: [841, 719, 102, 79], step: 2.33, contact: [875], hole: [861, 725, 17, 8], face: [870, 767], look: { eyes: [[9, 23], [19, 23]], lids: 'tilted', mouth: [15, 30, 'smile'] },
    polygon: [[841, 719], [943, 719], [943, 786], [928, 786], [928, 792], [847, 792], [847, 789], [841, 789]] },
  surprised: { crop: [730, 201, 85, 96], step: 2.45, contact: [770], hole: [751, 205, 20, 13], face: [770, 250], look: { eyes: [[16, 26], [28, 26]], mouth: [23, 33, 'open'] },
    polygon: [[730, 201], [785, 201], [789, 221], [815, 229], [815, 297], [730, 297]] },
  cheer: { crop: [890, 540, 115, 103], step: 2.4, contact: [943], hole: [933, 559, 18, 10], effects: true, face: [942, 602], look: { eyes: [[26, 35], [37, 36]], lids: 'smile', mouth: [32, 40, 'open'] } },
};

function inside(polygon, x, y) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[j];
    if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

function nearest(c) {
  let best = 0, least = Infinity;
  colors.forEach((q, i) => {
    if (keys[i] === 'i') return;
    const red = (q[0] + c[0]) / 2, r = q[0] - c[0], g = q[1] - c[1], b = q[2] - c[2];
    const d = (2 + red / 256) * r * r + 4 * g * g + (2 + (255 - red) / 256) * b * b;
    if (d < least) { least = d; best = i; }
  });
  return best;
}

/** 去掉与外部连通的纸色，再按每格里占比最多的颜色落到色板上。取平均会把描边和布料混成灰边。 */
function pixelate({ crop: [ox, oy, w, h], step, hole, polygon, shadow }) {
  const at = (i) => { const o = ((oy + Math.floor(i / w)) * info.width + ox + i % w) * 3; return [source[o], source[o + 1], source[o + 2]]; };
  const solid = new Uint8Array(w * h).fill(1);
  if (polygon) for (let i = 0; i < solid.length; i++) solid[i] = inside(polygon, ox + i % w + 0.5, oy + Math.floor(i / w) + 0.5) ? 1 : 0;
  const paper = (i) => {
    if (!solid[i]) return true;
    const c = at(i), lo = Math.min(...c), hi = Math.max(...c);
    return (lo > 180 && hi - lo < 40) || (lo > 135 && hi - lo < 16)
      || (shadow !== undefined && oy + Math.floor(i / w) >= shadow && lo > 110 && c[2] > c[0] + 20);
  };
  const seen = new Uint8Array(w * h), stack = [];
  const push = (i) => { if (!seen[i] && paper(i)) { seen[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (stack.length) {
    const i = stack.pop(), x = i % w;
    solid[i] = 0;
    if (x) push(i - 1);
    if (x + 1 < w) push(i + 1);
    if (i >= w) push(i - w);
    if (i + w < solid.length) push(i + w);
  }
  if (hole) for (let y = hole[1] - oy; y < hole[1] - oy + hole[3]; y++) for (let x = hole[0] - ox; x < hole[0] - ox + hole[2]; x++) {
    const c = at(y * w + x), lo = Math.min(...c);
    if (lo > 145 && Math.max(...c) - lo < 75) solid[y * w + x] = 0;
  }
  const cell = step / density, W = Math.round(w / cell), H = Math.round(h / cell);
  const grid = Array.from({ length: H }, () => Array(W).fill(EMPTY));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x0 = i * w / W, x1 = (i + 1) * w / W, y0 = j * h / H, y1 = (j + 1) * h / H;
    const votes = new Float64Array(colors.length);
    let area = 0, covered = 0;
    for (let y = Math.floor(y0); y < Math.min(h, Math.ceil(y1)); y++) for (let x = Math.floor(x0); x < Math.min(w, Math.ceil(x1)); x++) {
      const part = (Math.min(x + 1, x1) - Math.max(x, x0)) * (Math.min(y + 1, y1) - Math.max(y, y0));
      area += part;
      if (!solid[y * w + x]) continue;
      covered += part;
      const c = at(y * w + x);
      votes[nearest(c)] += part * (Math.max(...c) < 110 ? 1.25 : 1); // 细描边略微加权，避免断线
    }
    if (covered / area >= 0.5) grid[j][i] = keys[votes.indexOf(Math.max(...votes))];
  }
  return grid;
}

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const AROUND = [...SIDES, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const get = (grid, x, y) => grid[y]?.[x] ?? EMPTY;

function region(grid, x, y, match) {
  const cells = [], seen = new Set(), stack = [[x, y]];
  while (stack.length) {
    const [i, j] = stack.pop(), id = `${i},${j}`;
    if (seen.has(id) || get(grid, i, j) === EMPTY || !match(get(grid, i, j))) continue;
    seen.add(id);
    cells.push([i, j]);
    for (const [dx, dy] of SIDES) stack.push([i + dx, j + dy]);
  }
  return cells;
}

function regions(grid, match) {
  const seen = new Set(), out = [];
  grid.forEach((row, y) => row.forEach((_, x) => {
    if (seen.has(`${x},${y}`)) return;
    const cells = region(grid, x, y, match);
    for (const c of cells) seen.add(`${c[0]},${c[1]}`);
    if (cells.length) out.push(cells);
  }));
  return out;
}

function clean(grid, { crop, effects, face, look, step }) {
  const paint = (cells, key) => { for (const [x, y] of cells) grid[y][x] = typeof key === 'string' ? key : key(grid[y][x]); };
  const parts = regions(grid, () => true).sort((a, b) => b.length - a.length);
  const body = new Set(parts[0].map(String));
  // 虚线、速度线、说明文字不属于角色；爱心等图案由 effects 保留。
for (const p of parts.slice(1)) {
    const main = [...'ry'].find((k) => p.filter(([x, y]) => grid[y][x] === k).length > 5);
    paint(p, effects && main ? main : EMPTY);
  }
  // 描边和皮肤交界处会混出红点；嘴由 look 重画，翻滚帧的脸是斜的，保留原图的嘴。
  for (const id of body) {
    const [x, y] = id.split(',').map(Number);
    if (grid[y][x] === 'r' && (look || SIDES.some(([dx, dy]) => !'spr'.includes(get(grid, x + dx, y + dy))))) grid[y][x] = 'p';
  }
  // 轮廓最外圈统一成深色描边；描边外多出来的浅色碎点删掉。
  for (let pass = 0; pass < 2; pass++) {
    const edits = [];
    for (const id of body) {
      const [x, y] = id.split(',').map(Number), c = grid[y][x];
      if (c === EMPTY || 'knd'.includes(c)) continue;
      const open = SIDES.filter(([dx, dy]) => get(grid, x + dx, y + dy) === EMPTY).length;
      if (!open || (c === 'b' && open < 2)) continue;
      edits.push([x, y, open >= 2 ? EMPTY : 'k']);
    }
    for (const [x, y, c] of edits) grid[y][x] = c;
  }
  for (const id of body) {
    const [x, y] = id.split(',').map(Number);
    if ('bd'.includes(grid[y][x]) && SIDES.some(([dx, dy]) => get(grid, x + dx, y + dy) === EMPTY)) grid[y][x] = 'n';
  }
  // 鞋底下剩的一两格投影会把整个人垫高。
  for (let y = grid.length - 1; grid[y].filter((c) => c !== EMPTY).length < 4; y--) grid[y].fill(EMPTY);
  // 皮肤和布料在原图里互相串色，按所在的色块统一。
  const fx = Math.floor((face[0] - crop[0]) * density / step), fy = Math.floor((face[1] - crop[1]) * density / step);
  const skin = region(grid, fx, fy, (c) => 'wgspr'.includes(c));
  const skinIds = new Set(skin.map(String));
  paint(skin, (c) => c === 'w' || c === 'g' ? 's' : c);
  for (const p of regions(grid, (c) => 'wgsp'.includes(c))) {
    if (p.length < 30 || skinIds.has(String(p[0]))) continue;
    paint(p, (c) => c === 's' ? 'w' : c === 'p' ? 'g' : c);
  }
  // 单格噪点跟随周围的多数颜色。
  const before = grid.map((r) => [...r]);
  before.forEach((row, y) => row.forEach((c, x) => {
    if (c === EMPTY || skinIds.has(`${x},${y}`)) return;
    const count = {};
    for (const [dx, dy] of AROUND) { const n = get(before, x + dx, y + dy); count[n] = (count[n] ?? 0) + 1; }
    if (count[c]) return;
    const [top, n] = Object.entries(count).filter(([k]) => k !== EMPTY).sort((a, b) => b[1] - a[1])[0] ?? [];
    if (n >= 3) grid[y][x] = top;
  }));
}

// 五官在这个尺寸下只有几格，自动取色总会出杂点，照着原图手绘。第一只在画面左边，第二只在右边。
// 原图的眼睛是上深下亮的一整块蓝，不画眼白和白色高光，否则会像在瞪人。
const LIDS = {
  open: [
    ['.kkkkk', 'kkkkkn', 'ksnkin', 'ssniii', 'ssdiil', 'sssils'],
    ['kkkkk.', 'nkkkkk', 'niknsk', 'iiinss', 'liidss', 'slisss'],
  ],
  // 歪头侧看：左眼窄，右眼略低，两眼都看向画面右边。睫毛内侧不能压低，否则显得凶。
  tilted: [
    ['......', 'skkkks', 'kkkkns', 'ksnkis', 'ssniis', 'sssils', 'ssssss'],
    ['..bbbb', 'skkkks', 'skkkkk', 'snkisk', 'sniiss', 'sdilss', 'ssllss'],
  ],
  down: [
    ['.ssss.', '.sssss', 'ksssss', 'kkssks', 'sskkks', 'ssssss'],
    ['.ssss.', 'sssss.', 'sssssk', 'skssk.', 'skkkss', 'ssssss'],
  ],
  smile: [
    ['sskkks', 'skkkkk', 'kkssss', 'ssssss'],
    ['skkkss', 'kkkkks', 'sssskk', 'ssssss'],
  ],
  side: [['kkkk', 'kkks', 'nkis', 'niis', 'sils']],
};
const MOUTHS = { small: ['rr'], smile: ['r..r', '.rr.'], open: ['rrrr', 'prrp'], profile: ['r'] };

function drawFace(grid, { eyes, lids = 'open', mouth }) {
  const skin = (c) => 'spr'.includes(c);
  const [first, last] = [eyes[0], eyes.at(-1)];
  const x0 = first[0], x1 = last[0] + 5, y0 = Math.min(first[1], last[1]);
  // 先抹平五官附近的杂色，再画眼睛、腮红和嘴。
  for (let y = y0 - 1; y < y0 + 11; y++) for (let x = x0; x <= x1; x++) {
    const c = get(grid, x, y);
    const oldEye = y > y0 + 1 && y < y0 + 8 && 'nldbcagw'.includes(c)
      && region(grid, x, y, (k) => 'nldbcagw'.includes(k)).length < 16;
    if (skin(c) || oldEye || (c === 'k' && y < y0 && lids === 'smile')) grid[y][x] = 's';
  }
  // 刘海缝里露出的额头。
  for (let y = y0 - 5; y < y0; y++) for (let x = x0; x <= x1; x++) {
    const c = get(grid, x, y);
    if (c === 'w' || c === 'g') grid[y][x] = c === 'w' ? 's' : 'p';
  }
  // 脖子和脸同色时像尖下巴，用领口的深色隔开。
  if (eyes.length === 2) for (let y = y0 + 8; y < y0 + 13; y++) {
    const middle = Math.round((x0 + x1) / 2);
    for (let x = middle - 3; x <= middle + 3; x++) {
      if (!skin(get(grid, x, y))) continue;
      let from = x, to = x;
      while (skin(get(grid, from - 1, y))) from--;
      while (skin(get(grid, to + 1, y))) to++;
      if (to - from < 7) for (let i = from; i <= to; i++) grid[y][i] = 'k';
      x = to;
    }
  }
  eyes.forEach(([x, y], i) => stamp(grid, [x, y], LIDS[lids][i]));
  const tint = (x, y, rows) => rows.forEach((row, j) => [...row].forEach((c, i) => { if (c !== '.' && skin(get(grid, x + i, y + j))) grid[y + j][x + i] = c; }));
  if (eyes.length === 2) {
    const below = lids === 'smile' ? 3 : 6;
    tint(first[0], first[1] + below, ['pppp', '.pp.']);
    tint(last[0] + 2, last[1] + below, ['pppp', '.pp.']);
  } else tint(x0, y0 + 6, ['pp']);
  if (mouth) tint(mouth[0], mouth[1], MOUTHS[mouth[2]]);
}

function stamp(grid, [x, y], rows) {
  rows.forEach((row, j) => [...row].forEach((c, i) => { if (c !== '.') grid[y + j][x + i] = c; }));
}

frames.blink = { ...frames.neutral, look: { ...frames.neutral.look, lids: 'down' } };

const sprites = {};
for (const [name, frame] of Object.entries(frames)) {
  const grid = pixelate(frame);
  clean(grid, frame);
  if (frame.look) drawFace(grid, frame.look);
  sprites[name] = grid;
}

const encode = (grid, scale = 1) => {
  const w = grid[0].length, h = grid.length, rgba = Buffer.alloc(w * h * 4);
  grid.forEach((row, y) => row.forEach((c, x) => { if (c !== EMPTY) rgba.set([...colors[keys.indexOf(c)], 255], (y * w + x) * 4); }));
  return sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).resize(w * scale, h * scale, { kernel: 'nearest' }).png().toBuffer();
};

const preview = process.argv.indexOf('--preview');
if (preview > 0) {
  const only = process.argv.slice(preview + 2), scale = only.length ? 12 : 5, items = [];
  let x = 0, y = 0, line = 0;
  for (const [name, grid] of Object.entries(sprites)) {
    if (only.length && !only.includes(name)) continue;
    const w = grid[0].length * scale + 10, h = grid.length * scale + 10;
    if (x + w > 1600) { x = 0; y += line; line = 0; }
    items.push({ input: await encode(grid, scale), left: x, top: y });
    x += w; line = Math.max(line, h);
  }
  await sharp({ create: { width: 1600, height: y + line, channels: 3, background: '#9aa58f' } }).composite(items).png().toFile(process.argv[preview + 1]);
  process.exit();
}

// 去掉每帧四周的空白，再排进图集；相邻帧留 2 像素空隙。
const placed = {};
const atlasWidth = 320, gap = 2;
let left = gap, top = gap, shelf = 0;
for (const [name, grid] of Object.entries(sprites)) {
  const rows = grid.map((r, y) => r.some((c) => c !== EMPTY) ? y : -1).filter((y) => y >= 0);
  const cols = grid[0].map((_, x) => grid.some((r) => r[x] !== EMPTY) ? x : -1).filter((x) => x >= 0);
  const [x0, x1, y0, y1] = [cols[0], cols.at(-1) + 1, rows[0], rows.at(-1) + 1];
  const w = x1 - x0, h = y1 - y0;
  if (left + w + gap > atlasWidth) { left = gap; top += shelf + gap; shelf = 0; }
  const { crop, step, contact: [cx, cy] } = frames[name], scale = density / step;
  const anchor = [Math.round((cx - crop[0]) * scale) - x0, cy === undefined ? h : Math.round((cy - crop[1]) * scale) - y0];
  placed[name] = { grid: grid.slice(y0, y1).map((r) => r.slice(x0, x1)), crop: [left, top, w, h], anchor };
  left += w + gap;
  shelf = Math.max(shelf, h);
}
await sharp({ create: { width: atlasWidth, height: top + shelf + gap, channels: 4, background: '#0000' } })
  .composite(await Promise.all(Object.values(placed).map(async ({ grid, crop }) => ({ input: await encode(grid), left: crop[0], top: crop[1] }))))
  .png({ palette: true, compressionLevel: 9 }).toFile(new URL(atlasName, dir).pathname);

const motion = (names, extra = {}) => ({
  src: atlasName, height: 1,
  frames: names.map((name) => {
    const { crop, anchor } = placed[name];
    return { crop, registration: [crop[0] + anchor[0], crop[1] + anchor[1], round(unit)] };
  }),
  ...extra,
});
function round(n) { return Math.round(n * 1e4) / 1e4; }
const facingLeft = { directional: true, facing: -1 };
const { crop: idle, anchor: [idleX] } = placed.neutral;
const walk = ['walk0', 'walk1', 'walk2', 'walk3'];
const skin = {
  id: 'blue-whale',
  name: 'DeepSeek',
  category: 'humanoid',
  description: '深海女仆鲸鱼娘的原图像素帧，保留蓝色长发、环形呆毛、白色女仆头饰、鳍耳、围裙与鲸尾。',
  grid: [20, 24],
  render: 'sprite',
  windowPlay: true,
  palette: { body: '#475eaa' },
  actions: ['laptop', 'read', 'think', 'perch', 'peek', 'hop'],
  parts: [{
    id: 'body', role: 'body',
    rect: [10 - idleX * unit, 24 - idle[3] * unit, idle[2] * unit, idle[3] * unit].map(round),
    image: { src: atlasName, crop: idle },
    closedImage: { src: atlasName, crop: placed.blink.crop },
  }],
  motions: {
    walk: motion(walk, { ...facingLeft, fps: 6 }),
    love: motion(['love']),
    read: motion(['book']),
    laptop: motion(['laptop']),
    think: motion(['think']),
    held: motion(['held'], facingLeft),
    air: motion(['jump']),
    roll: motion(['tumble']),
    land: motion(['crouch']),
    hero: motion(['crouch']),
    splat: motion(['prone']),
    cling: motion(walk, { ...facingLeft, fps: 3 }),
    stretch: motion(['neutral', 'stretch', 'stretch', 'neutral'], { fps: 1.25, loop: false }),
    perch: motion(['sit', 'swing'], { fps: 2 }),
    peek: motion(['peek'], facingLeft),
    balance: motion(['stretch'], { directional: true, facing: 1 }),
    stumble: motion(['surprised', 'crouch'], { fps: 2.5, loop: false }),
    hop: motion(['crouch']),
    windowLeap: motion(['jump']),
    windowLand: motion(['cheer']),
    windowDrop: motion(['surprised', 'jump'], { fps: 2.6, loop: false }),
  },
};
fs.writeFileSync(new URL('skin.json', dir), JSON.stringify(skin, null, 2) + '\n');
