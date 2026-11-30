/**
 * Heuristic element classification (docs/DESIGN.md §7.2). Pure function
 * over {@link ElementFacts} — first matching rule wins:
 *
 * 1. `nav`         — <nav>, <header>, [role=navigation]
 * 2. `media`       — <img>, <video>, <canvas>, <svg>, <picture>
 * 3. `heading`     — <h1>–<h6>
 * 4. `interactive` — button/link/form controls, [role=button], inline
 *                    onclick, or `cursor: pointer`
 * 5. `card`        — block-ish container with a border, a non-transparent
 *                    background, or a shadow
 * 6. `text`        — paragraphs, list items, block-level spans and other
 *                    prose tags
 * 7. `generic`     — any other visible element
 */

import type { ElementFacts, ElementKind } from './types';

const MEDIA_TAGS: ReadonlySet<string> = new Set(['IMG', 'VIDEO', 'CANVAS', 'SVG', 'PICTURE']);
const HEADING_TAGS: ReadonlySet<string> = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const INTERACTIVE_TAGS: ReadonlySet<string> = new Set([
  'BUTTON',
  'A',
  'INPUT',
  'SELECT',
  'TEXTAREA',
]);
const TEXT_TAGS: ReadonlySet<string> = new Set([
  'P',
  'LI',
  'BLOCKQUOTE',
  'FIGCAPTION',
  'TD',
  'TH',
  'DD',
  'DT',
  'PRE',
]);
/** Displays that lay out as a block-level box (card candidates). */
const BLOCK_DISPLAYS: ReadonlySet<string> = new Set([
  'block',
  'flex',
  'grid',
  'inline-block',
  'inline-flex',
  'inline-grid',
  'list-item',
  'table',
  'flow-root',
]);

export function classifyElement(facts: ElementFacts): ElementKind {
  const tag = facts.tagName.toUpperCase();

  if (tag === 'NAV' || tag === 'HEADER' || facts.role === 'navigation') return 'nav';
  if (MEDIA_TAGS.has(tag)) return 'media';
  if (HEADING_TAGS.has(tag)) return 'heading';
  if (
    INTERACTIVE_TAGS.has(tag) ||
    facts.role === 'button' ||
    facts.hasOnclick ||
    facts.cursor === 'pointer'
  ) {
    return 'interactive';
  }
  if (
    BLOCK_DISPLAYS.has(facts.display) &&
    (facts.hasBorder || facts.hasBackground || facts.hasShadow)
  ) {
    return 'card';
  }
  if (TEXT_TAGS.has(tag)) return 'text';
  if (tag === 'SPAN' && BLOCK_DISPLAYS.has(facts.display)) return 'text';
  return 'generic';
}
