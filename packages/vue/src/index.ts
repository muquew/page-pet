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
import { defineComponent, onMounted, onUnmounted } from 'vue';
import type { PropType } from 'vue';

export type { PagePetConfig, PetTarget } from 'page-pet';

/** Imperative API the component exposes to template refs. */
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

function createHandle(): PagePetHandle {
  return {
    do: (action, target) => doAction(action, target),
    say: (text, durationMs, target) => say(text, durationMs, target),
    getState: (target) => getState(target),
    getStats: (target) => getStats(target),
    openConfigPanel: () => openConfigPanel(),
    closeConfigPanel: () => closeConfigPanel(),
    destroy: () => destroy(),
  };
}

/**
 * Composable form: mounts the pet when the calling component mounts
 * and destroys it on unmount. Returns the imperative handle.
 *
 * The engine is a page-wide singleton — use it in one place per page.
 */
export function usePagePet(config: PagePetConfig): PagePetHandle {
  onMounted(() => init(config));
  onUnmounted(() => destroy());
  return createHandle();
}

/**
 * Component form: `<PagePet :config="{ pet: 'default-cat' }" />`.
 * The config is read once at mount; changing it afterwards does not
 * restart the pet (unmount and remount to apply a new config).
 * Template refs on the component receive the {@link PagePetHandle}.
 */
export const PagePet = defineComponent({
  name: 'PagePet',
  props: {
    config: {
      type: Object as PropType<PagePetConfig>,
      default: () => ({}),
    },
  },
  setup(props, { expose }) {
    onMounted(() => init(props.config));
    onUnmounted(() => destroy());
    expose(createHandle());
    return () => null;
  },
});
