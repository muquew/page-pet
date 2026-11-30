/**
 * DOM geometry provider: reads real layout from the host document.
 * Rects come from `getBoundingClientRect()` (viewport space); normal
 * elements are shifted into document space with the scroll offsets,
 * fixed/sticky elements keep viewport space and are flagged `fixed`.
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

export class DomGeometryProvider implements GeometryProvider {
  private readonly host: Element | null;

  /** @param host The pet's `<web-pet>` element, excluded from sensing. */
  constructor(host: Element | null) {
    this.host = host;
  }

  candidates(): Iterable<Element> {
    if (typeof document === 'undefined' || !document.body) return [];
    return document.body.querySelectorAll('*');
  }

  facts(el: Element): ElementFacts | null {
    const tag = el.tagName.toUpperCase();
    if (NON_VISUAL_TAGS.has(tag)) return null;
    // Only the root <svg> counts as media; its inner shapes do not.
    if (el.namespaceURI?.endsWith('/svg') && tag !== 'SVG') return null;

    const style = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const fixed = style.position === 'fixed' || style.position === 'sticky';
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
    // attribute (a <button> without a type is a submit button).
    const typeAttr =
      el instanceof HTMLButtonElement || el instanceof HTMLInputElement
        ? el.type
        : el.getAttribute('type');

    return {
      tagName: tag,
      role: el.getAttribute('role'),
      rect: fixed
        ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        : { x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height },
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
}
