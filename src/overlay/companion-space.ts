import type { Pet } from '../engine/pet';
import { buildWorld, clipToScreens, screenAt, type Display, type World } from '../engine/world';

export const MIN_PLATFORM = 40;

/** 单屏覆盖窗口只显示当前屏。主宠仍能跨屏，搭档和迷你分身跟随覆盖窗口。 */
export class CompanionSpace {
  private viewport?: World;
  private source?: Pet['platforms'];
  private clipped: Pet['platforms'] = [];

  constructor(private main: Pet) {}

  setViewport(screen?: Display) {
    this.viewport = screen ? buildWorld([screen]) : undefined;
    this.source = undefined;
  }

  get world() { return this.viewport ?? this.main.world; }
  get screen() { return this.viewport?.screens[0] ?? this.main.screen; }

  get platforms() {
    if (!this.viewport) return this.main.platforms;
    if (this.source !== this.main.platforms) {
      this.source = this.main.platforms;
      this.clipped = clipToScreens(this.source, this.viewport.screens, MIN_PLATFORM);
    }
    return this.clipped;
  }

  moveToWorld(pet: Pet) {
    const outside = this.viewport && !screenAt(this.viewport, pet.pos.x, pet.pos.y);
    pet.setWorld(this.world);
    if (outside && pet.mode !== 'held') {
      const b = this.screen;
      pet.dropFrom((b.left + b.right) / 2, b.top + pet.halfH);
    }
  }
}
