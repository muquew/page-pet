/**
 * Automatic page sensing (docs/DESIGN.md §7): element scanning,
 * heuristic classification, the geometry table and its freshness.
 */

export { classifyElement, classifySemantics } from './classifier';
export {
  CLIMBABLE_KINDS,
  GeometryTable,
  MIN_PLATFORM_HEIGHT_PX,
  MIN_PLATFORM_WIDTH_PX,
  STANDABLE_KINDS,
  floorSurface,
} from './geometry';
export type { GeometryTableOptions } from './geometry';
export { DomGeometryProvider } from './provider';
export { SensingEngine } from './engine';
export type { SensingEngineOptions } from './engine';
export type {
  ClassifiedEntry,
  ElementFacts,
  ElementKind,
  GeometryProvider,
  Rect,
  ResolvedSurface,
  SemanticKind,
  Surface,
  SurfaceKind,
  SurfaceWorld,
  ViewportInfo,
} from './types';
