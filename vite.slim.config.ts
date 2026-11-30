import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

/**
 * Slim IIFE build: `page-pet.slim.min.js`, the documented default for
 * the one-line <script> embed.
 *
 * An IIFE bundle cannot code-split, so the main build inlines the
 * config panel and lands over the < 30 KB (gzip) core budget. The
 * slim build swaps two modules for stubs: the lazily imported panel
 * module (the pet runtime is identical, `openConfigPanel()` simply
 * reports that the panel is not part of this build) and the Live2D
 * adapter (a live2d pack fails preparation with the same warning +
 * per-pet skip as a missing Cubism runtime in the full build).
 * Hosts that want the panel or Live2D use the full build
 * (`page-pet.min.js`) or the ES/CJS packages, where the panel stays
 * a separate lazy chunk.
 */
function slimPanelStub(): Plugin {
  const STUB_ID = '\0page-pet-panel-stub';
  return {
    name: 'page-pet-slim-panel-stub',
    // Must run before Vite's own resolver, which would otherwise
    // resolve the panel module first (first non-null resolveId wins).
    enforce: 'pre',
    resolveId(id) {
      // Matches the raw specifier ('./panel/index') and the resolved
      // absolute path ('.../src/panel/index.ts') alike.
      if (/(?:^|\/)panel\/index(?:\.[a-z]+)?$/.test(id)) return STUB_ID;
      return null;
    },
    load(id) {
      if (id !== STUB_ID) return null;
      return `
        export function createConfigPanel() {
          console.warn(
            '[page-pet] the config panel is not included in the slim build ' +
              '(page-pet.slim.min.js); use the full build (page-pet.min.js) ' +
              'or the ES/CJS package if you need it.',
          );
          return { close() {} };
        }
      `;
    },
  };
}

/**
 * Slim-build stub for the Live2D adapter (src/render/live2d.ts).
 * Live2D needs a host-registered Cubism runtime even in the full
 * build; in the slim build the adapter itself is swapped out, and
 * `prepareLive2dPet` rejects with the same "runtime unavailable"
 * error shape, so the caller logs its usual
 * `[page-pet] live2d pet "<id>" not started:` warning and skips just
 * that pet — the exact fallback a missing runtime produces today.
 */
function slimLive2dStub(): Plugin {
  const STUB_ID = '\0page-pet-live2d-stub';
  return {
    name: 'page-pet-slim-live2d-stub',
    // Must run before Vite's own resolver, like the panel stub.
    enforce: 'pre',
    resolveId(id) {
      // Matches the raw specifier ('./live2d') and the resolved
      // absolute path ('.../src/render/live2d.ts') alike.
      if (/(?:^|\/)live2d(?:\.[a-z]+)?$/.test(id)) return STUB_ID;
      return null;
    },
    load(id) {
      if (id !== STUB_ID) return null;
      return `
        export const DEFAULT_LIVE2D_CORE_URL =
          'https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js';

        const SLIM_NOTE =
          'live2d support is not included in the slim build ' +
          '(page-pet.slim.min.js); use the full build (page-pet.min.js) ' +
          'or the ES/CJS package if you need it.';

        export async function loadLive2dCore() {
          throw new Error('[page-pet] live2d runtime unavailable: ' + SLIM_NOTE);
        }

        export async function prepareLive2dPet() {
          throw new Error('[page-pet] live2d runtime unavailable: ' + SLIM_NOTE);
        }

        const MOTION_GROUPS = {
          idle: 'Idle',
          sleep: 'Idle',
          walk: 'Walk',
          run: 'Walk',
          climb: 'Walk',
          fall: 'Fall',
          react: 'Tap',
          dragged: 'Tap',
          skill: 'Tap',
        };

        export function live2dMotionGroup(action) {
          if (action.startsWith('skill')) return MOTION_GROUPS.skill;
          return MOTION_GROUPS[action] ?? 'Idle';
        }

        export class Live2dPetRenderer {
          constructor(pack) {
            console.warn(
              '[page-pet] live2d pack "' +
                pack.manifest.id +
                '" cannot be drawn: ' +
                SLIM_NOTE,
            );
          }
          resolveAction(action) {
            return live2dMotionGroup(action);
          }
          draw() {}
          dispose() {}
        }
      `;
    },
  };
}

export default defineConfig({
  plugins: [slimPanelStub(), slimLive2dStub()],
  build: {
    // Runs after the main build; never wipe its artifacts.
    emptyOutDir: false,
    lib: {
      entry: 'src/index.ts',
      name: 'PagePet',
      formats: ['iife'],
      fileName: () => 'page-pet.slim.min.js',
    },
    sourcemap: true,
  },
});
