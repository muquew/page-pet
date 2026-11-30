import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_PETS, resolvePetSpecs } from '../src/session';
import type { PagePetConfig } from '../src/index';

const makeUrl = (petId: string): string => `packs/${petId}`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolvePetSpecs', () => {
  it('derives a single spec from the top-level fields (no pets array)', () => {
    const { specs, multi } = resolvePetSpecs(
      { pet: 'a', petUrl: 'u', personality: 'lazy', scale: 2 },
      makeUrl,
    );
    expect(multi).toBe(false);
    expect(specs).toEqual([{ petId: 'a', petUrl: 'u', personality: 'lazy', scale: 2 }]);
  });

  it('defaults the single pet to default-cat with a derived URL', () => {
    const { specs, multi } = resolvePetSpecs({}, makeUrl);
    expect(multi).toBe(false);
    expect(specs).toEqual([
      { petId: 'default-cat', petUrl: 'packs/default-cat', personality: undefined, scale: undefined },
    ]);
  });

  it('the pets array wins over the single-pet fields', () => {
    const { specs, multi } = resolvePetSpecs(
      { pet: 'solo', petUrl: 'solo-url', pets: [{ pet: 'x' }, { pet: 'y', petUrl: 'y-url' }] },
      makeUrl,
    );
    expect(multi).toBe(true);
    expect(specs.map((s) => s.petId)).toEqual(['x', 'y']);
    expect(specs[0].petUrl).toBe('packs/x');
    expect(specs[1].petUrl).toBe('y-url');
  });

  it('entries inherit top-level personality/scale and may override them', () => {
    const config: PagePetConfig = {
      personality: 'calm',
      scale: 1,
      pets: [
        { pet: 'a' },
        { pet: 'b', personality: 'lively', scale: 0.8 },
      ],
    };
    const { specs } = resolvePetSpecs(config, makeUrl);
    expect(specs[0]).toMatchObject({ personality: 'calm', scale: 1 });
    expect(specs[1]).toMatchObject({ personality: 'lively', scale: 0.8 });
  });

  it('skips invalid entries with a warning and keeps the valid ones', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = {
      pets: [null, {}, { pet: 3 }, { pet: '' }, { pet: 'ok' }],
    } as unknown as PagePetConfig;
    const { specs, multi } = resolvePetSpecs(config, makeUrl);
    expect(multi).toBe(true);
    expect(specs.map((s) => s.petId)).toEqual(['ok']);
    expect(warn).toHaveBeenCalledTimes(4);
  });

  it('caps the session at MAX_PETS pets with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pets = Array.from({ length: MAX_PETS + 2 }, (_, i) => ({ pet: `pet-${i}` }));
    const { specs } = resolvePetSpecs({ pets }, makeUrl);
    expect(specs).toHaveLength(MAX_PETS);
    expect(specs.map((s) => s.petId)).toEqual(['pet-0', 'pet-1', 'pet-2', 'pet-3', 'pet-4']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('an empty pets array yields no specs (and still counts as multi)', () => {
    const { specs, multi } = resolvePetSpecs({ pets: [] }, makeUrl);
    expect(multi).toBe(true);
    expect(specs).toEqual([]);
  });
});
