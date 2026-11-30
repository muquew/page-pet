import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseManifest } from '../src/assets/index';
import type { PetPack } from '../src/assets/index';
import { PetSession } from '../src/session';
import type { LoadedPet } from '../src/session';
import type { PagePetConfig } from '../src/index';
import { createConfigPanel } from '../src/panel/index';

const manifestJson = {
  id: 'default-cat',
  name: 'Default Cat',
  version: '0.1.0',
  author: 'page-pet',
  frameWidth: 96,
  frameHeight: 96,
  anchor: { x: 0.5, y: 1 },
  actions: {
    idle: { sprite: 'sprites/idle.webp', frames: 4, fps: 4, loop: true, interruptible: true },
    walk: { sprite: 'sprites/walk.webp', frames: 4, fps: 8, loop: true, interruptible: true },
    fall: { sprite: 'sprites/fall.webp', frames: 2, fps: 6, loop: true, interruptible: false },
  },
};

/** jsdom has no canvas 2d context: hand the Renderer a no-op proxy. */
function stubCanvasContext(): void {
  const ctx = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop === 'symbol') return undefined;
        return () => undefined;
      },
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
}

function makeSession(config: PagePetConfig, petCount = 1): PetSession {
  const manifest = parseManifest(manifestJson);
  const pack: PetPack = { manifest, sprites: new Map() };
  const loaded: LoadedPet[] = Array.from({ length: petCount }, (_, i) => ({
    spec: {
      petId: 'default-cat',
      petUrl: 'packs/default-cat',
      personality: config.pets?.[i]?.personality ?? config.personality,
      scale: config.pets?.[i]?.scale ?? config.scale,
    },
    pack,
  }));
  const container = document.createElement('div');
  document.body.appendChild(container);
  return new PetSession({
    container,
    hostElement: null,
    config,
    loaded,
    multi: petCount > 1,
    emit: () => {},
  });
}

let session: PetSession | null = null;

beforeEach(() => {
  stubCanvasContext();
});

afterEach(() => {
  session?.stop();
  session = null;
  document.body.innerHTML = '';
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('session getStats', () => {
  it('returns the plain snapshot in single-pet mode', () => {
    session = makeSession({});
    const stats = session.getStats();
    expect(stats).toEqual({
      petClicks: 0,
      drags: 0,
      throws: 0,
      skillsCast: {},
      elementsVisited: 0,
      platformLandings: 0,
      sessionActiveMs: 0,
    });
  });

  it('counts a successful cast per skill id', () => {
    session = makeSession({});
    session.castSkill('sparkle');
    const stats = session.getStats();
    expect(stats && 'skillsCast' in stats && stats.skillsCast).toEqual({ sparkle: 1 });
  });

  it('returns { pets, totals } in multi-pet mode and honors targets', () => {
    session = makeSession({}, 2);
    session.castSkill('sparkle', 1);
    const all = session.getStats();
    expect(all && 'pets' in all).toBe(true);
    if (!all || !('pets' in all)) throw new Error('expected multi stats');
    expect(all.pets).toHaveLength(2);
    expect(all.pets[0].skillsCast).toEqual({});
    expect(all.pets[1].skillsCast).toEqual({ sparkle: 1 });
    expect(all.totals.skillsCast).toEqual({ sparkle: 1 });

    const targeted = session.getStats(1);
    expect(targeted && 'petId' in targeted && targeted.petId).toBe('default-cat');
    expect(targeted && 'index' in targeted && targeted.index).toBe(1);
    expect(session.getStats(9)).toBeNull();
    expect(session.getStats('nope')).toBeNull();
  });

  it('resetStats zeroes the targeted pet only, or all pets untargeted', () => {
    session = makeSession({}, 2);
    session.castSkill('sparkle', 0);
    session.castSkill('sparkle', 1);
    session.resetStats(0);
    expect(session.getStats(0)?.skillsCast).toEqual({});
    expect(session.getStats(1)?.skillsCast).toEqual({ sparkle: 1 });
    session.resetStats();
    expect(session.getStats(1)?.skillsCast).toEqual({});
  });
});

describe('panel facade hot-updates', () => {
  it('setPersonality is visible in getState without a restart', () => {
    session = makeSession({});
    const [pet] = session.panelPets();
    pet.setPersonality({ activity: 0.95, bravery: 0.1 });
    expect(session.getState()?.personality).toEqual({
      activity: 0.95,
      curiosity: 0.5,
      sleepiness: 0.5,
      bravery: 0.1,
    });
    pet.setPersonality('lazy');
    expect(session.getState()?.personality.sleepiness).toBe(0.9);
  });

  it('setScale re-fits the frame size and clamps the factor', () => {
    session = makeSession({});
    const [pet] = session.panelPets();
    expect(pet.scale).toBe(1);
    pet.setScale(2);
    expect(pet.scale).toBe(2);
    pet.setScale(99);
    expect(pet.scale).toBe(3);
  });

  it('forbidden-zone accessors split rects from selectors and apply live', () => {
    const config: PagePetConfig = {
      forbiddenZones: [{ x: 1, y: 2, width: 30, height: 40 }, '#ad-banner'],
    };
    session = makeSession(config);
    expect(session.forbiddenRectZones()).toEqual([{ x: 1, y: 2, width: 30, height: 40 }]);
    expect(session.forbiddenSelectorZones()).toEqual(['#ad-banner']);
    session.setForbiddenRectZones([{ x: 5, y: 6, width: 70, height: 80 }]);
    expect(config.forbiddenZones).toEqual([
      { x: 5, y: 6, width: 70, height: 80 },
      '#ad-banner',
    ]);
  });

  it('per-skill autonomous toggles gate the castable pool', () => {
    session = makeSession({});
    const [pet] = session.panelPets();
    expect(pet.skillIds()).toContain('sparkle');
    expect(pet.autoSkillEnabled('sparkle')).toBe(true);
    pet.setAutoSkillEnabled('sparkle', false);
    expect(pet.autoSkillEnabled('sparkle')).toBe(false);
    pet.setAutoSkillEnabled('sparkle', true);
    expect(pet.autoSkillEnabled('sparkle')).toBe(true);
  });
});

describe('config panel DOM', () => {
  it('builds the panel, applies a drawn zone, and removes all traces on close', () => {
    session = makeSession({});
    const handle = createConfigPanel(session);

    const root = document.querySelector('.page-pet-panel');
    expect(root).not.toBeNull();
    expect(document.getElementById('page-pet-panel-style')).not.toBeNull();
    // Every panel element is excluded from sensing.
    expect(root?.getAttribute('data-pet')).toBe('ignore');

    // Draw a zone: enter draw mode, drag a rectangle on the layer.
    const drawButton = [...document.querySelectorAll('.page-pet-panel button')].find((b) =>
      b.textContent?.includes('圈选禁区'),
    );
    expect(drawButton).toBeDefined();
    drawButton?.click();
    const layer = document.querySelector('.page-pet-panel-draw-layer');
    expect(layer).not.toBeNull();
    const drag = (type: string, x: number, y: number): void => {
      layer?.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }));
    };
    drag('pointerdown', 100, 100);
    drag('pointermove', 260, 220);
    drag('pointerup', 260, 220);
    expect(session.forbiddenRectZones()).toEqual([{ x: 100, y: 100, width: 160, height: 120 }]);
    expect(document.querySelectorAll('.page-pet-panel-zones .pp-zone')).toHaveLength(1);
    drawButton?.click(); // leave draw mode
    expect(document.querySelector('.page-pet-panel-draw-layer')).toBeNull();

    handle.close();
    expect(document.querySelector('.page-pet-panel')).toBeNull();
    expect(document.querySelector('.page-pet-panel-zones')).toBeNull();
    expect(document.getElementById('page-pet-panel-style')).toBeNull();
  });

  it('personality sliders drive the running pet', () => {
    session = makeSession({});
    const handle = createConfigPanel(session);
    const slider = document.querySelector<HTMLInputElement>(
      '.page-pet-panel input[aria-label="default-cat 活泼度"]',
    );
    expect(slider).not.toBeNull();
    if (!slider) throw new Error('slider missing');
    slider.value = '90';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(session.getState()?.personality.activity).toBe(0.9);
    handle.close();
  });
});
