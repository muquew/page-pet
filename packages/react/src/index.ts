import {
  closeConfigPanel,
  destroy,
  do as doAction,
  getState,
  getStats,
  init,
  openConfigPanel,
  say,
} from 'page-pet';
import type {
  PagePetConfig,
  PagePetMultiState,
  PagePetMultiStats,
  PagePetPetState,
  PagePetPetStats,
  PagePetState,
  PagePetStats,
  PetTarget,
} from 'page-pet';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export type { PagePetConfig, PetTarget } from 'page-pet';

/** Imperative API exposed through the component's ref. */
export interface PagePetHandle {
  /** Ask a pet to perform an action, e.g. `do('sleep')` or `do('skill:sparkle')`. */
  do: (action: string, target?: PetTarget) => void;
  /** Show a speech bubble over a pet. */
  say: (text: string, durationMs?: number, target?: PetTarget) => void;
  /** Read live pet state (null before the pet has started). */
  getState: (
    target?: PetTarget,
  ) => PagePetState | PagePetMultiState | PagePetPetState | null;
  /** Read the pets' local interaction statistics. */
  getStats: (
    target?: PetTarget,
  ) => PagePetStats | PagePetMultiStats | PagePetPetStats | null;
  /** Open the visual config panel (full/ES builds). */
  openConfigPanel: () => Promise<void>;
  /** Close the visual config panel. */
  closeConfigPanel: () => void;
  /** Remove the pet entirely (the component also does this on unmount). */
  destroy: () => void;
}

/**
 * Mount the page-pet engine for the lifetime of this component.
 *
 * Props are exactly the engine's init config (`PagePetConfig` from
 * `page-pet`): `<PagePet pet="default-cat" personality="lively" />`.
 * The config is read once at mount; changing props afterwards does
 * not restart the pet (unmount and remount to apply a new config).
 *
 * The engine is a page-wide singleton, so mount at most one
 * `<PagePet>` at a time. StrictMode-safe: the effect's cleanup fully
 * destroys the pet, so React's double-effect invocation mounts it
 * cleanly twice and leaves exactly one pet.
 */
export const PagePet = forwardRef<PagePetHandle, PagePetConfig>(function PagePet(props, ref) {
  const configRef = useRef(props);
  configRef.current = props;

  useEffect(() => {
    init(configRef.current);
    return () => {
      destroy();
    };
  }, []);

  useImperativeHandle(ref, () => ({
    do: (action, target) => doAction(action, target),
    say: (text, durationMs, target) => say(text, durationMs, target),
    getState: (target) => getState(target),
    getStats: (target) => getStats(target),
    openConfigPanel: () => openConfigPanel(),
    closeConfigPanel: () => closeConfigPanel(),
    destroy: () => destroy(),
  }));

  return null;
});
