import { describe, expect, it } from 'vitest';
import { ManifestError, loadPetPack, parseManifest } from '../../src/assets/index';

const validManifest = {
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

describe('parseManifest', () => {
  it('accepts a valid manifest', () => {
    const manifest = parseManifest(validManifest);
    expect(manifest.id).toBe('default-cat');
    expect(manifest.frameWidth).toBe(96);
    expect(manifest.anchor).toEqual({ x: 0.5, y: 1 });
    expect(Object.keys(manifest.actions)).toEqual(['idle', 'walk', 'fall']);
  });

  it('rejects a pack missing a required action', () => {
    const { fall: _fall, ...actionsWithoutFall } = validManifest.actions;
    const data = { ...validManifest, actions: actionsWithoutFall };
    expect(() => parseManifest(data)).toThrow(ManifestError);
    expect(() => parseManifest(data)).toThrow(/fall/);
  });

  it('rejects a non kebab-case id', () => {
    const data = { ...validManifest, id: 'Default Cat!' };
    expect(() => parseManifest(data)).toThrow(ManifestError);
    expect(() => parseManifest(data)).toThrow(/id/);
  });

  it('rejects an out-of-range anchor', () => {
    const data = { ...validManifest, anchor: { x: 1.5, y: 1 } };
    expect(() => parseManifest(data)).toThrow(ManifestError);
  });

  it('rejects a non-object manifest', () => {
    expect(() => parseManifest('nope')).toThrow(ManifestError);
    expect(() => parseManifest(null)).toThrow(ManifestError);
  });
});

/** Minimal Image stand-in: fires onload as soon as src is assigned. */
function fakeCreateImage(): HTMLImageElement {
  const img = {
    onload: null as (() => void) | null,
    onerror: null as (() => void) | null,
    _src: '',
  };
  Object.defineProperty(img, 'src', {
    set(value: string) {
      img._src = value;
      queueMicrotask(() => img.onload?.());
    },
    get() {
      return img._src;
    },
  });
  return img as unknown as HTMLImageElement;
}

function fakeFetch(payload: unknown): typeof fetch {
  return (async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  })) as unknown as typeof fetch;
}

describe('parseManifest renderer kinds', () => {
  it('defaults renderer to sprite when absent', () => {
    expect(parseManifest(validManifest).renderer).toBe('sprite');
  });

  it('accepts a vector pack with the required actions', () => {
    const manifest = parseManifest({ ...validManifest, renderer: 'vector' });
    expect(manifest.renderer).toBe('vector');
  });

  it('rejects an unknown renderer kind', () => {
    expect(() => parseManifest({ ...validManifest, renderer: 'hologram' })).toThrow(ManifestError);
    expect(() => parseManifest({ ...validManifest, renderer: 'hologram' })).toThrow(/renderer/);
  });

  it('still requires the core actions for vector packs', () => {
    const { fall: _fall, ...actionsWithoutFall } = validManifest.actions;
    expect(() =>
      parseManifest({ ...validManifest, renderer: 'vector', actions: actionsWithoutFall }),
    ).toThrow(/fall/);
  });
});

const puppetManifest = {
  id: 'puppet-cat',
  name: 'Puppet Cat',
  version: '0.1.0',
  author: 'page-pet',
  renderer: 'puppet',
  frameWidth: 96,
  frameHeight: 96,
  anchor: { x: 0.5, y: 1 },
  layers: {
    body: 'layers/body.webp',
    head: 'layers/head.webp',
    earL: 'layers/ear-l.webp',
    earR: 'layers/ear-r.webp',
    tail: 'layers/tail.webp',
    eyeOpen: 'layers/eye-open.webp',
    eyeClosed: 'layers/eye-closed.webp',
    legL: 'layers/leg-l.webp',
    legR: 'layers/leg-r.webp',
  },
  pivots: { head: { x: 48, y: 52 }, tail: { x: 70, y: 80 } },
};

describe('parseManifest puppet packs', () => {
  it('accepts a puppet pack without actions', () => {
    const manifest = parseManifest(puppetManifest);
    expect(manifest.renderer).toBe('puppet');
    expect(manifest.actions).toEqual({});
    expect(manifest.layers?.head).toBe('layers/head.webp');
    expect(manifest.pivots?.head).toEqual({ x: 48, y: 52 });
  });

  it('rejects a puppet pack missing a layer', () => {
    const { earR: _earR, ...layers } = puppetManifest.layers;
    expect(() => parseManifest({ ...puppetManifest, layers })).toThrow(ManifestError);
    expect(() => parseManifest({ ...puppetManifest, layers })).toThrow(/earR/);
  });

  it('rejects a puppet pack with no layers at all', () => {
    const { layers: _layers, ...rest } = puppetManifest;
    expect(() => parseManifest(rest)).toThrow(/layers/);
  });

  it('rejects a pivot outside the frame', () => {
    expect(() =>
      parseManifest({ ...puppetManifest, pivots: { head: { x: 480, y: 52 } } }),
    ).toThrow(/pivot/);
  });
});

describe('parseManifest live2d packs', () => {
  const live2dManifest = {
    id: 'live2d-cat',
    name: 'Live2D Cat',
    version: '0.1.0',
    author: 'page-pet',
    renderer: 'live2d',
    model: 'model/live2d-cat.model3.json',
    frameWidth: 220,
    frameHeight: 260,
    anchor: { x: 0.5, y: 1 },
  };

  it('accepts a live2d pack with a model', () => {
    const manifest = parseManifest(live2dManifest);
    expect(manifest.renderer).toBe('live2d');
    expect(manifest.model).toBe('model/live2d-cat.model3.json');
    expect(manifest.actions).toEqual({});
  });

  it('rejects a live2d pack without a model', () => {
    const { model: _model, ...rest } = live2dManifest;
    expect(() => parseManifest(rest)).toThrow(ManifestError);
    expect(() => parseManifest(rest)).toThrow(/model/);
  });
});

describe('loadPetPack', () => {
  it('loads and validates the manifest and every sprite', async () => {
    const pack = await loadPetPack('https://example.com/pets/default-cat/', {
      fetchFn: fakeFetch(validManifest),
      createImage: fakeCreateImage,
    });
    expect(pack.manifest.id).toBe('default-cat');
    expect(pack.baseUrl).toBe('https://example.com/pets/default-cat');
    expect(pack.sprites.size).toBe(3);
    expect(pack.sprites.get('idle')).toBeDefined();
  });

  it('rejects with ManifestError when the fetched manifest is invalid', async () => {
    await expect(
      loadPetPack('https://example.com/pets/bad', {
        fetchFn: fakeFetch({ id: 'Bad Id' }),
        createImage: fakeCreateImage,
      }),
    ).rejects.toThrow(ManifestError);
  });

  it('loads puppet layer images instead of action sprites', async () => {
    const pack = await loadPetPack('https://example.com/pets/puppet-cat', {
      fetchFn: fakeFetch(puppetManifest),
      createImage: fakeCreateImage,
    });
    expect(pack.manifest.renderer).toBe('puppet');
    expect(pack.sprites.size).toBe(0);
    expect(pack.layers?.size).toBe(9);
    expect(pack.layers?.get('eyeOpen')).toBeDefined();
  });

  it('loads no images at all for a live2d pack', async () => {
    const pack = await loadPetPack('https://example.com/pets/live2d-cat', {
      fetchFn: fakeFetch({
        id: 'live2d-cat',
        name: 'Live2D Cat',
        version: '0.1.0',
        author: 'page-pet',
        renderer: 'live2d',
        model: 'model/live2d-cat.model3.json',
        frameWidth: 220,
        frameHeight: 260,
        anchor: { x: 0.5, y: 1 },
      }),
      createImage: () => {
        throw new Error('live2d packs must not load images');
      },
    });
    expect(pack.sprites.size).toBe(0);
    expect(pack.layers).toBeUndefined();
  });
});
