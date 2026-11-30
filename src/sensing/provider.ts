/**
 * DOM geometry provider: reads real layout from the host document.
 * Rects come from `getBoundingClientRect()` (viewport space); normal
 * elements are shifted into document space with the scroll offsets,
 * fixed/sticky elements keep viewport space and are flagged `fixed`.
 *
 * Same-origin iframes (docs/SPEC.md §7): candidates descend into
 * accessible frame documents (depth-capped), and an inner element's
 * rect is resolved into the TOP document's space by accumulating each
 * frame's content-box origin (frame rect + border width) up the
 * chain. Cross-origin frames expose no document and are skipped
 * silently. While the engine runs, frame documents get their own
 * mutation/scroll watchers (their changes are invisible to the top
 * document's observers) and frame elements a `load` listener (a
 * navigation swaps the inner document wholesale). Inner `fixed` /
 * `sticky` positioning is relative to the frame's viewport, so in
 * top space an inner element counts as fixed only when a frame in
 * its chain is itself viewport-locked.
 */

import type { ElementFacts, GeometryProvider, ViewportInfo } from './types';

/** Tags that never render a box of their own. */
const NON_VISUAL_TAGS: ReadonlySet<string> = new Set([
  'SCRIPT',
  'STYLE',
  'LINK',
  'META',
  'TITLE',
  'TEMPLATE',
  'NOSCRIPT',
  'BR',
  'WBR',
  'HEAD',
]);

/** Deepest iframe nesting descended into (top document is depth 0). */
const MAX_FRAME_DEPTH = 3;

/** The document inside a frame element, or null when inaccessible. */
function frameContentDocument(frame: Element): Document | null {
  try {
    // Cross-origin frames report null here (never a throw in modern
    // browsers); the catch covers the rest.
    return (frame as HTMLIFrameElement).contentDocument;
  } catch {
    return null;
  }
}

interface FrameDocWatcher {
  observer: MutationObserver;
  view: Window;
  onScroll: () => void;
}

export class DomGeometryProvider implements GeometryProvider {
  private readonly host: Element | null;
  private onExternalChange: (() => void) | null = null;
  /** Watchers for accessible frame documents, keyed by document. */
  private readonly frameDocs = new Map<Document, FrameDocWatcher>();
  /** `load` listeners on frame elements, keyed by element. */
  private readonly frameLoads = new Map<Element, () => void>();

  /** @param host The pet's `<web-pet>` element, excluded from sensing. */
  constructor(host: Element | null) {
    this.host = host;
  }

  candidates(): Iterable<Element> {
    if (typeof document === 'undefined' || !document.body) return [];
    const out: Element[] = [];
    const frames: Element[] = [];
    const docs: Document[] = [];
    const walk = (doc: Document, depth: number): void => {
      if (!doc.body) return;
      docs.push(doc);
      const localFrames: Element[] = [];
      for (const el of doc.body.querySelectorAll('*')) {
        out.push(el);
        if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') localFrames.push(el);
      }
      frames.push(...localFrames);
      if (depth >= MAX_FRAME_DEPTH) return;
      for (const frame of localFrames) {
        const inner = frameContentDocument(frame);
        if (inner) walk(inner, depth + 1);
      }
    };
    walk(document, 0);
    this.syncFrameWatchers(frames, docs);
    return out;
  }

  facts(el: Element): ElementFacts | null {
    const tag = el.tagName.toUpperCase();
    if (NON_VISUAL_TAGS.has(tag)) return null;
    // Only the root <svg> counts as media; its inner shapes do not.
    if (el.namespaceURI?.endsWith('/svg') && tag !== 'SVG') return null;

    // Computed style must come from the element's own window: a
    // foreign window's getComputedStyle resolves against the wrong
    // document for elements living inside an iframe.
    const view = el.ownerDocument?.defaultView ?? window;
    const style = view.getComputedStyle(el);
    const rect = el.getBoundingClientRect();

    // Resolve the rect into the TOP document's space: start from the
    // element's own viewport rect and accumulate each enclosing
    // frame's content-box origin (frame rect + border) up the chain.
    let x = rect.x;
    let y = rect.y;
    let fixed = style.position === 'fixed' || style.position === 'sticky';
    let inFrame = false;
    let anyFrameFixed = false;
    let chainView: Window | null = view;
    while (chainView && chainView.frameElement) {
      const frameEl = chainView.frameElement as HTMLIFrameElement;
      const frameRect = frameEl.getBoundingClientRect();
      x += frameRect.x + frameEl.clientLeft;
      y += frameRect.y + frameEl.clientTop;
      const frameView = frameEl.ownerDocument?.defaultView ?? null;
      if (frameView) {
        const frameStyle = frameView.getComputedStyle(frameEl);
        if (frameStyle.position === 'fixed' || frameStyle.position === 'sticky') {
          anyFrameFixed = true;
        }
      }
      inFrame = true;
      chainView = frameView;
    }
    // Inside a frame, the element's own fixed/sticky is relative to
    // the frame's viewport only; in top space the chain is
    // viewport-locked exactly when one of its frames is.
    if (inFrame) fixed = anyFrameFixed;

    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    const borderWidth = (value: string): number => {
      const n = Number.parseFloat(value);
      return Number.isFinite(n) ? n : 0;
    };
    const hasBorder =
      (borderWidth(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' && style.borderTopStyle !== 'hidden') ||
      (borderWidth(style.borderBottomWidth) > 0 &&
        style.borderBottomStyle !== 'none' &&
        style.borderBottomStyle !== 'hidden') ||
      (borderWidth(style.borderLeftWidth) > 0 &&
        style.borderLeftStyle !== 'none' &&
        style.borderLeftStyle !== 'hidden') ||
      (borderWidth(style.borderRightWidth) > 0 &&
        style.borderRightStyle !== 'none' &&
        style.borderRightStyle !== 'hidden');

    // Semantic facts: the element's own direct text (text-node
    // children only — a price tag's own label, not its subtree's),
    // whitespace-collapsed and capped; plus the full text length.
    let directText = '';
    for (const node of el.childNodes) {
      if (node.nodeType === 3) directText += node.textContent ?? '';
    }
    directText = directText.replace(/\s+/g, ' ').trim().slice(0, 200);
    // Buttons and inputs report their *effective* type via the IDL
    // attribute (a <button> without a type is a submit button). Read
    // it as a plain property — `instanceof` against this window's
    // classes would fail for elements from an iframe's realm.
    let typeAttr: string | null;
    if (tag === 'BUTTON' || tag === 'INPUT') {
      const idlType: unknown = (el as HTMLButtonElement).type;
      typeAttr =
        typeof idlType === 'string' && idlType !== '' ? idlType : el.getAttribute('type');
    } else {
      typeAttr = el.getAttribute('type');
    }

    return {
      tagName: tag,
      role: el.getAttribute('role'),
      rect: fixed
        ? { x, y, width: rect.width, height: rect.height }
        : { x: x + scrollX, y: y + scrollY, width: rect.width, height: rect.height },
      fixed,
      display: style.display,
      visibility: style.visibility,
      cursor: style.cursor,
      hasBorder,
      hasBackground: style.backgroundColor !== 'transparent' && style.backgroundColor !== 'rgba(0, 0, 0, 0)',
      hasShadow: style.boxShadow !== 'none' && style.boxShadow !== '',
      hasOnclick: el.hasAttribute('onclick'),
      dataPet: el.getAttribute('data-pet'),
      text: directText,
      textLength: el.textContent?.length ?? 0,
      typeAttr,
    };
  }

  viewport(): ViewportInfo {
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    };
  }

  isPetOwned(el: Element): boolean {
    if (this.host && (el === this.host || this.host.contains(el))) return true;
    return el.closest('web-pet') !== null;
  }

  setOnExternalChange(callback: (() => void) | null): void {
    this.onExternalChange = callback;
    if (callback) return;
    for (const [frame, onLoad] of this.frameLoads) {
      frame.removeEventListener('load', onLoad);
    }
    this.frameLoads.clear();
    for (const watcher of this.frameDocs.values()) {
      watcher.observer.disconnect();
      watcher.view.removeEventListener('scroll', watcher.onScroll);
    }
    this.frameDocs.clear();
  }

  /**
   * Keep frame watchers in step with the frames the latest scan
   * actually reached: a `load` listener per frame element (navigation
   * replaces the inner document) plus mutation/scroll watchers per
   * frame document. Watchers for vanished frames are torn down. Only
   * active while the engine is running (a change callback is set).
   */
  private syncFrameWatchers(frames: Element[], docs: Document[]): void {
    if (!this.onExternalChange || typeof MutationObserver === 'undefined') return;
    const notify = (): void => this.onExternalChange?.();

    const liveFrames = new Set(frames);
    for (const frame of frames) {
      if (this.frameLoads.has(frame)) continue;
      const onLoad = (): void => notify();
      frame.addEventListener('load', onLoad);
      this.frameLoads.set(frame, onLoad);
    }
    for (const [frame, onLoad] of this.frameLoads) {
      if (!liveFrames.has(frame)) {
        frame.removeEventListener('load', onLoad);
        this.frameLoads.delete(frame);
      }
    }

    const liveDocs = new Set(docs.filter((doc) => doc !== document));
    for (const doc of liveDocs) {
      if (this.frameDocs.has(doc)) continue;
      const view = doc.defaultView;
      if (!view || !doc.body) continue;
      const observer = new MutationObserver(() => notify());
      observer.observe(doc.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      });
      const onScroll = (): void => notify();
      view.addEventListener('scroll', onScroll, { passive: true });
      this.frameDocs.set(doc, { observer, view, onScroll });
    }
    for (const [doc, watcher] of this.frameDocs) {
      if (!liveDocs.has(doc)) {
        watcher.observer.disconnect();
        watcher.view.removeEventListener('scroll', watcher.onScroll);
        this.frameDocs.delete(doc);
      }
    }
  }
}
