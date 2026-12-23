// 圣诞帽：平安夜和圣诞节两天一直戴着，挂在躯干上，翻滚、倒挂、压扁都跟着身体走。
// 皮肤在 skin.json 里写 "santaHat": true 才戴。

import { type Skin, parseHex } from '../skin/types';
import type { Pet } from './pet';
import type { Pose, Prop } from './pose';

/** 1 道具像素 = 1/3 格，和别的道具一样 */
const PX = 1 / 3;

/** 帽子：帽尖往 +x 折过去，画的时候让它垂在身后。底下三行压在脑门上 */
const HAT_ART = [
  '.............dddddd...........',
  '...........ddrrrrrrdd.........',
  '..........drhrrrrrrrrdd.......',
  '.........drhrrrrrrrrrrrd......',
  '........drhrrrrrrrrrrrrrd.....',
  '.......drhrrrrrrrsddrrrrrd....',
  '......drhrrrrrrrrsd.ddrrrrd...',
  '.....drrrrrrrrrrrrsd..dsrrd...',
  '....drrrrrrrrrrrrrssd..dsrrd..',
  '...drrrrrrrrrrrrrrrssd.dssrd..',
  '..drrrrrrrrrrrrrrrrrssd.ddd...',
  '.wwwwwwwwwwwwwwwwwwwwww.......',
  'wwwwwwwwwwwwwwwwwwwwwwww......',
  'wwwwwwwwwwwwwwwwwwwwwwww......',
  'wwwwwwwwwwwwwwwwwwwwwwww......',
  '.gggggggggggggggggggggg.......',
];
/** 帽尖的绒球，单独一块：走路、飞起来时会颠 */
const POM_ART = ['..ggg..', '.gwwwg.', 'gwwwwwg', 'gwwwwwg', 'gwwwwgg', '.gwwgg.', '..ggg..'];
const POM_AT = [23, 9];
/** 帽圈盖住脑门几行 */
const OVERLAP = 3;
const BRIM_W = 24;

const COLOR: Record<string, number> = {
  d: parseHex('#8f1d22'),
  r: parseHex('#d6323a'),
  h: parseHex('#ee6a6c'),
  s: parseHex('#ad252c'),
  w: parseHex('#fffaf2'),
  g: parseHex('#b9bfd0'),
};

interface Block {
  x: number;
  y: number;
  w: number;
  h: number;
  rgba: number;
}

/** 像素图并成矩形：同一行同色的并成一段，上下一模一样的再叠起来。整天戴着，少几块就少算几块 */
function blocks(art: string[]): Block[] {
  const out: Block[] = [];
  art.forEach((line, y) => {
    for (const m of line.matchAll(/([^.])\1*/g)) {
      const w = m[0].length;
      const above = out.find((b) => b.x === m.index && b.w === w && b.y + b.h === y && b.rgba === COLOR[m[1]]);
      if (above) above.h++;
      else out.push({ x: m.index, y, w, h: 1, rgba: COLOR[m[1]] });
    }
  });
  return out;
}
const HAT = blocks(HAT_ART);
const POM = blocks(POM_ART);

/** 帽子比头顶高出几格：头顶的感叹号、"思考中"要让出这么多 */
export const SANTA_HAT_RISE = (HAT_ART.length - OVERLAP) * PX;

/** 平安夜和圣诞节：12 月 24、25 日（本地时间） */
export function isChristmas(d: Date): boolean {
  return d.getMonth() === 11 && (d.getDate() === 24 || d.getDate() === 25);
}

/** 给摆好的姿势戴上帽子，返回戴没戴。施魔法时头上已经有一顶了 */
export function wearSantaHat(pet: Pet, skin: Skin, pose: Pose): boolean {
  if (!skin.santaHat || pet.mode === 'magic') return false;
  // 右墙和天花板上，身体的左右和前进方向是反的
  const dir = pet.side === 'right' || pet.side === 'ceiling' ? -pet.dir : pet.dir;
  const cx = Math.round((skin.bodyBox.x + skin.bodyBox.w / 2) * 3);
  const y0 = Math.round(skin.bodyBox.y * 3) - HAT_ART.length + OVERLAP;
  const loose = pet.mode === 'air' || pet.mode === 'held';
  const bounce = loose ? 1 + Math.round(Math.sin(pet.t * 18)) : pet.mode === 'walk' && Math.sin(pet.t * 9) > 0 ? 1 : 0;
  const hat: Prop[] = [];
  const add = (b: Block, dx: number, dy: number) => {
    const x = dx + b.x - BRIM_W / 2;
    hat.push({ x: (cx + (dir > 0 ? -x - b.w : x)) * PX, y: (y0 + dy + b.y) * PX, w: b.w * PX, h: b.h * PX, rgba: b.rgba, torso: true });
  };
  for (const b of HAT) add(b, 0, 0);
  for (const b of POM) add(b, POM_AT[0], POM_AT[1] - bounce);
  // 垫在最底下：金币、铃铛、伞都画在帽子前面
  pose.props.unshift(...hat);
  return true;
}
