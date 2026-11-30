import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PetStats, sumStats } from '../../src/core/index';
import type { StatsStorage } from '../../src/core/index';

function memoryStorage(initial: string | null = null): StatsStorage & { data: string | null } {
  const box = {
    data: initial,
    read: () => box.data,
    write: (data: string) => {
      box.data = data;
    },
  };
  return box;
}

describe('PetStats', () => {
  it('starts at zero and counts each interaction kind', () => {
    const stats = new PetStats();
    expect(stats.snapshot()).toEqual({
      petClicks: 0,
      drags: 0,
      throws: 0,
      skillsCast: {},
      elementsVisited: 0,
      platformLandings: 0,
      sessionActiveMs: 0,
    });

    stats.recordClick();
    stats.recordClick();
    stats.recordDrag();
    stats.recordThrow();
    stats.recordSkillCast('sparkle');
    stats.recordSkillCast('sparkle');
    stats.recordSkillCast('thunder');
    stats.tick(1500);

    const snap = stats.snapshot();
    expect(snap.petClicks).toBe(2);
    expect(snap.drags).toBe(1);
    expect(snap.throws).toBe(1);
    expect(snap.skillsCast).toEqual({ sparkle: 2, thunder: 1 });
    expect(snap.sessionActiveMs).toBe(1500);
  });

  it('counts elements visited as distinct descriptors, landings as totals', () => {
    const stats = new PetStats();
    stats.recordLanding('button|button|Buy|1,2');
    stats.recordLanding('button|button|Buy|1,2'); // revisit: landing, not a new visit
    stats.recordLanding('a|link|Docs|0,0');
    stats.recordLanding(null); // descriptor-less surface: landing only

    const snap = stats.snapshot();
    expect(snap.elementsVisited).toBe(2);
    expect(snap.platformLandings).toBe(4);
  });

  it('reset returns every counter to zero', () => {
    const stats = new PetStats();
    stats.recordClick();
    stats.recordSkillCast('sparkle');
    stats.recordLanding('div|card|X|0,0');
    stats.tick(500);
    stats.reset();
    expect(stats.snapshot()).toEqual({
      petClicks: 0,
      drags: 0,
      throws: 0,
      skillsCast: {},
      elementsVisited: 0,
      platformLandings: 0,
      sessionActiveMs: 0,
    });
  });

  it('round-trips through storage (persistStats seam)', () => {
    const storage = memoryStorage();
    const stats = new PetStats();
    stats.recordClick();
    stats.recordDrag();
    stats.recordSkillCast('ember');
    stats.recordLanding('div|card|X|0,0');
    stats.recordLanding('div|card|Y|0,1');
    stats.tick(4200);
    stats.saveTo(storage);
    expect(storage.data).toContain('"v":1');

    const restored = new PetStats();
    restored.loadFrom(storage);
    expect(restored.snapshot()).toEqual(stats.snapshot());
  });

  it('ignores corrupt or partial stored data', () => {
    const stats = new PetStats();
    stats.loadFrom(memoryStorage('not json {'));
    stats.loadFrom(memoryStorage('{"petClicks":"lots","skillsCast":[1]}'));
    expect(stats.snapshot().petClicks).toBe(0);
    expect(stats.snapshot().skillsCast).toEqual({});

    stats.loadFrom(memoryStorage('{"petClicks":3,"visitedKeys":["a|b|c|0,0",7,""]}'));
    expect(stats.snapshot().petClicks).toBe(3);
    expect(stats.snapshot().elementsVisited).toBe(1);
  });

  it('survives a storage backend that throws', () => {
    const stats = new PetStats();
    const broken: StatsStorage = {
      read: () => {
        throw new Error('blocked');
      },
      write: () => {
        throw new Error('blocked');
      },
    };
    expect(() => stats.loadFrom(broken)).not.toThrow();
    expect(() => stats.saveTo(broken)).not.toThrow();
  });
});

describe('sumStats', () => {
  it('adds counters and merges skill casts per id', () => {
    const a = new PetStats();
    a.recordClick();
    a.recordSkillCast('sparkle');
    a.recordLanding('x');
    a.tick(1000);
    const b = new PetStats();
    b.recordClick();
    b.recordClick();
    b.recordSkillCast('sparkle');
    b.recordSkillCast('jolt');
    b.recordLanding('y');
    b.tick(2000);

    const totals = sumStats([a.snapshot(), b.snapshot()]);
    expect(totals.petClicks).toBe(3);
    expect(totals.skillsCast).toEqual({ sparkle: 2, jolt: 1 });
    expect(totals.elementsVisited).toBe(2);
    expect(totals.platformLandings).toBe(2);
    expect(totals.sessionActiveMs).toBe(3000);
  });
});

describe('privacy floor', () => {
  it('the stats module contains no network API usage', () => {
    const source = readFileSync(join(process.cwd(), 'src/core/stats.ts'), 'utf8');
    for (const needle of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource']) {
      expect(source).not.toContain(needle);
    }
  });
});
