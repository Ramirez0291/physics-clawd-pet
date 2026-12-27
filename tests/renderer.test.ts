// 渲染器的"没变就不重画"：省下的是每帧走一遍 WebKit 合成流程的 CPU，但画面不能因此过时。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TUNING } from '../src/engine/params';
import { ParticleSystem } from '../src/engine/particles';
import { Pet } from '../src/engine/pet';
import { Renderer } from '../src/render/renderer';
import { type HitRect, sameHits } from '../src/platform/host';
import { findSkin } from '../src/skin/registry';

// Node 里解不了图：动作图集给一份假的裁片，尺寸和张数照着皮肤来
vi.mock('../src/render/motions', async (original) => {
  const made = new Map<object, object[]>();
  return {
    ...(await original<typeof import('../src/render/motions')>()),
    motionFrames: (motion: { frames: { crop: number[] }[] }) => {
      if (!made.has(motion)) {
        made.set(motion, motion.frames.map(({ crop: [, , w, h] }) => ({ image: { width: w, height: h }, box: { x: 0, y: 0, w, h } })));
      }
      return made.get(motion);
    },
  };
});

/** 只记账的画布：最后一次 putImageData 的内容，和各种调用的次数 */
interface FakeCanvas {
  width: number;
  height: number;
  image: { width: number; height: number; data: Uint8ClampedArray } | null;
  calls: Record<string, number>;
  style: Record<string, string>;
}

function fakeCanvas(): FakeCanvas & HTMLCanvasElement {
  const canvas: FakeCanvas = { width: 0, height: 0, image: null, calls: {}, style: {} };
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (own, key: string) =>
      key in own ? own[key] : (...args: unknown[]) => {
        canvas.calls[key] = (canvas.calls[key] ?? 0) + 1;
        if (key === 'putImageData') canvas.image = args[0] as FakeCanvas['image'];
        return gradient;
      },
    set: (own, key: string, value) => ((own[key] = value), true),
  });
  return Object.assign(canvas, { getContext: () => ctx }) as unknown as FakeCanvas & HTMLCanvasElement;
}

beforeAll(() => {
  vi.stubGlobal('document', { createElement: fakeCanvas });
  vi.stubGlobal('Image', class {});
  vi.stubGlobal('ImageData', class {
    data: Uint8ClampedArray;
    constructor(a: number | Uint8ClampedArray, b: number, c?: number) {
      this.data = typeof a === 'number' ? new Uint8ClampedArray(a * b * 4) : a;
      Object.assign(this, typeof a === 'number' ? { width: a, height: b } : { width: b, height: c });
    }
  });
});
afterAll(() => vi.unstubAllGlobals());

const SCREEN = [{ left: 0, top: 0, right: 1512, bottom: 900 }];
const T = { ...DEFAULT_TUNING, idleMin: 9999, idleMax: 9999 };
const none = new ParticleSystem();
const DT = 1 / 30;

function scene(id: string) {
  const skin = findSkin(id);
  const spawn = (x: number) => {
    const pet = new Pet(T, skin.grid, SCREEN, () => 0.5);
    pet.setGrid(skin.grid, { pixelArt: skin.pixelArt, actions: skin.actions, windowPlay: skin.windowPlay });
    pet.setPixelRatio(2);
    pet.placeOnFloor(x, 400);
    return pet;
  };
  const start = (layered = false) => {
    const stage = fakeCanvas();
    const layers: FakeCanvas[] = [];
    const root = { append: (c: FakeCanvas) => void layers.push(c) } as unknown as HTMLElement;
    const renderer = new Renderer(stage, skin, layered ? root : undefined);
    renderer.resize(1512, 900, 2);
    return { stage, renderer, layers };
  };
  return { skin, spawn, start };
}

const advance = (pet: Pet) => {
  for (let i = 0; i < 4; i++) pet.step(DT / 4, null);
  pet.consumeEvents();
};

/** 精灵画布不对外公开：测试里直接拿 */
const sprite = (r: Renderer) => (r as unknown as { sprite: FakeCanvas }).sprite;

describe('没变就不重画', () => {
  /** 发呆 10 秒，数一数上传了几次精灵、往主画布画了几次 */
  const idle = (id: string) => {
    const { spawn, start } = scene(id);
    const pet = spawn(700);
    const { stage, renderer } = start();
    for (let i = 0; i < 90; i++) advance(pet);
    renderer.draw(pet, none, T, DT);
    const before = { put: sprite(renderer).calls.putImageData, draw: stage.calls.drawImage };
    for (let i = 0; i < 300; i++) {
      advance(pet);
      renderer.draw(pet, none, T, DT);
    }
    return { put: sprite(renderer).calls.putImageData - before.put, draw: stage.calls.drawImage - before.draw };
  };

  it('发呆时大多数帧既不上传精灵也不碰主画布', () => {
    const { put, draw } = idle('clawd');
    expect(put).toBeLessThan(60);
    expect(draw).toBeLessThan(60);
  });

  it.each(['clawd-dsh', 'mini-whale'])('%s 发呆时尾巴照样一直摆，不会被复用冻住', (id) => {
    expect(idle(id).draw).toBeGreaterThan(200);
  });

  it('复用的画面和从头画的一样（开伞、施法、走路、被甩出去）', () => {
    const { spawn, start } = scene('clawd');
    const acts: ((p: Pet) => void)[] = [
      (p) => p.dropFrom(700, 60),
      (p) => p.perform('laptop'),
      (p) => p.cue('stretch'),
      (p) => p.launch({ x: 400, y: 450, vx: 2600, vy: -900, rot: 0, angVel: 6 }),
    ];
    for (const act of acts) {
      const pet = spawn(700);
      const { renderer } = start();
      act(pet);
      for (let i = 0; i < 120; i++) {
        advance(pet);
        renderer.draw(pet, none, T, DT);
        const fresh = start().renderer;
        fresh.draw(pet, none, T, DT);
        expect(renderer.hitRect(0)).toEqual(fresh.hitRect(0));
        expect(sprite(renderer).image).toEqual(sprite(fresh).image);
      }
    }
  });

  it('平滑画风：悬浮时少画几帧，但画出来的位置和实际差不到一个 CSS 像素', () => {
    const { spawn, start } = scene('gemini-star');
    const pet = spawn(700);
    const { stage, renderer } = start();
    // 参照：同样从头跑到尾（变形、弹簧的进度才对得上），只是每帧都丢掉上一帧的画面
    const always = start();
    for (let i = 0; i < 90; i++) advance(pet);
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      advance(pet);
      renderer.draw(pet, none, T, DT);
      (always.renderer as unknown as { main: { drawn?: unknown } }).main.drawn = undefined;
      always.renderer.draw(pet, none, T, DT);
      const [a, b] = [renderer.hitRect(0)!, always.renderer.hitRect(0)!];
      worst = Math.max(worst, ...a.map((v, k) => Math.abs(v - b[k])));
    }
    expect(always.stage.calls.drawImage).toBe(300);
    expect(stage.calls.drawImage).toBeLessThan(240);
    expect(stage.calls.drawImage).toBeGreaterThan(30);
    expect(worst).toBeLessThan(1);
  });

  it('搭档站着不动时不重画，一走动就重画，可点击区域跟着走', () => {
    const { spawn, start } = scene('clawd');
    const main = spawn(400);
    const peer = spawn(900);
    const { stage, renderer } = start();
    const draw = () => renderer.draw(main, none, T, DT, [peer]);
    draw();
    const once = stage.calls.drawImage;
    expect(once).toBe(2);
    draw();
    expect(stage.calls.drawImage).toBe(once);
    const before = renderer.hitRectFor(peer, 0)!;
    peer.pos.x += 10;
    draw();
    expect(stage.calls.drawImage).toBe(once + 2);
    expect(renderer.hitRectFor(peer, 0)![0]).toBeCloseTo(before[0] + 10);
  });

  it('换皮肤、改画布大小之后一定重画', () => {
    const { spawn, start } = scene('clawd');
    const pet = spawn(700);
    const { stage, renderer } = start();
    const draws = () => {
      renderer.draw(pet, none, T, DT);
      return stage.calls.drawImage;
    };
    expect(draws()).toBe(1);
    expect(draws()).toBe(1);
    renderer.resize(1512, 900, 2);
    expect(draws()).toBe(2);
    renderer.setSkin(findSkin('clawd-dsh'));
    expect(draws()).toBe(3);
  });
});

describe('敲代码', () => {
  it('手、字、光标踩同一个节拍：每秒最多重画 16 次左右，不是每帧都画', () => {
    const { spawn, start } = scene('clawd');
    const pet = spawn(700);
    const { stage, renderer } = start();
    pet.perform('laptop');
    pet.modeDuration = 1e6;
    for (let i = 0; i < 60; i++) advance(pet);
    renderer.draw(pet, none, T, DT);
    const before = stage.calls.drawImage;
    for (let i = 0; i < 300; i++) {
      advance(pet);
      renderer.draw(pet, none, T, DT);
    }
    const perSecond = (stage.calls.drawImage - before) / 10;
    expect(perSecond).toBeGreaterThan(12);
    expect(perSecond).toBeLessThan(20);
  });
});

describe('可点击区域', () => {
  const last: HitRect[] = [[100, 100, 200, 200]];
  const moved = (d: number): HitRect[] => [[100 + d, 100, 200 + d, 200]];

  it('光标离得远：挪一两个像素不报，挪多了才报', () => {
    for (const cursor of [null, { x: 600, y: 150 }]) {
      expect(sameHits(moved(2), last, cursor)).toBe(true);
      expect(sameHits(moved(3), last, cursor)).toBe(false);
    }
  });

  it('光标到跟前或者就在上面：挪半个像素也报', () => {
    for (const cursor of [{ x: 150, y: 150 }, { x: 260, y: 150 }]) {
      expect(sameHits(moved(0.4), last, cursor)).toBe(true);
      expect(sameHits(moved(0.6), last, cursor)).toBe(false);
    }
  });

  it('多了或少了一块（气泡出现、消失）一定报', () => {
    expect(sameHits([...last, [0, 0, 10, 10]], last, null)).toBe(false);
    expect(sameHits([], last, null)).toBe(false);
  });
});

describe('动作图集', () => {
  it('精灵画布一改尺寸就清空了，同一帧里必须重画', () => {
    const { spawn, start } = scene('gemini');
    // 放大到装不进默认的 128 像素
    const big = { ...T, petScale: 3 };
    let grown = 0;
    // 从不同的小数位置出发，一点点挪：包围盒取整后会大一个像素，挪的距离却不到重画的门槛
    for (let k = 0; k < 40; k++) {
      const pet = spawn(700 + k * 0.013);
      pet.perform('laptop');
      const { renderer } = start();
      renderer.draw(pet, none, big, DT);
      for (let i = 0; i < 20; i++) {
        pet.pos.x += 0.03;
        const s = sprite(renderer);
        const [w, n] = [s.width, s.calls.drawImage];
        renderer.draw(pet, none, big, DT);
        if (s.width === w) continue;
        grown++;
        expect(s.calls.drawImage).toBeGreaterThan(n);
      }
    }
    expect(grown).toBeGreaterThan(0);
  });
});

describe('身体放进单独的图层', () => {
  const paints = (c: FakeCanvas) => c.calls.clearRect ?? 0;
  const matrix = (c: FakeCanvas) => c.style.transform.slice(7, -1).split(',').map(Number);

  it('四角星悬浮时只挪图层：主画布一次都不画，身体不重画，脸只在表情变了才画', () => {
    const { spawn, start } = scene('gemini-star');
    const pet = spawn(700);
    const { stage, renderer, layers } = start(true);
    const [body, face] = layers;
    for (let i = 0; i < 30; i++) {
      advance(pet);
      renderer.draw(pet, none, T, DT);
    }
    const before = { body: paints(body), face: paints(face) };
    const seen = new Set<string>();
    let idle = 0;
    let onStage = 0;
    // 第 1～6 秒：有眨眼和左右张望，没有变身
    for (let i = 0; i < 150; i++) {
      advance(pet);
      const drawn = stage.calls.drawImage ?? 0;
      renderer.draw(pet, none, T, DT);
      seen.add(body.style.transform);
      // 走路时身后飘的星芒是道具，画在主画布上
      if (pet.mode !== 'idle') continue;
      idle++;
      onStage += (stage.calls.drawImage ?? 0) - drawn;
    }
    expect(idle).toBeGreaterThan(50);
    expect(onStage).toBe(0);
    expect(paints(body) - before.body).toBe(0);
    expect(paints(face) - before.face).toBeLessThan(60);
    expect(paints(face) - before.face).toBeGreaterThan(0);
    // 挪不到半个设备像素的帧不提交，所以比 150 少一些
    expect(seen.size).toBeGreaterThan(60);
    expect(body.style.display).toBe('block');
  });

  it('图层摆的位置和直接画出来的一致，可点击区域不变', () => {
    const { spawn, start } = scene('gemini-star');
    const pet = spawn(700);
    const [on, off] = [start(true), start()];
    const acts: ((p: Pet) => void)[] = [() => {}, (p) => p.perform('laptop'), (p) => p.cue('stretch')];
    for (const act of acts) {
      act(pet);
      for (let i = 0; i < 60; i++) {
        advance(pet);
        on.renderer.draw(pet, none, T, DT);
        (off.renderer as unknown as { main: { drawn?: unknown } }).main.drawn = undefined;
        off.renderer.draw(pet, none, T, DT);
        const [a, b] = [on.renderer.hitRect(0)!, off.renderer.hitRect(0)!];
        a.forEach((v, k) => expect(v).toBeCloseTo(b[k], 5));
        // 图层中心 = 身体中心
        const [ma, mb, mc, md, me, mf] = matrix(on.layers[0]);
        const n = on.layers[0].width / 2;
        const center = [ma * n + mc * n + me, mb * n + md * n + mf];
        expect(center[0]).toBeGreaterThan(a[0]);
        expect(center[0]).toBeLessThan(a[2]);
        expect(center[1]).toBeGreaterThan(a[1]);
        expect(center[1]).toBeLessThan(a[3]);
      }
    }
  });

  it('甩出去有残影时画回主画布并藏起图层，残影散了再换回来，不会同时出现两只', () => {
    const { spawn, start } = scene('gemini-star');
    const pet = spawn(700);
    const { stage, renderer, layers } = start(true);
    const shown = () => layers.map((l) => l.style.display);
    renderer.draw(pet, none, T, DT);
    expect(shown()).toEqual(['block', 'block']);
    expect(stage.calls.drawImage ?? 0).toBe(0);

    pet.launch({ x: 400, y: 450, vx: 2600, vy: -900, rot: 0, angVel: 6 });
    advance(pet);
    renderer.draw(pet, none, T, DT);
    expect(shown()).toEqual(['none', 'none']);
    // 残影 + 本体
    expect(stage.calls.drawImage).toBe(2);

    pet.placeOnFloor(700, 400);
    for (let i = 0; i < 20; i++) {
      advance(pet);
      renderer.draw(pet, none, T, DT);
    }
    expect(shown()).toEqual(['block', 'block']);
    const cleared = stage.calls.clearRect;
    const drawn = stage.calls.drawImage;
    renderer.draw(pet, none, T, DT);
    // 换回图层那一帧已经把主画布上的旧身体擦掉了，之后不再碰它
    expect(cleared).toBeGreaterThan(0);
    expect(stage.calls.drawImage).toBe(drawn);
  });

  it('换成别的画风就藏起图层', () => {
    const { spawn, start } = scene('gemini-star');
    const pet = spawn(700);
    const { stage, renderer, layers } = start(true);
    renderer.draw(pet, none, T, DT);
    renderer.setSkin(findSkin('clawd'));
    renderer.draw(pet, none, T, DT);
    expect(layers.map((l) => l.style.display)).toEqual(['none', 'none']);
    expect(stage.calls.drawImage).toBe(1);
  });
});
