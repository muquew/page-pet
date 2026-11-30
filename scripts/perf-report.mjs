#!/usr/bin/env node
/**
 * Performance budget report (docs/ROADMAP.md block 7).
 *
 *   node scripts/perf-report.mjs
 *
 * Builds the library, measures the gzip size of every artifact, then
 * runs two scripted 20-second Chromium sessions on the heavy fixture
 * page (tests/e2e/fixtures/heavy.html, ~1500 elements) — one without
 * the pet (baseline) and one with it — sampling `longtask`
 * PerformanceObserver entries, rAF frame rate and JS heap size.
 * Writes the measured numbers to docs/PERFORMANCE.md.
 *
 * Exits non-zero when the slim script-tag build reaches the 30 KB
 * gzip budget or when long tasks attributable to the pet (pet-run
 * count above the baseline count) are observed.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = 8932;
const SESSION_MS = 20_000;
const SETTLE_MS = 3_000;
const BUDGET_BYTES = 30 * 1024;
const LOCAL_CHROME = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';

const gzipSize = (buf) => gzipSync(buf).length;

async function measureArtifacts() {
  const names = [
    'page-pet.slim.min.js',
    'page-pet.min.js',
    'page-pet.es.js',
    'page-pet.cjs',
  ];
  const rows = [];
  for (const name of names) {
    const data = await readFile(join(root, 'dist', name));
    rows.push({ name, raw: data.length, gzip: gzipSize(data) });
  }
  const panelChunks = (await readdir(join(root, 'dist'))).filter((f) =>
    /^panel-.*\.js$/.test(f),
  );
  for (const name of panelChunks) {
    const data = await readFile(join(root, 'dist', name));
    rows.push({ name: `${name} (lazy panel chunk, ES)`, raw: data.length, gzip: gzipSize(data) });
  }
  return rows;
}

async function waitForServer(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`static server did not come up at ${url}`);
}

async function runSession(browser, { withPet }) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__longTasks = [];
    window.__frames = 0;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__longTasks.push({ startTime: e.startTime, duration: e.duration });
        }
      }).observe({ entryTypes: ['longtask'] });
    } catch {
      // longtask unsupported: counts stay empty and are reported as such
    }
    const tick = () => {
      window.__frames++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const url = `http://127.0.0.1:${PORT}/tests/e2e/fixtures/heavy.html${withPet ? '?pet=1' : ''}`;
  await page.goto(url, { waitUntil: 'load' });
  if (withPet) {
    await page.waitForFunction(
      () =>
        document
          .querySelector('web-pet')
          ?.shadowRoot?.querySelector('[data-page-pet-hit]') !== null &&
        document.querySelector('web-pet')?.shadowRoot?.querySelector('[data-page-pet-hit]') !==
          undefined,
      null,
      { timeout: 15_000 },
    );
  }
  await page.waitForTimeout(SETTLE_MS);

  const start = await page.evaluate(() => ({
    t: performance.now(),
    frames: window.__frames,
    heap: performance.memory?.usedJSHeapSize ?? null,
  }));

  // The same light interaction script for both sessions: scroll a
  // bit, click a card button midway, scroll back.
  const interact = (async () => {
    await page.waitForTimeout(5_000);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(5_000);
    await page.click('article.card:nth-child(3) button').catch(() => {});
    await page.waitForTimeout(5_000);
    await page.mouse.wheel(0, -600);
  })();
  const [result] = await Promise.all([
    page.waitForTimeout(SESSION_MS).then(() =>
      page.evaluate(
        (since) => ({
          longTasks: window.__longTasks.filter((e) => e.startTime >= since),
          frames: window.__frames,
          heap: performance.memory?.usedJSHeapSize ?? null,
        }),
        start.t,
      ),
    ),
    interact,
  ]);
  if (withPet) {
    await page.screenshot({ path: '/tmp/pet-perf-heavy.png' });
  }
  await context.close();
  return {
    longTasks: result.longTasks,
    fps: (result.frames - start.frames) / (SESSION_MS / 1000),
    heapStart: start.heap,
    heapEnd: result.heap,
  };
}

console.log('building…');
await execFileAsync('pnpm', ['build'], {
  cwd: root,
  env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:${process.env.PATH}` },
});

const artifacts = await measureArtifacts();
const slim = artifacts.find((a) => a.name === 'page-pet.slim.min.js');

const server = spawn('node', ['tests/e2e/static-server.mjs'], {
  cwd: root,
  env: { ...process.env, PAGE_PET_E2E_PORT: String(PORT) },
  stdio: 'ignore',
});
let browser;
try {
  await waitForServer(`http://127.0.0.1:${PORT}/tests/e2e/fixtures/heavy.html`);
  browser = await chromium.launch({
    executablePath: existsSync(LOCAL_CHROME) ? LOCAL_CHROME : undefined,
    args: ['--enable-precise-memory-info'],
  });
  const browserVersion = browser.version();
  console.log(`baseline session (Chromium ${browserVersion})…`);
  const baseline = await runSession(browser, { withPet: false });
  console.log('pet session…');
  const pet = await runSession(browser, { withPet: true });

  const attributable = Math.max(0, pet.longTasks.length - baseline.longTasks.length);
  const heapDelta =
    pet.heapStart !== null && pet.heapEnd !== null
      ? ((pet.heapEnd - pet.heapStart) / 1048576).toFixed(2)
      : null;
  const today = new Date().toISOString().slice(0, 10);

  const lines = [
    '# 性能预算报告',
    '',
    `> 本报告由 \`pnpm perf\`（scripts/perf-report.mjs）在 ${today} 于项目开发 VM 上实测生成：headless Chromium ${browserVersion}，视窗 1000×700，共享 vCPU 环境。数字是这台机器上的真实测量，不是目标值；在不同硬件上绝对值会变，预算结论（核心包体积、零长任务）应保持成立。`,
    '',
    '## 包体积（gzip，Node zlib 默认级别）',
    '',
    '| 产物 | 原始 | gzip |',
    '| --- | ---: | ---: |',
    ...artifacts.map((a) => `| dist/${a.name} | ${a.raw} B | ${a.gzip} B |`),
    '',
    `核心预算：script 一行接入版（slim）gzip < ${BUDGET_BYTES} B（30 KB）→ 实测 **${slim.gzip} B**，${slim.gzip < BUDGET_BYTES ? '✅ 达标' : '❌ 超标'}。完整版 IIFE 内联了配置面板（单文件无法分片），体积见上表；ES/CJS 构建中面板是独立懒加载 chunk，不进主包。`,
    '',
    '## 重型页面会话（1500 元素 fixture，20 秒采样）',
    '',
    '方法：页面加载并稳定 3 秒后开始采样；采样期执行同一套轻互动脚本（滚动 → 点击一张卡片的按钮 → 滚回）。长任务为 PerformanceObserver `longtask` 条目（>50 ms）；帧率为 rAF 计数；堆内存为 `performance.memory`（`--enable-precise-memory-info`），仅作量级参考。',
    '',
    '| 指标 | 无宠物（基线） | 有宠物 |',
    '| --- | ---: | ---: |',
    `| 长任务数（>50 ms） | ${baseline.longTasks.length} | ${pet.longTasks.length} |`,
    `| 平均帧率（rAF/s） | ${baseline.fps.toFixed(1)} | ${pet.fps.toFixed(1)} |`,
    `| JS 堆增量（采样期） | — | ${heapDelta === null ? '不可用' : `${heapDelta} MB`} |`,
    '',
    `归因于宠物的长任务：**${attributable}**（宠物场长任务数 − 基线长任务数，下限 0）。预算要求为 0。`,
    '',
    '## 结论',
    '',
    `- 核心包体积预算：${slim.gzip < BUDGET_BYTES ? '达标' : '超标'}（slim ${slim.gzip} B / 预算 ${BUDGET_BYTES} B）。`,
    `- 零长任务预算：${attributable === 0 ? '达标' : '未达标'}（归因长任务 ${attributable} 个）。`,
    `- 帧率：基线 ${baseline.fps.toFixed(1)} → 宠物 ${pet.fps.toFixed(1)}（同机对比，无可感差异的判读以长任务为准）。`,
    '',
  ];
  await writeFile(join(root, 'docs/PERFORMANCE.md'), lines.join('\n'));
  console.log(`wrote docs/PERFORMANCE.md (slim gzip ${slim.gzip} B, attributable long tasks ${attributable})`);
  if (slim.gzip >= BUDGET_BYTES) {
    console.error('FAIL: slim build over the 30 KB gzip budget');
    process.exitCode = 1;
  }
  if (attributable > 0) {
    console.error('FAIL: long tasks attributable to the pet were observed');
    process.exitCode = 1;
  }
} finally {
  await browser?.close();
  server.kill();
}
