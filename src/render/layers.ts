// 悬浮、摇摆不重画：四角星（和终端云）的身体、脸各放一层 DOM 画布，位置和角度只改 CSS transform，图案变了才重画。
// WebKit 每提交一次画布内容都要走一遍 GPU 进程，和画布多大没什么关系；挪一张画好的图层便宜得多。

import { type Affine, mul, scale, translate } from '../engine/math';
import type { SdfShape } from '../skin/types';
import { type IconFrame, bodyPlace, drawIconBody, drawIconFace, facePlace, faceShape, morphStep } from './icon';

/** 图层按实际大小的几倍画：合成器缩放、旋转时再采样一次，留点余量才不糊 */
const OVERSAMPLE = 2;
/** 身体、脸各画多大一块（单位坐标的半边长），边上留一圈透明，转起来不会切边 */
const BODY_HALF = 1.1;
const FACE_HALF = 0.6;
/** 脸变了、图层挪了不到这么多设备像素就先不动。挪图层不用重画，但每提交一次仍要过一遍合成流程 */
const TOLERANCE = 0.5;

interface Layer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  half: number;
  sized: boolean;
}

export class IconLayers {
  private body: Layer;
  private face: Layer;
  private visible = false;
  private bodyKey = '';
  private faceKey = '';
  private faceGeo: number[] = [];
  /** 现在摆着的位置：身体、脸两个矩阵，折算成设备像素 */
  private placed: number[] = [];

  /** root：放图层的容器，要在主画布下面（特效、搭档画在主画布上，盖在主宠上面） */
  constructor(root: HTMLElement) {
    const layer = (half: number): Layer => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText =
        'position:fixed;left:0;top:0;display:none;pointer-events:none;transform-origin:0 0;will-change:transform';
      root.append(canvas);
      return { canvas, ctx: canvas.getContext('2d')!, half, sized: false };
    };
    this.body = layer(BODY_HALF);
    this.face = layer(FACE_HALF);
  }

  /** place：单位坐标 [-1, 1] → 设备像素 */
  show(shape: SdfShape, f: IconFrame, place: Affine, dpr: number) {
    const reach = Math.max(Math.hypot(place.a, place.b), Math.hypot(place.c, place.d));
    const bodyAt = mul(place, bodyPlace(shape, f));
    const faceAt = mul(place, facePlace(shape, f));

    const resized = this.fit(this.body, reach);
    const bodyKey = `${shape},${morphStep(f.morph)}`;
    if (resized || bodyKey !== this.bodyKey) {
      this.bodyKey = bodyKey;
      this.begin(this.body);
      drawIconBody(this.body.ctx, shape, f.morph);
    }

    const geo = faceShape(shape, f).map((v) => v * reach);
    const refit = this.fit(this.face, reach * Math.hypot(faceAt.a, faceAt.b) / Math.hypot(place.a, place.b));
    if (refit || shape !== this.faceKey || !geo.every((v, i) => Math.abs(v - this.faceGeo[i]) < TOLERANCE)) {
      this.faceKey = shape;
      this.faceGeo = geo;
      this.begin(this.face);
      drawIconFace(this.face.ctx, shape, f);
    }

    // 矩阵的 a～d 乘在 [-1, 1] 的坐标上，本来就是设备像素。身体和脸一起挪，不然会错位
    const placed = [bodyAt, faceAt].flatMap((m) => [m.a, m.b, m.c, m.d, m.e, m.f]);
    if (resized || refit || !placed.every((v, i) => Math.abs(v - this.placed[i]) < TOLERANCE)) {
      this.placed = placed;
      this.place(this.body, bodyAt, dpr);
      this.place(this.face, faceAt, dpr);
    }
    this.toggle(true);
  }

  hide() {
    this.toggle(false);
  }

  private toggle(on: boolean) {
    if (on === this.visible) return;
    this.visible = on;
    for (const l of [this.body, this.face]) l.canvas.style.display = on ? 'block' : 'none';
  }

  /** 画布够不够清楚：压扁、吃胖只差一点点时不换尺寸。换了尺寸（内容清空）返回 true */
  private fit(l: Layer, unit: number): boolean {
    const need = 2 * l.half * unit * OVERSAMPLE;
    const n = l.canvas.width;
    if (l.sized && n >= Math.min(need, 1024) && (n <= need * 1.6 || n === 32)) return false;
    l.sized = true;
    l.canvas.width = l.canvas.height = Math.min(1024, Math.max(32, Math.ceil((need * 1.2) / 32) * 32));
    return true;
  }

  private begin(l: Layer) {
    const n = l.canvas.width;
    l.ctx.setTransform(1, 0, 0, 1, 0, 0);
    l.ctx.clearRect(0, 0, n, n);
    const k = n / (2 * l.half);
    l.ctx.setTransform(k, 0, 0, k, n / 2, n / 2);
  }

  private place(l: Layer, at: Affine, dpr: number) {
    const k = (2 * l.half) / l.canvas.width;
    const m = mul(scale(1 / dpr), mul(at, mul(translate(-l.half, -l.half), scale(k))));
    l.canvas.style.transform = `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map((v) => +v.toFixed(5)).join()})`;
  }
}
