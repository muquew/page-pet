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
});
