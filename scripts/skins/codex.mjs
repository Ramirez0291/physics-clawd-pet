import { writeSkin } from './inbetweens.mjs';

const core = 'core.png';
const armor = 'guard.png';
const physics = 'physics.png';
const rightActions = 'right.png';
const rightSteps = 'walk-right.png';
const grid = [20, 25];
const unit = 0.073;

// 横向按两脚或臀部居中，纵向落在鞋底、手掌或标题栏的坐姿接触点。
function frame(src, [left, top, right, bottom], x, y, scale = 1) {
  return {
    src,
    crop: [left, top, right - left, bottom - top],
    registration: [x, y, unit * scale],
  };
}
const base = frame(core, [70, 14, 303, 345], 191, 345);
// 闭眼立绘与睁眼立绘使用相同的裁片尺寸、中心和鞋底高度。
const blink = { src: core, crop: [427, 14, 233, 331] };
const shy = frame(core, [789, 14, 1019, 348], 905, 345);
const lookLeft = frame(core, [1150, 14, 1381, 348], 1263, 345);
const walk = [
  frame(core, [85, 369, 325, 703], 175, 700),
  frame(core, [447, 370, 676, 706], 535, 703),
  frame(core, [799, 370, 1049, 703], 896, 700),
  frame(core, [1158, 370, 1393, 706], 1252, 703),
];
const walkRight = [
  frame(rightSteps, [40, 72, 494, 605], 310, 602, 0.62),
  frame(rightSteps, [588, 68, 1031, 609], 837, 606, 0.62),
  frame(rightSteps, [1125, 71, 1582, 613], 1383, 610, 0.62),
  frame(rightSteps, [1671, 71, 2123, 613], 1934, 610, 0.62),
];
// 图集从左到右、从上到下。每张都是完整的翻页姿势。
const read = Array.from({ length: 8 }, (_, i) => {
  const x = Math.round(i % 4 * 1774 / 4);
  const y = i < 4 ? 0 : 443;
  return {
    ...frame('read-turn.png', [x + 31, y + 8, x + 412, y + 435], x + 216, y + 430, 0.0542 / unit),
    alphaCutoff: 24,
  };
});
const write = frame(core, [399, 739, 687, 1058], 535, 1055);
const laptop = frame(core, [757, 739, 1048, 1058], 897, 1055);
const think = frame(core, [1157, 721, 1366, 1066], 1261, 1063, 0.97);

const raise = frame(armor, [70, 10, 307, 349], 190, 346);
const brace = frame(armor, [428, 10, 660, 349], 544, 346);
const block = frame(armor, [778, 12, 1024, 349], 896, 346);
const spent = frame(armor, [1142, 9, 1374, 349], 1260, 346);
const scratch = frame(armor, [399, 362, 694, 691], 533, 688, 0.96);
const type = frame(armor, [753, 362, 1050, 693], 897, 690, 0.96);
const lookRight = frame(armor, [1145, 359, 1378, 697], 1262, 694);
const wince = frame(armor, [65, 720, 321, 1071], 187, 1068, 0.96);
const check = frame(armor, [418, 719, 663, 1071], 538, 1068, 0.96);
const coin = frame(armor, [753, 723, 1044, 1069], 893, 1066, 0.93);
const stockWin = frame(armor, [1103, 724, 1412, 1069], 1248, 1066, 0.93);

const sit = frame(physics, [71, 7, 310, 369], 182, 264, 0.97);
const swing = frame(physics, [421, 7, 663, 360], 534, 264, 0.97);
const peek = frame(physics, [764, 48, 1028, 332], 886, 329, 0.96);
const balance = frame(physics, [1097, 14, 1398, 345], 1276, 342, 0.98);
const crouch = frame(physics, [51, 415, 315, 691], 177, 688, 0.98);
const leap = frame(physics, [397, 367, 705, 690], 539, 687, 0.98);
const victory = frame(physics, [752, 357, 1011, 701], 886, 698, 0.95);
const fall = frame(physics, [1092, 389, 1415, 684], 1279, 681, 0.97);
const stretch = frame(physics, [53, 711, 305, 1071], 181, 1068, 0.97);
const stretchGuides = [
  frame('stretch-guides.png', [77, 24, 467, 631], 277, 626, 0.557),
  frame('stretch-guides.png', [621, 24, 1010, 631], 820, 626, 0.557),
  frame('stretch-guides.png', [1164, 24, 1554, 631], 1364, 626, 0.557),
  frame('stretch-guides.png', [1707, 24, 2097, 631], 1907, 626, 0.557),
];
const held = frame(physics, [422, 708, 639, 1056], 531, 1053, 0.97);
const roll = frame(physics, [739, 755, 997, 1021], 867, 1011, 0.96);
const splat = frame(physics, [1054, 792, 1429, 1039], 1244, 1036, 0.98);
const peekRight = frame(rightActions, [486, 477, 791, 863], 662, 860, 0.8);
const leapRight = frame(rightActions, [928, 444, 1278, 833], 1132, 830, 0.8);

function motion(frames, options = {}) {
  const src = frames[0].src;
  return {
    src, height: 1, ...options,
    frames: frames.map(({ src: frameSrc, ...region }) => frameSrc === src ? region : { ...region, src: frameSrc }),
  };
}
const left = { directional: true, facing: -1 };
const right = { directional: true, facing: 1 };
const once = { loop: false };
const { registration: [center, floor], ...body } = base;
const [x, y, w, h] = body.crop;

const skin = {
  id: 'codex',
  name: 'Codex · 白盾',
  category: 'humanoid',
  description: '白发守页骑士，写完第一稿就补边界条件。盾上的黑色交织纹旁总有一格额度亮着。',
  windowPlay: true,
  grid,
  render: 'sprite',
  laptop: 'lap',
  palette: { body: '#e6e3ed' },
  actions: ['laptop', 'read', 'write', 'think', 'stocks', 'coin', 'guard', 'perch', 'peek', 'hop'],
  parts: [{
    id: 'body', role: 'body', image: body, closedImage: blink,
    rect: [grid[0] / 2 - (center - x) * unit, grid[1] - (floor - y) * unit, w * unit, h * unit],
  }],
  motions: {
    glanceLeft: motion([lookLeft]),
    glanceRight: motion([lookRight]),
    wince: motion([wince]),
    walk: motion(walk, { ...left, fps: 5.5 }),
    walkRight: motion(walkRight, { ...right, fps: 5.5 }),
    cling: motion(walk, { ...left, fps: 4 }),
    clingRight: motion(walkRight, { ...right, fps: 4 }),
    love: motion([shy]),
    celebrate: motion([check, victory], { fps: 3.3, ...once }),
    read: motion([...Array.from({ length: 17 }, () => read[0]), ...read.slice(1)], { fps: 10 }),
    write: motion([write, write, scratch], { fps: 1.8 }),
    laptop: motion([laptop, type], { fps: 2.15 }),
    stockWin: motion([stockWin]),
    coin: motion([coin]),
    think: motion([think, think, lookRight], { fps: 1 }),
    guard: motion([raise, brace], { fps: 2.5, ...once }),
    guardSpent: motion([block, spent], { fps: 5, ...once }),
    held: motion([held]),
    air: motion([fall]),
    roll: motion([roll]),
    land: motion([crouch]),
    hero: motion([crouch, victory], { fps: 4.3, ...once }),
    splat: motion([splat]),
    stretch: motion([base, stretch, stretch, base], { fps: 1.25, ...once }),
    perch: motion([sit, swing], { fps: 1.85 }),
    peek: motion([peek], left),
    peekRight: motion([peekRight], right),
    balance: motion([balance]),
    stumble: motion([balance, crouch, spent], { fps: 4, ...once }),
    hop: motion([crouch]),
    windowLeap: motion([leap], left),
    windowLeapRight: motion([leapRight], right),
    windowLand: motion([crouch, victory], { fps: 5, ...once }),
    windowDrop: motion([balance, fall], { fps: 8, ...once }),
  },
};

writeSkin(skin, new URL('../../skins/codex/', import.meta.url), stretchGuides);
