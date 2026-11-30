/**
 * Element effects (docs/DESIGN.md §8, docs/SPEC.md §5): the reactions
 * page elements show when a skill hits them. Effects are pure CSS
 * animations delivered through ONE `<style>` element the engine injects
 * into the host document, plus one marker class per effect on each hit
 * element. Everything is temporary — transform / filter / box-shadow
 * only, never layout, content, attributes or listeners — and destroy()
 * removes every trace, including mid-effect.
 */

/** Built-in element effect looks (docs/SPEC.md §5). */
export type ElementEffectType = 'shake' | 'glow' | 'flip' | 'bounce';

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
}

export class ElementEffects {
  private readonly doc: Document;
  private styleEl: HTMLStyleElement | null = null;
  private readonly active = new Map<Element, ActiveEffect>();

  constructor(doc: Document = document) {
    this.doc = doc;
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
   * its remaining time (docs/SPEC.md §5).
   */
  apply(el: Element, type: ElementEffectType, durationMs: number): void {
    this.ensureStyle();
    const existing = this.active.get(el);
    if (existing) {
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
    const prevDuration = el instanceof HTMLElement ? el.style.animationDuration : '';
    el.classList.add(effectClassName(type));
    if (el instanceof HTMLElement) el.style.animationDuration = `${durationMs}ms`;
    const timer = setTimeout(() => this.remove(el), durationMs);
    this.active.set(el, { type, timer, prevDuration });
  }

  /** End the effect on one element right now (no-op when unaffected). */
  remove(el: Element): void {
    const entry = this.active.get(el);
    if (!entry) return;
    clearTimeout(entry.timer);
    el.classList.remove(effectClassName(entry.type));
    if (el instanceof HTMLElement) el.style.animationDuration = entry.prevDuration;
    this.active.delete(el);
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
