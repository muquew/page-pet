import { describe, expect, it, vi } from 'vitest';
import { MEMORY_BONUS_CAP, PetMemory } from '../../src/core/index';
import type { MemoryStorage } from '../../src/core/index';

describe('PetMemory', () => {
  it('accumulates visits and clicks per key', () => {
    const memory = new PetMemory();
    expect(memory.countFor('a')).toBe(0);
    memory.recordVisit('a');
    memory.recordVisit('a');
    memory.recordClick('a');
    memory.recordClick('b');
    expect(memory.countFor('a')).toBe(3);
    expect(memory.countFor('b')).toBe(1);
    expect(memory.size).toBe(2);
  });

  it('ignores empty keys', () => {
    const memory = new PetMemory();
    memory.recordVisit('');
    memory.recordClick('');
    expect(memory.size).toBe(0);
  });

  it('gives a decision bonus that grows with familiarity and caps', () => {
    const memory = new PetMemory();
    expect(memory.bonusFor('a')).toBe(0);
    memory.recordVisit('a');
    expect(memory.bonusFor('a')).toBeCloseTo(0.25);
    for (let i = 0; i < 30; i++) memory.recordClick('a');
    expect(memory.bonusFor('a')).toBe(MEMORY_BONUS_CAP);
  });

  it('picks the most-interacted element as favorite, ties by recency', () => {
    const memory = new PetMemory();
    expect(memory.favoriteKey()).toBeNull();
    memory.recordVisit('a');
    memory.recordVisit('b');
    memory.recordVisit('b');
    expect(memory.favoriteKey()).toBe('b');
    memory.recordClick('a');
    memory.recordClick('a');
    // a now leads 3..2.
    expect(memory.favoriteKey()).toBe('a');
    memory.recordVisit('b');
    // Tied at 3..3: b was touched most recently.
    expect(memory.favoriteKey()).toBe('b');
  });

  it('only calls a key favorite once it has earned the title', () => {
    const memory = new PetMemory();
    memory.recordVisit('a');
    memory.recordVisit('a');
    expect(memory.isFavorite('a')).toBe(false);
    memory.recordClick('a');
    expect(memory.isFavorite('a')).toBe(true);
    expect(memory.isFavorite('other')).toBe(false);
  });

  it('evicts the least recently touched entries beyond the cap', () => {
    const memory = new PetMemory(3);
    memory.recordVisit('a');
    memory.recordVisit('b');
    memory.recordVisit('c');
    memory.recordVisit('a'); // touch a again: b becomes the oldest
    memory.recordVisit('d'); // overflows: b is evicted
    expect(memory.size).toBe(3);
    expect(memory.countFor('b')).toBe(0);
    expect(memory.countFor('a')).toBe(2);
    expect(memory.countFor('c')).toBe(1);
    expect(memory.countFor('d')).toBe(1);
  });

  it('round-trips through serialize/deserialize', () => {
    const memory = new PetMemory();
    memory.recordVisit('x');
    memory.recordVisit('x');
    memory.recordClick('y');
    const restored = PetMemory.deserialize(memory.serialize());
    expect(restored.countFor('x')).toBe(2);
    expect(restored.countFor('y')).toBe(1);
    expect(restored.favoriteKey()).toBe('x');
    expect(restored.size).toBe(2);
  });

  it('treats malformed stored data as an empty memory, never throws', () => {
    expect(PetMemory.deserialize(null).size).toBe(0);
    expect(PetMemory.deserialize('not json').size).toBe(0);
    expect(PetMemory.deserialize('{"nope":true}').size).toBe(0);
    expect(PetMemory.deserialize('[{"key":42},{"key":"ok","visits":2}]').countFor('ok')).toBe(2);
  });

  it('saves and loads through a storage adapter (persistence round-trip)', () => {
    let stored: string | null = null;
    const storage: MemoryStorage = {
      read: () => stored,
      write: (data) => {
        stored = data;
      },
    };
    const memory = new PetMemory();
    memory.recordVisit('btn|interactive|Buy|1,2');
    memory.recordClick('btn|interactive|Buy|1,2');
    memory.recordClick('btn|interactive|Buy|1,2');
    memory.saveTo(storage);
    expect(stored).not.toBeNull();

    const restored = new PetMemory();
    restored.loadFrom(storage);
    expect(restored.countFor('btn|interactive|Buy|1,2')).toBe(3);
    expect(restored.isFavorite('btn|interactive|Buy|1,2')).toBe(true);
  });

  it('survives a storage adapter that throws (storage unavailable)', () => {
    const storage: MemoryStorage = {
      read: () => {
        throw new Error('blocked');
      },
      write: () => {
        throw new Error('blocked');
      },
    };
    const memory = new PetMemory();
    memory.recordVisit('a');
    expect(() => memory.loadFrom(storage)).not.toThrow();
    expect(() => memory.saveTo(storage)).not.toThrow();
    expect(memory.countFor('a')).toBe(1);
  });

  it('does not touch storage when nothing asks it to (persistence is opt-in)', () => {
    const write = vi.fn();
    const storage: MemoryStorage = { read: () => null, write };
    const memory = new PetMemory();
    memory.recordVisit('a');
    memory.recordClick('a');
    // Recording alone never writes; only an explicit saveTo does.
    expect(write).not.toHaveBeenCalled();
    memory.saveTo(storage);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
