// DeepSeek 官方 Logo 像素复刻版「求索鲸 · DeepSeek」：node scripts/skins/mini-whale.mjs [预览.png]
// 按原图精确采样拆件（#4f6dfe 纯正品牌蓝 + #ffffff 肚皮浪花负空间与虎鲸眉斑 + 独立可摇摆非对称尾叶与胸鳍 + 可眨眼小白点眼）；
// 平时在地面欢快果冻蹦跶（hopWalk），待机或思考时会一猛子扎进地下、只露出一截标志性分叉尾巴左右狂甩进行「深度求索」（dive）！

import { build, layer } from '../pixel-skin.mjs';

const palette = {
  blue: '#4f6dfe',
  white: '#ffffff',
  tear: '#9ec8ff',
};

const legend = {
  B: 'blue',
  W: 'white',
  T: 'tear',
};

// 主躯干（48×37 像素网格中的主体部分，朝右 facing: 1）：
// 完整保留原 Logo 左侧圆弧背脊、后掠小背鳍、左下新月白肚皮与卷起的海浪内鳍、面部斜白眉斑（已拆出右上尾叶与右下胸鳍供独立摆动）
const bodyRows = [
  '................................................',
  '.....................BBBBB......................',
  '............BBBBBBBBBBBBBB......................',
  '........BBBBBBBBBBBBBBBBB.......................',
  '......BBBBBBBBBBBBBBBBBBB.......................',
  '.....BBBBBBBBBBBBBBBBBBBBB......................',
  '....BBBBBBBBBBBBBBBBBBBBBBB.....................',
  '...BBBBBBBBBBBBBBBBBBBBBBBBB....................',
  '...BBBBBBBBBBBBBBBBBBBBBBBBBB...................',
  '..BBBBBBBBBBBBBBBBBBBBBBBBBBBB..................',
  '.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBB.................',
  '.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB................',
  '.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB...BBBB........',
  'BBBBWWWWBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB.......',
  'BBBWWWWWWWWBBBBBBBBBBBBWWWWWBBBBBBBBBBBBB.......',
  'BBBWWWWWWWWWWBBBBBBBBBWWWWWWWBBBBBBBBBBBB.......',
  'BBBWWWWWWWWWWWWBBBBBBBBBBBBWWWBBBBBBBBBBB.......',
  'BBBBWWWWWWWWWWWWBBBBBBBBBBBBWWWBBBBBBBBBB.......',
  'BBBBWWWWWWWWWWWWWBBBBBBBBBBBWWWWBBBBBBBBB.......',
  'BBBBWWWWWWWWWWWWWWBBBBBBBBBBWWWWBBBBBBBB........',
  'BBBBWWWWWWWWWWWWWWWBBBBBBBBBBWWWBBBBBBBB........',
  '.BBBBWWWWWWWWWWWWWWWBBBBBBBBBBBBBBBBBBB.........',
  '.BBBBWWWWWWWWWWWWWWWWBBBBBBBBBBBBBBBBBB.........',
  '.BBBBBWWWWWWWWWWWWWWWBBBBBBBBBBBBBBBBBB.........',
  '.BBBBBWWWWWWWWWWWWWWWWBBBBBBBBBBBBBBBB..........',
  '..BBBBBWWWWWWWWWWWWWWWWBBBBBBBBBBBBBB...........',
  '..BBBBBBWWWWWWWWWWWWWWWBBBBBBBBBBBBB............',
  '...BBBBBWWWWWWWWBBWWWWWWBBBBBBBBBBB.............',
  '...BBBBBBWWWWWWWBBBWWWWWWBBBBBBBBBB.............',
  '....BBBBBBWWWWWWBBBBBWWWWWBBBBBBBB..............',
  '.....BBBBBBBWWWWWBBBBBWWWWWBBBBBB...............',
  '......BBBBBBBBWWBBBBBBBWWWWWBBBBB...............',
  '.......BBBBBBBBBBBBBBBBBBWWWBBBB................',
  '........BBBBBBBBBBBBBBBBBBBBBBBB................',
  '..........BBBBBBBBBBBBBBBBBB....................',
  '...........BBBBBBBBBBBBBBBB.....................',
  '..............BBBBBBBBBB........................',
];
const whaleBody = layer(bodyRows, 0, 0);

// 右上角标志性非对称高扬分叉鲸尾（左叶高尖、右叶宽展，绕尾柄根部摇摆，AI 思考时狂甩）
const tail = layer(
  [
    '.B..............',
    'BB..............',
    'BBB.............',
    'BBBB...........B',
    'BBBBBB........BB',
    'BBBBBBB..BBBBBBB',
    'BBBBBBB.BBBBBBBB',
    'BBBBBBBBBBBBBBB.',
    '.BBBBBBBBBBBBBB.',
    '.BBBBBBBBBBBBB..',
    '..BBBBBBBBBBBB..',
    '..BBBBBBBBBB....',
    '..BBBBBBBB......',
    '..BBBBBB........',
    '..BBBBB.........',
  ],
  32,
  0,
);

// 右下伸出的流线胸鳍（蹦跶、敲代码和庆祝时绕肩部拍动）
const fin = layer(
  [
    'BBBBBB.....',
    'BBBBBBBB...',
    '.BBBBBBBBB.',
    '..BBBBBBBB.',
    '....BBBBB..',
  ],
  28,
  29,
);

// 藏在白色眉斑弧线正下方的小白点眼睛（眨眼时融回品牌蓝，就像真鲸鱼闭眼一样自然！）
const eyeOpen = layer(
  [
    '....',
    '.WW.',
    '.WW.',
    '....',
  ],
  24,
  17,
);

const eyeClosed = layer(
  [
    '....',
    '.BB.',
    '.BB.',
    '....',
  ],
  24,
  17,
);

const eyeFaces = {
  happy: layer(['.WW.', 'W..W', 'BBBB', '....'], 24, 17),
  surprised: layer(['.WW.', 'WWWW', 'WWWW', '.WW.'], 24, 17),
  wince: layer(['W..W', '.WW.', 'W..W', '....'], 24, 17),
  cry: layer(['.WW.', '.WW.', '.TT.', '..T.'], 24, 17),
  smug: layer(['....', 'WWWW', '.WW.', '....'], 24, 17),
  focus: layer(['WWWW', '.WW.', '....', '....'], 24, 17),
  eat: layer(['.WW.', 'W..W', '....', '....'], 24, 17),
  yawn: layer(['....', '....', 'WWWW', '....'], 24, 17),
};

const skin = build({
  id: 'mini-whale',
  name: 'DeepSeek · 求索鲸',
  description: '原汁原味像素复刻 DeepSeek 蓝鲸 Logo：平时在桌面上欢快蹦跶前进，思考或待机时会一猛子扎进地下、只露出一截分叉蓝鲸尾巴左右狂甩进行「深度求索」！（同人皮肤，非官方）',
  category: 'creature',
  facing: 1,
  hopWalk: true,
  laptop: 'side',
  palette,
  legend,
  actions: ['laptop', 'dive', 'spout', 'stocks', 'coin', 'think'],
  parts: [
    { id: 'tail', role: 'body', art: tail, pivot: [35, 13], sway: { amp: 13, speed: 1.15, phase: 0 } },
    { id: 'fin', role: 'arm', art: fin, pivot: [29, 30] },
    { id: 'body', role: 'body', art: whaleBody },
    { id: 'eye', role: 'eye', art: eyeOpen, closed: eyeClosed, faces: eyeFaces, gaze: 0.35 },
  ],
  out: new URL('../../skins/mini-whale/skin.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  preview: process.argv[2],
});

console.log(`Generated ${skin.id}: ${skin.grid[0]}x${skin.grid[1]} cells, ${skin.parts.length} parts`);
