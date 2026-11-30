/**
 * Element effects (docs/DESIGN.md §8, docs/SPEC.md §5): the reactions
 * page elements show when a skill hits them. Effects are pure CSS
 * animations delivered through ONE `<style>` element the engine injects
 * into the host document, plus one marker class per effect on each hit
 * element. Everything is temporary — transform / filter / box-shadow
 * only, never layout, attributes or listeners — and destroy() removes
 * every trace, including mid-effect. The one effect that touches
 * content is 'scatter': it wraps the element's direct text in letter
 * spans, after saving the original innerHTML, and cleanup restores
 * that HTML verbatim.
 */

/** Built-in element effect looks (docs/SPEC.md §5). */
export type ElementEffectType =
  | 'shake'
  | 'glow'
  | 'flip'
  | 'bounce'
  | 'scatter'
  | 'tilt'
  | 'shatter';

/** Viewport-space rect + sampled color handed to the shard spawner. */
export interface ShatterInfo {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

export interface ElementEffectsOptions {
  /**
   * Called once when a 'shatter' effect lands, with the element's
   * viewport rect and sampled background color, so the runtime can
   * spawn shard particles there. The CSS half of shatter is only a
   * jitter + settle (an approximation — the element never actually
   * breaks); the shards sell the effect.
   */
  onShatter?: (info: ShatterInfo) => void;
}

/** Id of the single injected style element. */
export const EFFECTS_STYLE_ID = 'page-pet-effects-style';

const CLASS_PREFIX = 'page-pet-fx-';

export function effectClassName(type: ElementEffectType): string {
  return `${CLASS_PREFIX}${type}`;
}

const STYLE_TEXT = `
.${CLASS_PREFIX}shake { animation-name: page-pet-fx-shake; animation-timing-function: ease-in-out; }
.${CLASS_PREFIX}glow { animation-name: page-pet-fx-glow; animation-timing-function: ease-in-out; }
.${CLASS_PREFIX}flip { animation-name: page-pet-fx-flip; animation-timing-function: ease-in-out; }
.${CLASS_PREFIX}bounce { animation-name: page-pet-fx-bounce; animation-timing-function: ease-in-out; }
.${CLASS_PREFIX}tilt { animation-name: page-pet-fx-tilt; animation-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1); }
.${CLASS_PREFIX}shatter { animation-name: page-pet-fx-shatter; animation-timing-function: linear; }
.${CLASS_PREFIX}scatter { }
.${CLASS_PREFIX}letter { display: inline-block; }
@keyframes page-pet-fx-tilt {
  0% { transform: rotate(0deg); }
  35% { transform: rotate(6deg); }
  60% { transform: rotate(-2deg); }
  80% { transform: rotate(1deg); }
  100% { transform: rotate(0deg); }
}
@keyframes page-pet-fx-shatter {
  0%, 100% { transform: translate(0, 0) rotate(0deg); }
  10% { transform: translate(-3px, 2px) rotate(-1.2deg); }
  22% { transform: translate(3px, -2px) rotate(1.2deg); }
  34% { transform: translate(-2px, -3px) rotate(-0.8deg); }
  46% { transform: translate(2px, 3px) rotate(0.8deg); }
  58% { transform: translate(-1px, 1px) rotate(-0.4deg); }
  72% { transform: translate(0, -5px); }
  86% { transform: translate(0, 1px); }
}
@keyframes page-pet-fx-shake {
  0%, 100% { transform: translateX(0); }
  15% { transform: translateX(-5px) rotate(-1deg); }
  35% { transform: translateX(5px) rotate(1deg); }
  55% { transform: translateX(-4px); }
  75% { transform: translateX(3px); }
}
@keyframes page-pet-fx-glow {
  0%, 100% { box-shadow: 0 0 0 0 rgba(255, 196, 64, 0); filter: brightness(1); }
  50% { box-shadow: 0 0 18px 6px rgba(255, 196, 64, 0.85); filter: brightness(1.18); }
}
@keyframes page-pet-fx-flip {
  0% { transform: rotateY(0deg); }
  50% { transform: rotateY(180deg); }
  100% { transform: rotateY(360deg); }
}
@keyframes page-pet-fx-bounce {
  0%, 100% { transform: translateY(0); }
  30% { transform: translateY(-14px); }
  55% { transform: translateY(0); }
  75% { transform: translateY(-7px); }
}
`;

interface ActiveEffect {
  type: ElementEffectType;
  timer: ReturnType<typeof setTimeout>;
  /** The element's inline animation-duration before the effect (''). */
  prevDuration: string;
  /**
   * For 'scatter': the element's innerHTML before its direct text was
   * wrapped into letter spans. Restoring it verbatim is the cleanup —
   * byte-exact by construction.
   */
  savedHtml?: string;
}

export class ElementEffects {
  private readonly doc: Document;
  private readonly onShatter?: (info: ShatterInfo) => void;
  private styleEl: HTMLStyleElement | null = null;
  private readonly active = new Map<Element, ActiveEffect>();

  constructor(doc: Document = document, options: ElementEffectsOptions = {}) {
    this.doc = doc;
    this.onShatter = options.onShatter;
  }

  /** Number of elements currently under an effect. */
  get activeCount(): number {
    return this.active.size;
  }

  /** Whether the shared style element is in the host document. */
  get styleInjected(): boolean {
    return this.styleEl !== null && this.styleEl.isConnected;
  }

  /**
   * Put `el` under `type` for `durationMs`. An element carries at most
   * one effect at a time: re-hitting an affected element only refreshes
   * its remaining time (docs/SPEC.md §5). 'scatter' is the exception
   * that proves the rule — while an element is scattered it is busy:
   * a second scatter only refreshes, and any other effect first
   * restores the element, then applies.
   */
  apply(el: Element, type: ElementEffectType, durationMs: number): void {
    this.ensureStyle();
    const existing = this.active.get(el);
    if (existing) {
      if (existing.type === 'scatter' && type === 'scatter') {
        clearTimeout(existing.timer);
        existing.timer = setTimeout(() => this.remove(el), durationMs);
        return;
      }
      if (existing.type === 'scatter' || type === 'scatter') {
        // Switching to or from scatter goes through a full restore.
        this.remove(el);
      } else {
        clearTimeout(existing.timer);
        if (existing.type !== type) {
          el.classList.remove(effectClassName(existing.type));
          el.classList.add(effectClassName(type));
          existing.type = type;
        }
        if (el instanceof HTMLElement) el.style.animationDuration = `${durationMs}ms`;
        existing.timer = setTimeout(() => this.remove(el), durationMs);
        return;
      }
    }
    const prevDuration = el instanceof HTMLElement ? el.style.animationDuration : '';
    const entry: ActiveEffect = {
      type,
      timer: setTimeout(() => this.remove(el), durationMs),
      prevDuration,
    };
    if (type === 'scatter' && el instanceof HTMLElement) {
      entry.savedHtml = el.innerHTML;
      this.wrapLetters(el);
    }
    el.classList.add(effectClassName(type));
    if (el instanceof HTMLElement) el.style.animationDuration = `${durationMs}ms`;
    this.active.set(el, entry);
    if (type === 'shatter') this.fireShatter(el);
  }

  /** End the effect on one element right now (no-op when unaffected). */
  remove(el: Element): void {
    const entry = this.active.get(el);
    if (!entry) return;
    clearTimeout(entry.timer);
    el.classList.remove(effectClassName(entry.type));
    if (el instanceof HTMLElement) {
      el.style.animationDuration = entry.prevDuration;
      if (entry.savedHtml !== undefined) el.innerHTML = entry.savedHtml;
    }
    this.active.delete(el);
  }

  /**
   * Wrap the element's direct text into per-letter spans with small
   * random offsets/rotations (the 'scatter' effect). Child elements
   * are left untouched; whitespace stays unwrapped so line breaking
   * is unchanged. Cleanup never edits the spans back out — it
   * restores the saved innerHTML wholesale (see ActiveEffect).
   */
  private wrapLetters(el: HTMLElement): void {
    for (const node of [...el.childNodes]) {
      if (node.nodeType !== 3) continue;
      const text = node.textContent ?? '';
      if (text.trim().length === 0) continue;
      const fragment = this.doc.createDocumentFragment();
      for (const ch of text) {
        if (/\s/.test(ch)) {
          fragment.appendChild(this.doc.createTextNode(ch));
          continue;
        }
        const span = this.doc.createElement('span');
        span.className = `${CLASS_PREFIX}letter`;
        const dx = (Math.random() - 0.5) * 7;
        const dy = (Math.random() - 0.5) * 6;
        const rot = (Math.random() - 0.5) * 28;
        span.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
        span.textContent = ch;
        fragment.appendChild(span);
      }
      node.replaceWith(fragment);
    }
  }

  /** Sample the element's rect + background and notify the spawner. */
  private fireShatter(el: Element): void {
    if (!this.onShatter) return;
    const rect = el.getBoundingClientRect();
    let color = '';
    try {
      color = this.doc.defaultView?.getComputedStyle(el).backgroundColor ?? '';
    } catch {
      color = '';
    }
    if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') {
      color = 'rgb(128, 128, 128)';
    }
    this.onShatter({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      color,
    });
  }

  /**
   * Remove every effect, every marker class and the injected style
   * element — safe to call mid-effect and more than once.
   */
  destroy(): void {
    for (const el of [...this.active.keys()]) this.remove(el);
    this.styleEl?.remove();
    this.styleEl = null;
  }

  private ensureStyle(): void {
    if (this.styleEl?.isConnected) return;
    const existing = this.doc.getElementById(EFFECTS_STYLE_ID);
    if (existing instanceof HTMLStyleElement) {
      this.styleEl = existing;
      return;
    }
    const style = this.doc.createElement('style');
    style.id = EFFECTS_STYLE_ID;
    style.textContent = STYLE_TEXT;
    (this.doc.head ?? this.doc.documentElement).appendChild(style);
    this.styleEl = style;
  }
}
