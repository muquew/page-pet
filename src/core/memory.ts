/**
 * Pet memory (docs/ROADMAP.md block 2): the pet remembers page elements
 * it has visited — stood on or gone to watch — and elements the user
 * clicks often. Elements are keyed by a stable-ish descriptor string
 * built by the runtime (tag + role/kind + direct-text snippet + coarse
 * position bucket), never by DOM reference: elements may be destroyed
 * and recreated, and the descriptor lets the pet recognize "the same"
 * element again.
 *
 * Favorites bias decisions: known elements get a weight bonus when the
 * pet picks somewhere to go, and the pet occasionally returns to its
 * single favorite spot. Memory is in-memory by default; the host can
 * opt into localStorage persistence (docs/SPEC.md §4, `persistMemory`).
 */

/** One remembered element. */
export interface MemoryEntry {
  key: string;
  /** Times the pet stood on or went to watch this element. */
  visits: number;
  /** Times the user clicked this element. */
  clicks: number;
  /** Monotonic touch counter driving LRU eviction. */
  lastTouched: number;
}

/** Hard cap on remembered elements; the least recently touched go first. */
export const MEMORY_CAP = 50;
/** Total interactions (visits + clicks) an element needs to be a favorite. */
export const FAVORITE_MIN_COUNT = 3;
/** Per-interaction decision weight bonus, capped by {@link MEMORY_BONUS_CAP}. */
export const MEMORY_BONUS_PER_COUNT = 0.25;
export const MEMORY_BONUS_CAP = 3;

/** Minimal storage seam for persistence (localStorage in the runtime). */
export interface MemoryStorage {
  read(): string | null;
  write(data: string): void;
}

export class PetMemory {
  private readonly entries = new Map<string, MemoryEntry>();
  private touchCounter = 0;
  private readonly cap: number;

  constructor(cap: number = MEMORY_CAP) {
    this.cap = cap;
  }

  get size(): number {
    return this.entries.size;
  }

  /** The pet stood on or went to watch this element. */
  recordVisit(key: string): void {
    this.record(key, 'visits');
  }

  /** The user clicked this element. */
  recordClick(key: string): void {
    this.record(key, 'clicks');
  }

  /** Total interactions recorded for a key (0 when unknown). */
  countFor(key: string): number {
    const entry = this.entries.get(key);
    return entry ? entry.visits + entry.clicks : 0;
  }

  /** Decision weight bonus for targeting this element (≥ 0). */
  bonusFor(key: string): number {
    return Math.min(this.countFor(key) * MEMORY_BONUS_PER_COUNT, MEMORY_BONUS_CAP);
  }

  /**
   * The single most-interacted element's key, or null when nothing has
   * been remembered yet. Ties break toward the most recently touched.
   */
  favoriteKey(): string | null {
    let best: MemoryEntry | null = null;
    for (const entry of this.entries.values()) {
      const total = entry.visits + entry.clicks;
      if (
        !best ||
        total > best.visits + best.clicks ||
        (total === best.visits + best.clicks && entry.lastTouched > best.lastTouched)
      ) {
        best = entry;
      }
    }
    return best ? best.key : null;
  }

  /** Whether this key is the favorite and has earned the title. */
  isFavorite(key: string): boolean {
    return this.countFor(key) >= FAVORITE_MIN_COUNT && this.favoriteKey() === key;
  }

  /** Serialize for storage. Inverse of {@link PetMemory.deserialize}. */
  serialize(): string {
    return JSON.stringify([...this.entries.values()]);
  }

  /**
   * Restore from {@link serialize} output. Malformed data yields an
   * empty memory rather than throwing — a corrupt store must never
   * break the pet (docs/SPEC.md §4 principle).
   */
  static deserialize(json: string | null): PetMemory {
    const memory = new PetMemory();
    if (!json) return memory;
    try {
      const data: unknown = JSON.parse(json);
      if (!Array.isArray(data)) return memory;
      for (const raw of data) {
        if (!raw || typeof raw !== 'object') continue;
        const { key, visits, clicks } = raw as Record<string, unknown>;
        if (typeof key !== 'string' || key.length === 0) continue;
        const entry: MemoryEntry = {
          key,
          visits: typeof visits === 'number' && visits > 0 ? Math.floor(visits) : 0,
          clicks: typeof clicks === 'number' && clicks > 0 ? Math.floor(clicks) : 0,
          lastTouched: ++memory.touchCounter,
        };
        if (entry.visits + entry.clicks > 0) memory.entries.set(key, entry);
      }
      memory.evictOverflow();
    } catch {
      return new PetMemory();
    }
    return memory;
  }

  /** Load from a storage adapter (null read → keep current contents). */
  loadFrom(storage: MemoryStorage): void {
    let data: string | null = null;
    try {
      data = storage.read();
    } catch {
      return; // storage unavailable: stay in-memory
    }
    if (data === null) return;
    const restored = PetMemory.deserialize(data);
    this.entries.clear();
    for (const entry of restored.entries.values()) this.entries.set(entry.key, entry);
    this.touchCounter = restored.touchCounter;
  }

  /** Save through a storage adapter; failures are swallowed. */
  saveTo(storage: MemoryStorage): void {
    try {
      storage.write(this.serialize());
    } catch {
      // Storage full/blocked: persistence is best-effort only.
    }
  }

  private record(key: string, field: 'visits' | 'clicks'): void {
    if (!key) return;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { key, visits: 0, clicks: 0, lastTouched: 0 };
      this.entries.set(key, entry);
    }
    entry[field] += 1;
    entry.lastTouched = ++this.touchCounter;
    this.evictOverflow();
  }

  private evictOverflow(): void {
    while (this.entries.size > this.cap) {
      let oldest: MemoryEntry | null = null;
      for (const entry of this.entries.values()) {
        if (!oldest || entry.lastTouched < oldest.lastTouched) oldest = entry;
      }
      if (!oldest) break;
      this.entries.delete(oldest.key);
    }
  }
}
