/**
 * Local interaction statistics (docs/ROADMAP.md block 6, docs/SPEC.md
 * §4.5). Per-pet counters for how the visitor plays with the pet —
 * clicks, drags, throws, skill casts, elements visited, platform
 * landings and active time.
 *
 * PRIVACY FLOOR: the counters live in memory and, only when the host
 * opts in via `persistStats`, in localStorage on the visitor's own
 * device. Nothing here ever leaves the device: this module performs
 * no network I/O of any kind (a unit test scans this file's source to
 * keep it that way), and the storage seam is the same read/write pair
 * the element memory uses.
 */

/** A point-in-time reading of one pet's interaction counters. */
export interface PetStatsSnapshot {
  /** Quick, near-stationary presses on the pet. */
  petClicks: number;
  /** Completed drags (grab → release that was not a click). */
  drags: number;
  /** Drags released fast enough to count as throws. */
  throws: number;
  /** Successful skill casts, counted per skill id. */
  skillsCast: Record<string, number>;
  /** Distinct page elements the pet has stood on (descriptor count). */
  elementsVisited: number;
  /** Total landings on element surfaces (revisits included). */
  platformLandings: number;
  /** Milliseconds the session loop ran with this pet on a visible page. */
  sessionActiveMs: number;
}

/** One pet's stats entry in the multi-pet `getStats()` result. */
export interface PetStatsEntry extends PetStatsSnapshot {
  petId: string;
  index: number;
}

/** The multi-pet `getStats()` result shape (mirrors `getState()`). */
export interface MultiPetStats {
  pets: PetStatsEntry[];
  /**
   * Sum over all pets. `elementsVisited` sums the per-pet distinct
   * counts (the same element visited by two pets counts twice — the
   * per-pet descriptor sets are not merged).
   */
  totals: PetStatsSnapshot;
}

/** Storage seam for the optional localStorage persistence. */
export interface StatsStorage {
  read: () => string | null;
  write: (data: string) => void;
}

/** Cap on remembered visited-element descriptors (persistence size). */
export const STATS_VISITED_CAP = 500;

interface StoredStats {
  v: 1;
  petClicks: number;
  drags: number;
  throws: number;
  skillsCast: Record<string, number>;
  visitedKeys: string[];
  platformLandings: number;
  sessionActiveMs: number;
}

function emptySnapshot(): PetStatsSnapshot {
  return {
    petClicks: 0,
    drags: 0,
    throws: 0,
    skillsCast: {},
    elementsVisited: 0,
    platformLandings: 0,
    sessionActiveMs: 0,
  };
}

/** Sum several snapshots into one (the multi-pet totals). */
export function sumStats(snapshots: PetStatsSnapshot[]): PetStatsSnapshot {
  const totals = emptySnapshot();
  for (const snap of snapshots) {
    totals.petClicks += snap.petClicks;
    totals.drags += snap.drags;
    totals.throws += snap.throws;
    totals.elementsVisited += snap.elementsVisited;
    totals.platformLandings += snap.platformLandings;
    totals.sessionActiveMs += snap.sessionActiveMs;
    for (const [id, count] of Object.entries(snap.skillsCast)) {
      totals.skillsCast[id] = (totals.skillsCast[id] ?? 0) + count;
    }
  }
  return totals;
}

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * One pet's interaction counters. The runtime glue feeds it events
 * (pointer gestures, casts, landings, frame ticks); everything else —
 * panel display, the `getStats()` API, persistence — reads snapshots.
 */
export class PetStats {
  private petClicks = 0;
  private drags = 0;
  private throws = 0;
  private readonly skillsCast = new Map<string, number>();
  private readonly visitedKeys = new Set<string>();
  private platformLandings = 0;
  private sessionActiveMs = 0;

  /** A quick, near-stationary press on the pet. */
  recordClick(): void {
    this.petClicks++;
  }

  /** A completed drag (grab → release that was not a click). */
  recordDrag(): void {
    this.drags++;
  }

  /** A drag released fast enough to count as a throw. */
  recordThrow(): void {
    this.throws++;
  }

  /** A skill cast that actually happened (never a refused cast). */
  recordSkillCast(skillId: string): void {
    this.skillsCast.set(skillId, (this.skillsCast.get(skillId) ?? 0) + 1);
  }

  /**
   * The pet started standing on an element surface. `descriptorKey`
   * is the element-memory descriptor (null when the surface's element
   * has no descriptor — the landing still counts, the visit does not).
   */
  recordLanding(descriptorKey: string | null): void {
    this.platformLandings++;
    if (descriptorKey) this.visitedKeys.add(descriptorKey);
  }

  /** Advance the active-time counter by one frame. */
  tick(dtMs: number): void {
    if (dtMs > 0) this.sessionActiveMs += dtMs;
  }

  /** Zero every counter (the panel's reset button). */
  reset(): void {
    this.petClicks = 0;
    this.drags = 0;
    this.throws = 0;
    this.skillsCast.clear();
    this.visitedKeys.clear();
    this.platformLandings = 0;
    this.sessionActiveMs = 0;
  }

  /** A detached copy of the current counters. */
  snapshot(): PetStatsSnapshot {
    return {
      petClicks: this.petClicks,
      drags: this.drags,
      throws: this.throws,
      skillsCast: Object.fromEntries(this.skillsCast),
      elementsVisited: this.visitedKeys.size,
      platformLandings: this.platformLandings,
      sessionActiveMs: Math.round(this.sessionActiveMs),
    };
  }

  /** Restore counters saved by {@link saveTo}; garbage is ignored. */
  loadFrom(storage: StatsStorage): void {
    try {
      const raw = storage.read();
      if (!raw) return;
      const data = JSON.parse(raw) as Partial<StoredStats>;
      if (!data || typeof data !== 'object') return;
      this.petClicks = asCount(data.petClicks);
      this.drags = asCount(data.drags);
      this.throws = asCount(data.throws);
      this.platformLandings = asCount(data.platformLandings);
      this.sessionActiveMs = asCount(data.sessionActiveMs);
      this.skillsCast.clear();
      if (data.skillsCast && typeof data.skillsCast === 'object' && !Array.isArray(data.skillsCast)) {
        for (const [id, count] of Object.entries(data.skillsCast)) {
          const n = asCount(count);
          if (n > 0) this.skillsCast.set(id, n);
        }
      }
      this.visitedKeys.clear();
      if (Array.isArray(data.visitedKeys)) {
        for (const key of data.visitedKeys) {
          if (typeof key === 'string' && key) this.visitedKeys.add(key);
          if (this.visitedKeys.size >= STATS_VISITED_CAP) break;
        }
      }
    } catch {
      // Corrupt or unavailable storage: keep the zeroed counters.
    }
  }

  /** Persist the counters; storage failures are swallowed. */
  saveTo(storage: StatsStorage): void {
    try {
      const data: StoredStats = {
        v: 1,
        petClicks: this.petClicks,
        drags: this.drags,
        throws: this.throws,
        skillsCast: Object.fromEntries(this.skillsCast),
        visitedKeys: [...this.visitedKeys].slice(-STATS_VISITED_CAP),
        platformLandings: this.platformLandings,
        sessionActiveMs: Math.round(this.sessionActiveMs),
      };
      storage.write(JSON.stringify(data));
    } catch {
      // Storage blocked (privacy mode etc.): stats stay in-session.
    }
  }
}
