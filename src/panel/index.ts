/**
 * Visual config panel (docs/ROADMAP.md block 6, docs/SPEC.md §4.5).
 *
 * A dev-mode overlay for the site owner: draw forbidden zones right
 * on the page, drag sliders to retune each pet's personality and
 * scale, toggle autonomous skills and their frequency, inspect the
 * local interaction stats, and copy a ready-to-paste init config
 * that reproduces the panel state. Every change hot-applies to the
 * running session — zones are consulted live by sensing, personality
 * and scale are swapped in place, the skill switch/frequency are
 * plain fields on the shared config object.
 *
 * The panel is a separate module loaded lazily by
 * `PagePet.openConfigPanel()` (dynamic import in src/index.ts), so
 * pages that never open it never execute it. It is OFF by default:
 * until opened there is no panel DOM at all. Everything it injects
 * (root, zone layer, one style element) is namespaced
 * `page-pet-panel` and removed again by close. All panel elements
 * carry `data-pet="ignore"` so the sensing engine never treats the
 * panel itself as a platform.
 */

import type { PetSession } from '../session';
import type { Rect } from '../sensing/index';

const ROOT_CLASS = 'page-pet-panel';
const STYLE_ID = 'page-pet-panel-style';
const ZONES_LAYER_CLASS = 'page-pet-panel-zones';
const DRAW_LAYER_CLASS = 'page-pet-panel-draw-layer';

const PERSONALITY_KEYS = [
  ['activity', '活泼度'],
  ['curiosity', '好奇心'],
  ['sleepiness', '慵懒度'],
  ['bravery', '胆量'],
] as const;

const FREQUENCIES = ['low', 'normal', 'high'] as const;
const FREQUENCY_LABELS = { low: '低', normal: '正常', high: '高' } as const;

const CSS = `
.${ROOT_CLASS} {
  position: fixed; top: 12px; right: 12px; width: 324px; max-height: calc(100vh - 24px);
  overflow-y: auto; z-index: 2147483000; background: #ffffff; color: #1f2430;
  border: 1px solid #d4d7de; border-radius: 10px; box-shadow: 0 12px 40px rgba(15, 18, 30, 0.28);
  font: 13px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.${ROOT_CLASS} * { box-sizing: border-box; }
.${ROOT_CLASS} .pp-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 12px; border-bottom: 1px solid #e6e8ee; font-weight: 700; font-size: 14px;
}
.${ROOT_CLASS} .pp-close {
  border: 1px solid #d4d7de; background: #f6f7f9; border-radius: 6px; cursor: pointer;
  width: 26px; height: 26px; line-height: 1; font-size: 14px; color: #1f2430;
}
.${ROOT_CLASS} .pp-tabs { display: flex; gap: 4px; padding: 8px 12px 0; flex-wrap: wrap; }
.${ROOT_CLASS} .pp-tab {
  border: 1px solid #d4d7de; background: #f6f7f9; color: #1f2430; border-radius: 6px 6px 0 0;
  padding: 4px 10px; cursor: pointer; font: inherit;
}
.${ROOT_CLASS} .pp-tab[aria-selected="true"] { background: #ffffff; border-bottom-color: #ffffff; font-weight: 700; }
.${ROOT_CLASS} .pp-body { padding: 12px; border-top: 1px solid #e6e8ee; margin-top: -1px; }
.${ROOT_CLASS} .pp-row { display: flex; align-items: center; gap: 8px; margin: 8px 0; }
.${ROOT_CLASS} .pp-row label { flex: 0 0 64px; }
.${ROOT_CLASS} .pp-row output { flex: 0 0 36px; text-align: right; font-variant-numeric: tabular-nums; }
.${ROOT_CLASS} input[type="range"] { flex: 1; min-width: 0; }
.${ROOT_CLASS} button.pp-btn {
  border: 1px solid #d4d7de; background: #f6f7f9; color: #1f2430; border-radius: 6px;
  padding: 4px 10px; cursor: pointer; font: inherit;
}
.${ROOT_CLASS} button.pp-btn[aria-pressed="true"] { background: #ffe1e1; border-color: #d33; font-weight: 700; }
.${ROOT_CLASS} .pp-pet { border: 1px solid #e6e8ee; border-radius: 8px; padding: 8px 10px; margin: 0 0 10px; }
.${ROOT_CLASS} .pp-pet h4 { margin: 0 0 4px; font-size: 13px; }
.${ROOT_CLASS} .pp-zone-item, .${ROOT_CLASS} .pp-skill-item {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 3px 0; font-variant-numeric: tabular-nums;
}
.${ROOT_CLASS} .pp-note { color: #5b6270; font-size: 12px; margin: 6px 0; }
.${ROOT_CLASS} .pp-stats { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.${ROOT_CLASS} .pp-stats td, .${ROOT_CLASS} .pp-stats th { padding: 2px 4px; text-align: left; }
.${ROOT_CLASS} .pp-stats td:last-child { text-align: right; }
.${ROOT_CLASS} textarea.pp-json {
  width: 100%; min-height: 150px; font: 11px/1.45 ui-monospace, Menlo, Consolas, monospace;
  border: 1px solid #d4d7de; border-radius: 6px; padding: 6px; color: #1f2430; background: #fbfbfc;
}
.${ZONES_LAYER_CLASS} { position: fixed; inset: 0; z-index: 2147481000; pointer-events: none; }
.${ZONES_LAYER_CLASS} .pp-zone {
  position: fixed; border: 2px solid rgba(213, 43, 43, 0.85); background: rgba(213, 43, 43, 0.13);
  border-radius: 2px;
}
.${ZONES_LAYER_CLASS} .pp-zone span {
  position: absolute; top: -1px; left: -1px; background: rgba(213, 43, 43, 0.9); color: #fff;
  font: 11px/1 system-ui, sans-serif; padding: 2px 5px; border-radius: 0 0 4px 0;
}
.${DRAW_LAYER_CLASS} {
  position: fixed; inset: 0; z-index: 2147482000; cursor: crosshair;
  background: rgba(31, 36, 48, 0.05); touch-action: none;
}
.${DRAW_LAYER_CLASS} .pp-zone {
  position: fixed; border: 2px dashed rgba(213, 43, 43, 0.9); background: rgba(213, 43, 43, 0.13);
}
`;

type El<K extends keyof HTMLElementTagNameMap> = HTMLElementTagNameMap[K];

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): El<K> {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  node.setAttribute('data-pet', 'ignore');
  return node;
}

/** Stamp `data-pet="ignore"` over a subtree (sensing exclusion). */
function ignoreTree(root: HTMLElement): void {
  root.setAttribute('data-pet', 'ignore');
  root.querySelectorAll('*').forEach((node) => node.setAttribute('data-pet', 'ignore'));
}

async function copyText(text: string, button: HTMLButtonElement): Promise<void> {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = false;
  }
  if (!ok) {
    const area = h('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0;';
    document.body.appendChild(area);
    area.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
  }
  const original = button.textContent;
  button.textContent = ok ? '已复制 ✓' : '复制失败，请手动选择文本';
  window.setTimeout(() => {
    button.textContent = original;
  }, 1400);
}

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min} 分 ${sec} 秒` : `${sec} 秒`;
}

function isRectLike(value: unknown): value is Rect {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return ['x', 'y', 'width', 'height'].every(
    (k) => typeof r[k] === 'number' && Number.isFinite(r[k]),
  );
}

/** What {@link createConfigPanel} returns: the panel's close handle. */
export interface ConfigPanelHandle {
  close: () => void;
}

/**
 * Build the panel over the current page for a running session and
 * return its close handle. If a panel is already in the document it
 * is removed first, so there is never more than one.
 */
export function createConfigPanel(session: PetSession): ConfigPanelHandle {
  document.querySelector(`.${ROOT_CLASS}`)?.remove();
  document.querySelector(`.${ZONES_LAYER_CLASS}`)?.remove();
  document.getElementById(STYLE_ID)?.remove();

  const style = h('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);

  const zonesLayer = h('div', ZONES_LAYER_CLASS);
  document.body.appendChild(zonesLayer);

  const root = h('div', ROOT_CLASS);
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'page-pet 配置面板');
  document.body.appendChild(root);

  const pets = session.panelPets();
  let rectZones: Rect[] = session.forbiddenRectZones().map((z) => ({ ...z }));
  let drawLayer: HTMLDivElement | null = null;
  let statsTimer: number | null = null;
  let closed = false;

  // -- Zone persistence (panel-local opt-in) -------------------------
  const zonesStorageKey = `page-pet:panel-zones:${window.location.origin}`;
  let persistZones = false;
  try {
    const raw = window.localStorage.getItem(zonesStorageKey);
    if (raw) {
      const saved = JSON.parse(raw) as { enabled?: unknown; zones?: unknown };
      if (saved.enabled === true && Array.isArray(saved.zones)) {
        const restored = saved.zones.filter(isRectLike);
        if (restored.length > 0) {
          rectZones = restored;
          persistZones = true;
          session.setForbiddenRectZones(rectZones);
        }
      }
    }
  } catch {
    // Storage unavailable: zones stay session-only.
  }
  const saveZones = (): void => {
    try {
      if (persistZones) {
        window.localStorage.setItem(
          zonesStorageKey,
          JSON.stringify({ enabled: true, zones: rectZones }),
        );
      } else {
        window.localStorage.removeItem(zonesStorageKey);
      }
    } catch {
      // Storage blocked: nothing to persist, panel keeps working.
    }
  };

  // -- Zone overlays + list -------------------------------------------
  const zoneList = h('div');
  const renderZones = (): void => {
    zonesLayer.replaceChildren();
    rectZones.forEach((zone, i) => {
      const box = h('div', 'pp-zone');
      box.style.left = `${zone.x}px`;
      box.style.top = `${zone.y}px`;
      box.style.width = `${zone.width}px`;
      box.style.height = `${zone.height}px`;
      box.appendChild(h('span', undefined, `禁区 ${i + 1}`));
      zonesLayer.appendChild(box);
    });
    zoneList.replaceChildren();
    if (rectZones.length === 0) {
      zoneList.appendChild(h('p', 'pp-note', '还没有圈选禁区。'));
    }
    rectZones.forEach((zone, i) => {
      const item = h('div', 'pp-zone-item');
      item.appendChild(
        h(
          'span',
          undefined,
          `#${i + 1} · ${Math.round(zone.x)}, ${Math.round(zone.y)} · ${Math.round(zone.width)}×${Math.round(zone.height)}`,
        ),
      );
      const del = h('button', 'pp-btn', '删除');
      del.type = 'button';
      del.addEventListener('click', () => {
        rectZones.splice(i, 1);
        applyZones();
      });
      item.appendChild(del);
      zoneList.appendChild(item);
    });
    ignoreTree(zonesLayer);
    ignoreTree(zoneList);
  };
  const applyZones = (): void => {
    session.setForbiddenRectZones(rectZones);
    renderZones();
    saveZones();
  };

  // -- Draw mode --------------------------------------------------------
  let drawToggle: HTMLButtonElement | null = null;
  const exitDrawMode = (): void => {
    drawLayer?.remove();
    drawLayer = null;
    drawToggle?.setAttribute('aria-pressed', 'false');
  };
  const enterDrawMode = (): void => {
    if (drawLayer) return;
    drawToggle?.setAttribute('aria-pressed', 'true');
    const layer = h('div', DRAW_LAYER_CLASS);
    drawLayer = layer;
    let start: { x: number; y: number } | null = null;
    let preview: HTMLDivElement | null = null;
    layer.addEventListener('pointerdown', (event) => {
      start = { x: event.clientX, y: event.clientY };
      preview = h('div', 'pp-zone');
      layer.appendChild(preview);
    });
    layer.addEventListener('pointermove', (event) => {
      if (!start || !preview) return;
      const rect = dragRect(start, { x: event.clientX, y: event.clientY });
      preview.style.left = `${rect.x}px`;
      preview.style.top = `${rect.y}px`;
      preview.style.width = `${rect.width}px`;
      preview.style.height = `${rect.height}px`;
    });
    layer.addEventListener('pointerup', (event) => {
      if (!start) return;
      const rect = dragRect(start, { x: event.clientX, y: event.clientY });
      start = null;
      preview?.remove();
      preview = null;
      if (rect.width >= 8 && rect.height >= 8) {
        rectZones.push(rect);
        applyZones();
      }
    });
    document.body.appendChild(layer);
  };
  const dragRect = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  });

  // -- Sections ---------------------------------------------------------
  const sections = new Map<string, HTMLDivElement>();
  const tabButtons = new Map<string, HTMLButtonElement>();
  /** Set by the export tab: regenerate its JSON from live state. */
  let refreshExport: (() => void) | null = null;
  const showTab = (name: string): void => {
    sections.forEach((section, key) => {
      section.style.display = key === name ? '' : 'none';
    });
    tabButtons.forEach((button, key) => {
      button.setAttribute('aria-selected', key === name ? 'true' : 'false');
    });
    // The exported config must reflect the panel state at view time,
    // not at panel-build time.
    if (name === 'export') refreshExport?.();
  };

  const buildZonesTab = (): HTMLDivElement => {
    const section = h('div');
    drawToggle = h('button', 'pp-btn', '圈选禁区（拖动）');
    drawToggle.type = 'button';
    drawToggle.setAttribute('aria-pressed', 'false');
    drawToggle.addEventListener('click', () => {
      if (drawLayer) exitDrawMode();
      else enterDrawMode();
    });
    const persistRow = h('div', 'pp-row');
    const persistBox = h('input');
    persistBox.type = 'checkbox';
    persistBox.id = 'page-pet-panel-persist-zones';
    persistBox.checked = persistZones;
    persistBox.addEventListener('change', () => {
      persistZones = persistBox.checked;
      saveZones();
    });
    const persistLabel = h('label', undefined, '记住禁区');
    persistLabel.htmlFor = persistBox.id;
    persistRow.append(persistBox, persistLabel);
    section.append(
      drawToggle,
      h(
        'p',
        'pp-note',
        '开启圈选后，在页面上拖出一个矩形即可新增禁区，立即生效：宠物不会站上禁区内的元素。矩形是视窗坐标，页面滚动后不跟随内容；需要跟随内容时请在 init 配置里用选择器禁区。',
      ),
      zoneList,
      persistRow,
    );
    const selectors = session.forbiddenSelectorZones();
    if (selectors.length > 0) {
      section.appendChild(
        h('p', 'pp-note', `另有选择器禁区（来自 init 配置，面板不修改）：${selectors.join('、')}`),
      );
    }
    return section;
  };

  const buildPetsTab = (): HTMLDivElement => {
    const section = h('div');
    if (pets.length === 0) section.appendChild(h('p', 'pp-note', '没有正在运行的宠物。'));
    for (const pet of pets) {
      const block = h('div', 'pp-pet');
      block.appendChild(h('h4', undefined, `${pet.petId} · #${pet.index}`));
      const sliders = new Map<string, HTMLInputElement>();
      const pushPersonality = (): void => {
        pet.setPersonality({
          activity: Number(sliders.get('activity')?.value ?? 50) / 100,
          curiosity: Number(sliders.get('curiosity')?.value ?? 50) / 100,
          sleepiness: Number(sliders.get('sleepiness')?.value ?? 50) / 100,
          bravery: Number(sliders.get('bravery')?.value ?? 50) / 100,
        });
      };
      for (const [key, label] of PERSONALITY_KEYS) {
        const row = h('div', 'pp-row');
        const input = h('input');
        input.type = 'range';
        input.min = '0';
        input.max = '100';
        input.value = String(Math.round(pet.personality[key] * 100));
        input.setAttribute('aria-label', `${pet.petId} ${label}`);
        const output = h('output', undefined, input.value);
        input.addEventListener('input', () => {
          output.textContent = input.value;
          pushPersonality();
        });
        sliders.set(key, input);
        row.append(h('label', undefined, label), input, output);
        block.appendChild(row);
      }
      const scaleRow = h('div', 'pp-row');
      const scaleInput = h('input');
      scaleInput.type = 'range';
      scaleInput.min = '30';
      scaleInput.max = '300';
      scaleInput.value = String(Math.round(pet.scale * 100));
      scaleInput.setAttribute('aria-label', `${pet.petId} 缩放`);
      const scaleOutput = h('output', undefined, `${scaleInput.value}%`);
      scaleInput.addEventListener('input', () => {
        scaleOutput.textContent = `${scaleInput.value}%`;
        pet.setScale(Number(scaleInput.value) / 100);
      });
      scaleRow.append(h('label', undefined, '缩放'), scaleInput, scaleOutput);
      block.appendChild(scaleRow);
      section.appendChild(block);
    }
    section.appendChild(h('p', 'pp-note', '滑杆修改即时生效，不需要重启宠物。'));
    return section;
  };

  const buildSkillsTab = (): HTMLDivElement => {
    const section = h('div');
    const enabledRow = h('div', 'pp-row');
    const enabledBox = h('input');
    enabledBox.type = 'checkbox';
    enabledBox.id = 'page-pet-panel-enabled-skills';
    enabledBox.checked = session.config.enabledSkills !== false;
    enabledBox.addEventListener('change', () => {
      session.config.enabledSkills = enabledBox.checked;
    });
    const enabledLabel = h('label', undefined, '主动技能');
    enabledLabel.htmlFor = enabledBox.id;
    enabledRow.append(enabledBox, enabledLabel);
    section.appendChild(enabledRow);

    const freqRow = h('div', 'pp-row');
    const freqInput = h('input');
    freqInput.type = 'range';
    freqInput.min = '0';
    freqInput.max = '2';
    freqInput.step = '1';
    const currentFreq = session.config.skillFrequency ?? 'normal';
    freqInput.value = String(Math.max(0, FREQUENCIES.indexOf(currentFreq)));
    freqInput.setAttribute('aria-label', '技能频率');
    const freqOutput = h('output', undefined, FREQUENCY_LABELS[currentFreq]);
    freqInput.addEventListener('input', () => {
      const freq = FREQUENCIES[Number(freqInput.value)] ?? 'normal';
      freqOutput.textContent = FREQUENCY_LABELS[freq];
      session.config.skillFrequency = freq;
    });
    freqRow.append(h('label', undefined, '技能频率'), freqInput, freqOutput);
    section.appendChild(freqRow);

    for (const pet of pets) {
      const block = h('div', 'pp-pet');
      block.appendChild(h('h4', undefined, `${pet.petId} · #${pet.index} 可自主释放`));
      for (const skillId of pet.skillIds()) {
        const item = h('div', 'pp-skill-item');
        const box = h('input');
        box.type = 'checkbox';
        box.checked = pet.autoSkillEnabled(skillId);
        box.setAttribute('aria-label', `${pet.petId} 自主释放 ${skillId}`);
        box.addEventListener('change', () => pet.setAutoSkillEnabled(skillId, box.checked));
        item.append(h('span', undefined, skillId), box);
        block.appendChild(item);
      }
      section.appendChild(block);
    }
    section.appendChild(
      h('p', 'pp-note', '逐个技能的开关只影响宠物自主释放；宿主通过 do(\'skill:…\') 的调用不受影响。'),
    );
    return section;
  };

  const statsContainer = h('div');
  const renderStats = (): void => {
    const stats = session.getStats();
    statsContainer.replaceChildren();
    if (!stats) {
      statsContainer.appendChild(h('p', 'pp-note', '宠物尚未启动。'));
      return;
    }
    const entries = 'pets' in stats ? stats.pets : [{ petId: pets[0]?.petId ?? '', index: 0, ...stats }];
    for (const entry of entries) {
      const block = h('div', 'pp-pet');
      block.appendChild(h('h4', undefined, `${entry.petId} · #${entry.index}`));
      const table = h('table', 'pp-stats');
      const rows: Array<[string, string]> = [
        ['点击宠物', String(entry.petClicks)],
        ['拖拽', String(entry.drags)],
        ['抛掷', String(entry.throws)],
        ['造访元素（去重）', String(entry.elementsVisited)],
        ['落在元素上', String(entry.platformLandings)],
        ['活跃时长', formatDuration(entry.sessionActiveMs)],
      ];
      const castEntries = Object.entries(entry.skillsCast);
      rows.push([
        '释放技能',
        castEntries.length > 0
          ? castEntries.map(([id, n]) => `${id} ×${n}`).join('、')
          : '—',
      ]);
      for (const [label, value] of rows) {
        const tr = h('tr');
        tr.append(h('td', undefined, label), h('td', undefined, value));
        table.appendChild(tr);
      }
      block.appendChild(table);
      statsContainer.appendChild(block);
    }
    if ('pets' in stats) {
      const total = h('p', 'pp-note');
      total.textContent =
        `合计：点击 ${stats.totals.petClicks} · 拖拽 ${stats.totals.drags} · ` +
        `抛掷 ${stats.totals.throws} · 落在元素上 ${stats.totals.platformLandings}`;
      statsContainer.appendChild(total);
    }
    ignoreTree(statsContainer);
  };
  const buildStatsTab = (): HTMLDivElement => {
    const section = h('div');
    section.appendChild(statsContainer);
    const row = h('div', 'pp-row');
    const refresh = h('button', 'pp-btn', '刷新');
    refresh.type = 'button';
    refresh.addEventListener('click', renderStats);
    const reset = h('button', 'pp-btn', '重置统计');
    reset.type = 'button';
    reset.addEventListener('click', () => {
      session.resetStats();
      renderStats();
    });
    const copy = h('button', 'pp-btn', '复制统计 JSON');
    copy.type = 'button';
    copy.addEventListener('click', () => {
      void copyText(JSON.stringify(session.getStats(), null, 2), copy);
    });
    row.append(refresh, reset, copy);
    section.append(
      row,
      h(
        'p',
        'pp-note',
        '统计只存放在本机浏览器（内存；init 开 persistStats 后写入 localStorage），引擎从不发出任何网络上报。',
      ),
    );
    renderStats();
    return section;
  };

  const buildExportTab = (): HTMLDivElement => {
    const section = h('div');
    const area = h('textarea', 'pp-json');
    area.readOnly = true;
    area.setAttribute('aria-label', '当前 init 配置 JSON');
    const regenerate = (): void => {
      const cfg: Record<string, unknown> = {};
      if (session.multi) {
        cfg.pets = pets.map((pet) => ({
          pet: pet.petId,
          personality: { ...pet.personality },
          scale: Math.round(pet.scale * 100) / 100,
        }));
      } else if (pets[0]) {
        cfg.pet = pets[0].petId;
        cfg.personality = { ...pets[0].personality };
        cfg.scale = Math.round(pets[0].scale * 100) / 100;
      }
      cfg.enabledSkills = session.config.enabledSkills !== false;
      cfg.skillFrequency = session.config.skillFrequency ?? 'normal';
      const zones: Array<Rect | string> = [...rectZones, ...session.forbiddenSelectorZones()];
      if (zones.length > 0) cfg.forbiddenZones = zones;
      area.value = JSON.stringify(cfg, null, 2);
    };
    refreshExport = regenerate;
    regenerate();
    const row = h('div', 'pp-row');
    const copy = h('button', 'pp-btn', '复制配置');
    copy.type = 'button';
    copy.addEventListener('click', () => void copyText(area.value, copy));
    const regen = h('button', 'pp-btn', '重新生成');
    regen.type = 'button';
    regen.addEventListener('click', regenerate);
    row.append(copy, regen);
    section.append(
      h('p', 'pp-note', '把这段 JSON 粘进 PagePet.init(…) 即可复现面板当前状态（不含 petUrl，它按脚本位置推导）。'),
      area,
      row,
    );
    return section;
  };

  // -- Assemble ---------------------------------------------------------
  const head = h('div', 'pp-head');
  head.appendChild(h('span', undefined, 'page-pet 配置面板'));
  const closeBtn = h('button', 'pp-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '关闭配置面板');
  head.appendChild(closeBtn);
  root.appendChild(head);

  const tabs = h('div', 'pp-tabs');
  const body = h('div', 'pp-body');
  const tabDefs: Array<[string, string, () => HTMLDivElement]> = [
    ['zones', '禁区', buildZonesTab],
    ['pets', '宠物', buildPetsTab],
    ['skills', '技能', buildSkillsTab],
    ['stats', '统计', buildStatsTab],
    ['export', '导出配置', buildExportTab],
  ];
  for (const [name, label, build] of tabDefs) {
    const button = h('button', 'pp-tab', label);
    button.type = 'button';
    button.addEventListener('click', () => showTab(name));
    tabs.appendChild(button);
    tabButtons.set(name, button);
    const section = build();
    sections.set(name, section);
    body.appendChild(section);
  }
  root.append(tabs, body);
  ignoreTree(root);
  renderZones();
  showTab('zones');

  statsTimer = window.setInterval(renderStats, 1000);

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (statsTimer !== null) window.clearInterval(statsTimer);
    exitDrawMode();
    root.remove();
    zonesLayer.remove();
    style.remove();
  };
  closeBtn.addEventListener('click', close);
  return { close };
}
