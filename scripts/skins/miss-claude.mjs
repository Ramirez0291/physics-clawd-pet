// 原画贴图骨架。源坐标按 character-v2.png 标定，以两脚正中为水平中心。
import { writeSkin } from './inbetweens.mjs';

const PORTRAIT = 'character-v2.png';
const ORIGIN = [67, 6];
const UNIT = 56;
const SAMPLE_STEP = 4;
const cells = (n) => Math.round(n / UNIT * 100000) / 100000;
const point = ([x, y]) => [cells(x - ORIGIN[0]), cells(y - ORIGIN[1])];
const rect = ([x, y, w, h]) => [...point([x, y]), cells(w), cells(h)];

const ahoge = [
  [330,144],[340,98],[373,62],[425,34],[471,23],[522,23],[563,36],[602,60],[619,93],[624,131],
  [610,161],[586,187],[553,210],[534,214],[556,190],[569,173],[578,154],[568,157],[548,160],
  [528,166],[512,172],[466,174],[434,186],[421,194],[442,198],[428,207],[396,201],[363,189],[341,171],
];
const eyeL = [
  [377,488],[393,480],[410,469],[439,463],[464,468],[482,483],[495,506],[494,537],
  [486,550],[467,558],[440,558],[419,554],[405,547],[396,535],[390,519],[387,505],[373,503],
];
const eyeR = [
  [584,503],[596,484],[613,472],[640,463],[662,468],[681,480],[698,482],[701,496],
  [712,506],[699,513],[693,536],[678,549],[660,557],[634,558],[607,553],[590,542],
];
const armL = [
  [469,662],[477,673],[477,702],[486,714],[475,737],[467,757],[463,777],[455,802],[452,835],
  [448,874],[430,901],[407,909],[408,930],[397,942],[378,937],[367,956],[353,971],[339,967],
  [337,959],[314,970],[295,968],[288,958],[293,947],[314,926],[326,911],[319,895],[330,885],
  [316,869],[315,855],[326,835],[354,815],[385,791],[416,766],[423,752],[414,728],[418,716],
  [437,694],[446,676],
];
const armR = [
  [611,662],[631,678],[647,697],[667,721],[666,735],[656,754],[663,770],[691,790],[723,815],
  [754,837],[771,854],[771,871],[758,884],[770,895],[764,910],[771,923],[792,944],[799,961],
  [789,969],[771,967],[751,957],[753,971],[741,974],[728,961],[710,938],[692,939],[679,929],
  [676,909],[659,903],[641,888],[632,863],[631,840],[623,807],[616,781],[610,760],[603,738],
  [594,717],[604,704],[608,680],
];
const legL = [
  [433,1141],[466,1149],[498,1153],[522,1154],[523,1197],[517,1256],[518,1307],[527,1347],
  [531,1384],[519,1406],[486,1406],[451,1406],[433,1393],[427,1365],[429,1320],[419,1263],[421,1195],
];
const legR = [
  [558,1154],[595,1152],[622,1146],[649,1141],[660,1189],[661,1246],[651,1303],[653,1334],
  [655,1365],[649,1393],[634,1406],[599,1406],[568,1406],[550,1392],[548,1366],[557,1339],
  [562,1307],[561,1256],[554,1192],
];

const part = (id, role, crop, polygon, extra = {}) => ({
  id, role, rect: rect(crop),
  image: { src: PORTRAIT, crop, sampleStep: SAMPLE_STEP, ...(polygon ? { polygon } : {}) },
  ...extra,
});
const ATLAS = 'motion-atlas-v2.png';
const WINDOW = 'window-play-v2.png';
const STRETCH = 'stretch-v2.png';
// 主体中心及鞋底、手掌或臀部的接触线。按发顶到下巴的尺寸校准，特效留白不参与缩放。
function frame(src, [left, top, right, bottom], x, y, scale) {
  return { src, crop: [left, top, right - left, bottom - top], registration: [x, y, scale] };
}
function motion(frames, options = {}, src = frames[0].src) {
  return {
    src, height: 1, ...options,
    frames: frames.map(({ src: frameSrc, ...region }) => frameSrc === src ? region : { ...region, src: frameSrc }),
  };
}
const facingRight = { directional: true, facing: 1 };
const once = { loop: false };
const rest = { ...frame(PORTRAIT, [104, 24, 980, 1408], 543, 1406, SAMPLE_STEP / UNIT), sampleStep: SAMPLE_STEP };
const walk = [
  frame(ATLAS, [58, 9, 247, 293], 168, 291, 0.081),
  frame(ATLAS, [370, 9, 557, 293], 473, 290, 0.081),
  frame(ATLAS, [676, 9, 866, 293], 788, 291, 0.081),
  frame(ATLAS, [990, 9, 1174, 293], 1098, 291, 0.081),
];
const love = [
  frame(ATLAS, [62, 313, 270, 601], 161, 599, 0.082),
  frame(ATLAS, [375, 313, 577, 601], 474, 599, 0.082),
];
const read = [
  frame(ATLAS, [663, 322, 882, 600], 771, 598, 0.077),
  frame(ATLAS, [975, 322, 1191, 600], 1085, 598, 0.077),
];
const write = [
  frame(ATLAS, [56, 632, 271, 906], 163, 904, 0.077),
  frame(ATLAS, [372, 632, 586, 905], 474, 903, 0.077),
];
const think = [
  frame(ATLAS, [678, 625, 870, 904], 774, 902, 0.082),
  frame(ATLAS, [986, 627, 1207, 905], 1084, 903, 0.082),
];
const held = frame(ATLAS, [56, 938, 274, 1209], 167, 1206, 0.078);
const roll = frame(ATLAS, [337, 956, 590, 1212], 465, 1209, 0.077);
const land = frame(ATLAS, [628, 955, 877, 1218], 767, 1216, 0.078);
const splat = frame(ATLAS, [929, 1023, 1225, 1211], 1061, 1209, 0.079);
const sit = [
  frame(WINDOW, [55, 6, 316, 352], 187, 279, 0.069),
  frame(WINDOW, [417, 4, 679, 352], 547, 279, 0.069),
];
const peek = [
  frame(WINDOW, [740, 54, 1033, 336], 880, 332, 0.072),
  frame(WINDOW, [1104, 56, 1405, 336], 1250, 332, 0.072),
];
const balance = [
  frame(WINDOW, [47, 367, 323, 704], 186, 702, 0.071),
  frame(WINDOW, [402, 369, 682, 704], 542, 702, 0.071),
];
const stumble = [
  frame(WINDOW, [770, 369, 1044, 703], 907, 701, 0.071),
  frame(WINDOW, [1139, 369, 1405, 705], 1273, 703, 0.071),
];
const hop = frame(WINDOW, [48, 781, 315, 1076], 183, 1074, 0.070);
const leap = frame(WINDOW, [388, 723, 697, 1046], 543, 1044, 0.070);
const windowLand = frame(WINDOW, [764, 727, 1041, 1074], 900, 1072, 0.070);
const windowDrop = frame(WINDOW, [1117, 733, 1419, 1055], 1267, 1053, 0.070);
const raise = { ...frame(STRETCH, [580, 12, 1012, 702], 796, 700, 0.0714), sampleStep: 2, alphaCutoff: 76 };
const extend = { ...frame(STRETCH, [1116, 14, 1560, 702], 1339, 700, 0.0714), sampleStep: 2, alphaCutoff: 76 };
const skin = {
  id: 'miss-claude',
  name: 'miss.claude',
  category: 'humanoid',
  windowPlay: true,
  description: '按橘发菊花纹参考图制作的原画贴图：白色环状呆毛、橘色长卷发、菊花与黑缎带、米白橘边菊花纹裙装。',
  grid: [17, 25],
  render: 'sprite',
  smoothSampling: true,
  laptop: 'lap',
  palette: { body: '#f39360', skin: '#fce6d6', outline: '#35221c' },
  actions: ['laptop', 'read', 'write', 'think', 'stocks', 'coin', 'perch', 'peek', 'hop'],
  motions: {
    walk: motion(walk, { ...facingRight, fps: 8 }),
    love: motion(love, { fps: 1.3 }),
    read: motion(read, { fps: 0.7 }),
    write: motion(write, { fps: 3 }),
    think: motion(think, { fps: 0.7 }),
    held: motion([held]),
    air: motion([held]),
    roll: motion([roll]),
    land: motion([land]),
    hero: motion([land]),
    splat: motion([splat]),
    cling: motion([peek[0]], facingRight),
    stretch: motion([rest, raise, extend, rest], { ...once, fps: 1.25 }, STRETCH),
    perch: motion(sit, { fps: 2.2, anchorY: 0.82 }),
    peek: motion(peek, { ...facingRight, fps: 1.2 }),
    balance: motion(balance, { fps: 2.5 }),
    stumble: motion(stumble, { ...once, fps: 2.5 }),
    hop: motion([hop]),
    windowLeap: motion([leap]),
    windowLand: motion([windowLand]),
    windowDrop: motion([windowDrop]),
  },
  parts: [
    part('legL', 'leg', [417,1140,115,266], legL),
    part('legR', 'leg', [547,1140,117,266], legR),
    {
      ...part('body', 'body', [104,164,875,1034]),
      image: {
        src: PORTRAIT, crop: [104,164,875,1034], sampleStep: SAMPLE_STEP,
        cutouts: [ahoge, eyeL, eyeR, legL, legR, armL, armR],
        fills: [
          { polygon: eyeL, color: '#fbe1d2', sample: [504,547,72,24] },
          { polygon: eyeR, color: '#fbe1d2', sample: [504,547,72,24] },
          { polygon: armL, color: '#ac644e', sample: [259,720,53,190] },
          { polygon: armR, color: '#ac644e', sample: [799,720,72,190] },
          { polygon: [[334,933],[390,878],[451,850],[437,917],[397,941],[351,973]], color: '#47323a' },
          { polygon: [[634,850],[690,884],[748,934],[743,971],[691,947],[650,912]], color: '#47323a' },
        ],
      },
    },
    part('ahoge', 'body', [330,23,295,192], ahoge, { pivot: point([550,202]), sway: { amp: 1.3, speed: 0.5 } }),
    part('armL', 'arm', [287,660,200,312], armL, { pivot: point([466,688]) }),
    part('armR', 'arm', [593,660,207,315], armR, { pivot: point([618,688]) }),
    part('eyeL', 'eye', [372,462,125,98], eyeL, {
      gaze: 0.07,
      closedImage: {
        src: ATLAS, crop: [432,425,32,25],
        polygon: [[434,436],[439,435],[442,433],[451,432],[458,434],[461,437],[461,441],
          [456,441],[451,439],[446,439],[441,441],[437,444],[434,443]],
      },
    }),
    part('eyeR', 'eye', [583,462,130,98], eyeR, {
      gaze: 0.07,
      closedImage: {
        src: ATLAS, crop: [482,425,34,25],
        polygon: [[485,437],[489,433],[495,432],[503,432],[509,434],[513,437],[515,440],
          [514,444],[509,443],[504,441],[498,439],[492,439],[487,442],[485,441]],
      },
    }),
  ],
};
writeSkin(skin, new URL('../../skins/miss-claude/', import.meta.url));
