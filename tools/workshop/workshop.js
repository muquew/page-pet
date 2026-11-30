/**
 * Workshop page logic: upload one image → remove a solid background →
 * synthesize the standard action strips from the pure transforms in
 * synthesis.js → preview → export a SPEC §2 pack as a .zip.
 *
 * Everything runs client-side; nothing is uploaded anywhere.
 */
import { strToU8, zipSync } from '../../node_modules/fflate/esm/browser.js';
import {
  WORKSHOP_ACTION_NAMES,
  buildPackManifest,
  computeCellSize,
  synthesizeAction,
} from './synthesis.js';

const $ = (id) => document.getElementById(id);
const els = {
  file: $('file'),
  petId: $('pet-id'),
  petName: $('pet-name'),
  tolerance: $('tolerance'),
  toleranceValue: $('tolerance-value'),
  removeBg: $('remove-bg'),
  generate: $('generate'),
  export: $('export'),
  sourceView: $('source-view'),
  cleanedView: $('cleaned-view'),
  preview: $('preview'),
  actionButtons: $('action-buttons'),
  status: $('status'),
};

const PET_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Working copies are capped at this size so flood fill stays fast. */
const MAX_WORK_SIZE = 1024;

const state = {
  /** Full working canvas of the uploaded image (capped size). */
  work: null,
  /** Cleaned image cropped to its alpha bounding box. */
  cleaned: null,
  bbox: null,
  /** action -> strip canvas */
  strips: new Map(),
  manifest: null,
  currentAction: 'idle',
  previewTimer: 0,
};

function setStatus(text, warn = false) {
  els.status.textContent = text;
  els.status.className = warn ? 'warn' : '';
}

function setStage(stage) {
  document.body.dataset.stage = stage;
}

function drawContain(canvas, image) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
  const w = Math.round(image.width * scale);
  const h = Math.round(image.height * scale);
  ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
}

/** Average RGB of a small patch with its top-left at (x, y). */
function patchAverage(data, width, x, y, size = 10) {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let yy = y; yy < y + size; yy++) {
    for (let xx = x; xx < x + size; xx++) {
      const i = (yy * width + xx) * 4;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      n++;
    }
  }
  return [r / n, g / n, b / n];
}

/** Pick the corner colour most consistent with the other corners. */
function sampleBackgroundColor(imageData) {
  const { data, width, height } = imageData;
  const corners = [
    patchAverage(data, width, 0, 0),
    patchAverage(data, width, width - 10, 0),
    patchAverage(data, width, 0, height - 10),
    patchAverage(data, width, width - 10, height - 10),
  ];
  let best = corners[0];
  let bestScore = Infinity;
  for (const c of corners) {
    let score = 0;
    for (const other of corners) {
      score += Math.hypot(c[0] - other[0], c[1] - other[1], c[2] - other[2]);
    }
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function removeBackground() {
  const work = state.work;
  if (!work) return;
  const ctx = work.getContext('2d');
  const imageData = ctx.getImageData(0, 0, work.width, work.height);
  const { data, width, height } = imageData;

  // Already-transparent images skip removal entirely.
  let hasTransparent = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      hasTransparent = true;
      break;
    }
  }
  if (!hasTransparent) {
    const bg = sampleBackgroundColor(imageData);
    const tolerance = Number(els.tolerance.value);
    const threshold = 8 + tolerance * 2.2;
    const distAt = (idx) => {
      const i = idx * 4;
      return Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]);
    };
    const mode = document.querySelector('input[name="mode"]:checked').value;
    if (mode === 'global') {
      for (let idx = 0; idx < width * height; idx++) {
        if (distAt(idx) <= threshold) data[idx * 4 + 3] = 0;
      }
    } else {
      // Flood from every border pixel that looks like background.
      const visited = new Uint8Array(width * height);
      const stack = [];
      const seed = (idx) => {
        if (!visited[idx] && distAt(idx) <= threshold) {
          visited[idx] = 1;
          stack.push(idx);
        }
      };
      for (let x = 0; x < width; x++) {
        seed(x);
        seed((height - 1) * width + x);
      }
      for (let y = 0; y < height; y++) {
        seed(y * width);
        seed(y * width + width - 1);
      }
      while (stack.length > 0) {
        const idx = stack.pop();
        data[idx * 4 + 3] = 0;
        const x = idx % width;
        const y = (idx - x) / width;
        if (x > 0) seed(idx - 1);
        if (x < width - 1) seed(idx + 1);
        if (y > 0) seed(idx - width);
        if (y < height - 1) seed(idx + width);
      }
    }
    ctx.putImageData(imageData, 0, 0);
  }

  // Crop to the alpha bounding box.
  const after = ctx.getImageData(0, 0, work.width, work.height).data;
  let minX = work.width;
  let minY = work.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < work.height; y++) {
    for (let x = 0; x < work.width; x++) {
      if (after[(y * work.width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) {
    setStatus('去背景后什么都不剩了——容差可能太高，或背景色取错了。调低容差再试。', true);
    return;
  }
  const bbox = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const cleaned = document.createElement('canvas');
  cleaned.width = bbox.width;
  cleaned.height = bbox.height;
  cleaned.getContext('2d').drawImage(work, -bbox.x, -bbox.y);
  state.cleaned = cleaned;
  state.bbox = bbox;
  drawContain(els.cleanedView, cleaned);
  els.generate.disabled = false;
  setStage('cleaned');
  setStatus(`背景已去除，角色包围盒 ${bbox.width}×${bbox.height}。可以生成动作了。`);
}

function generateStrips() {
  const cleaned = state.cleaned;
  const bbox = state.bbox;
  if (!cleaned || !bbox) return;
  const id = els.petId.value.trim();
  if (!PET_ID_PATTERN.test(id)) {
    setStatus('宠物 id 不合规：只能用小写字母、数字和连字符（如 my-pet）。', true);
    return;
  }
  const cell = computeCellSize(bbox.width, bbox.height);
  const fit = Math.min(
    (cell.frameWidth * 0.92) / bbox.width,
    (cell.frameHeight * 0.92) / bbox.height,
  );
  const drawW = bbox.width * fit;
  const drawH = bbox.height * fit;

  state.strips.clear();
  for (const action of WORKSHOP_ACTION_NAMES) {
    const transforms = synthesizeAction(action);
    const strip = document.createElement('canvas');
    strip.width = cell.frameWidth * transforms.length;
    strip.height = cell.frameHeight;
    const ctx = strip.getContext('2d');
    transforms.forEach((tr, i) => {
      const anchorX = i * cell.frameWidth + cell.frameWidth * 0.5 + tr.dx * cell.frameWidth;
      const anchorY = cell.frameHeight * 0.98 + tr.dy * cell.frameHeight;
      ctx.save();
      ctx.translate(anchorX, anchorY);
      ctx.rotate(tr.rotate);
      ctx.scale(tr.scaleX, tr.scaleY);
      ctx.drawImage(cleaned, -drawW / 2, -drawH, drawW, drawH);
      ctx.restore();
    });
    state.strips.set(action, strip);
  }
  state.manifest = buildPackManifest({
    id,
    name: els.petName.value.trim() || id,
    cell,
  });

  els.actionButtons.innerHTML = '';
  for (const action of WORKSHOP_ACTION_NAMES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = action;
    btn.dataset.action = action;
    if (action === state.currentAction) btn.classList.add('active');
    btn.addEventListener('click', () => {
      state.currentAction = action;
      for (const b of els.actionButtons.querySelectorAll('button')) {
        b.classList.toggle('active', b.dataset.action === action);
      }
      startPreview();
    });
    els.actionButtons.appendChild(btn);
  }
  els.export.disabled = false;
  setStage('generated');
  startPreview();
  setStatus(
    `已生成 ${WORKSHOP_ACTION_NAMES.length} 个动作（帧尺寸 ${cell.frameWidth}×${cell.frameHeight}）。`,
  );
}

function startPreview() {
  cancelAnimationFrame(state.previewTimer);
  const strip = state.strips.get(state.currentAction);
  if (!strip || !state.manifest) return;
  const def = state.manifest.actions[state.currentAction];
  const frameWidth = state.manifest.frameWidth;
  const frameHeight = state.manifest.frameHeight;
  const ctx = els.preview.getContext('2d');
  const frameMs = 1000 / def.fps;
  let start = performance.now();
  const tick = (now) => {
    const elapsed = now - start;
    let frame = Math.floor(elapsed / frameMs);
    if (def.loop) {
      frame %= def.frames;
    } else if (frame >= def.frames) {
      frame = def.frames - 1;
      start = now - frame * frameMs; // hold the last frame briefly, then replay
      if (elapsed > frameMs * (def.frames + 4)) start = now;
    }
    ctx.clearRect(0, 0, els.preview.width, els.preview.height);
    const scale = Math.min(els.preview.width / frameWidth, els.preview.height / frameHeight);
    const w = frameWidth * scale;
    const h = frameHeight * scale;
    ctx.drawImage(
      strip,
      frame * frameWidth,
      0,
      frameWidth,
      frameHeight,
      (els.preview.width - w) / 2,
      (els.preview.height - h) / 2,
      w,
      h,
    );
    state.previewTimer = requestAnimationFrame(tick);
  };
  state.previewTimer = requestAnimationFrame(tick);
}

function canvasToBytes(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error(`canvas export failed (${type})`));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      type,
      quality,
    );
  });
}

async function exportPack() {
  if (!state.manifest) return;
  const { manifest } = state;
  const files = {};
  files['pet.json'] = strToU8(JSON.stringify(manifest, null, 2));
  for (const [action, strip] of state.strips) {
    files[`sprites/${action}.webp`] = await canvasToBytes(strip, 'image/webp', 0.92);
  }
  const idle = state.strips.get('idle');
  const thumb = document.createElement('canvas');
  thumb.width = manifest.frameWidth;
  thumb.height = manifest.frameHeight;
  thumb.getContext('2d').drawImage(idle, 0, 0);
  files['thumbnail.png'] = await canvasToBytes(thumb, 'image/png');

  const zip = zipSync(files);
  const blob = new Blob([zip], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${manifest.id}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  setStatus(`已导出 ${manifest.id}.zip。用 pnpm validate-pet 解压后的文件夹校验一下吧。`);
}

els.file.addEventListener('change', () => {
  const file = els.file.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const scale = Math.min(1, MAX_WORK_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
    const work = document.createElement('canvas');
    work.width = Math.max(1, Math.round(img.naturalWidth * scale));
    work.height = Math.max(1, Math.round(img.naturalHeight * scale));
    work.getContext('2d').drawImage(img, 0, 0, work.width, work.height);
    state.work = work;
    state.cleaned = null;
    state.strips.clear();
    els.generate.disabled = true;
    els.export.disabled = true;
    drawContain(els.sourceView, work);
    els.removeBg.disabled = false;
    setStage('loaded');
    setStatus(`已载入 ${file.name}（${work.width}×${work.height}）。`);
  };
  img.onerror = () => setStatus('这张图片读不出来，换个文件试试。', true);
  img.src = url;
});

els.tolerance.addEventListener('input', () => {
  els.toleranceValue.textContent = els.tolerance.value;
});
els.removeBg.addEventListener('click', removeBackground);
els.generate.addEventListener('click', generateStrips);
els.export.addEventListener('click', () => {
  exportPack().catch((err) => setStatus(`导出失败：${err.message}`, true));
});
setStage('empty');
