const pageTitleEl = document.getElementById('pageTitle');
const metaInfoEl = document.getElementById('metaInfo');
const previewStack = document.getElementById('previewStack');
const previewImage = document.getElementById('previewImage');
const emptyState = document.getElementById('emptyState');
const warningBanner = document.getElementById('warningBanner');
const toastEl = document.getElementById('toast');
const stageEl = document.getElementById('stage');

const fitBtn = document.getElementById('fitBtn');
const actualBtn = document.getElementById('actualBtn');
const copyBtn = document.getElementById('copyBtn');
const downloadPngBtn = document.getElementById('downloadPngBtn');
const downloadJpgBtn = document.getElementById('downloadJpgBtn');
const downloadWebpBtn = document.getElementById('downloadWebpBtn');
const downloadPdfA4Btn = document.getElementById('downloadPdfA4Btn');
const downloadPdfSingleBtn = document.getElementById('downloadPdfSingleBtn');
const pdfStampCheck = document.getElementById('pdfStampCheck');
const pdfLinksCheck = document.getElementById('pdfLinksCheck');
const pdfLinksLabel = document.getElementById('pdfLinksLabel');
const pdfLinksText = document.getElementById('pdfLinksText');
const historyBtn = document.getElementById('historyBtn');
const historyPanel = document.getElementById('historyPanel');
const historyCloseBtn = document.getElementById('historyCloseBtn');
const historyList = document.getElementById('historyList');
const editBtn = document.getElementById('editBtn');
const restoreBtn = document.getElementById('restoreBtn');

let currentRecord = null;
let currentParts = [];
let currentObjectUrls = [];

// Kayıt tek görüntü (blob) veya çok uzun sayfalarda birden çok parça (parts) içerebilir
function getParts(record) {
  if (Array.isArray(record.parts) && record.parts.length > 0) return record.parts;
  return [{ blob: record.blob, width: record.width, height: record.height }];
}

// Popup'taki kalite sürgüsünün değeri (0.3 - 1.0); kayıtta yoksa varsayılan
function getQuality() {
  const q = currentRecord && Number(currentRecord.quality);
  return q >= 0.3 && q <= 1 ? q : 0.92;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

let toastTimer = null;
function showToast(text, isError = false) {
  toastEl.textContent = text;
  toastEl.style.background = isError ? '#dc2626' : '#10b981';
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2600);
}

async function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({ url, filename, saveAs: false });
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function convertBlobFormat(sourceBlob, targetMime, quality = 0.92) {
  if (sourceBlob.type === targetMime) {
    return sourceBlob;
  }
  const bitmap = await createImageBitmap(sourceBlob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (targetMime === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(localError('errConvertFailed'));
      },
      targetMime,
      targetMime === 'image/jpeg' || targetMime === 'image/webp' ? quality : undefined
    );
  });
}

function replaceExtension(filename, newExt) {
  return filename.replace(/\.(png|jpe?g|webp|pdf)$/i, `.${newExt}`);
}

// Çok parçalı yakalamada dosya adına -parca1, -parca2 ... eklenir
function partFilename(filename, ext, index, count) {
  const base = replaceExtension(filename, ext);
  if (count <= 1) return base;
  return base.replace(new RegExp(`\\.${ext}$`, 'i'), `-parca${index + 1}.${ext}`);
}

async function downloadImage(mime, ext, label) {
  if (!currentRecord) return;
  try {
    const count = currentParts.length;
    for (let i = 0; i < count; i++) {
      const blob = await convertBlobFormat(currentParts[i].blob, mime, getQuality());
      if (mime === 'image/webp' && blob.type !== 'image/webp') {
        throw localError('errWebpUnsupported');
      }
      await triggerBlobDownload(blob, partFilename(currentRecord.filename, ext, i, count));
    }
    showToast(count > 1 ? t('toastDownloadingMulti', [label, String(count)]) : t('toastDownloadingSingle', [label]));
  } catch (err) {
    showToast(localizedErrorMessage(err,'errDownloadFailed',[label]),true);
  }
}

async function exportPdf(mode) {
  if (!currentRecord) return;
  const label = mode === 'single' ? t('viewerPdfSingle') : t('viewerPdfA4');
  downloadPdfA4Btn.disabled = true;
  downloadPdfSingleBtn.disabled = true;
  showToast(t('toastPreparingPdf', [label]));
  try {
    const pdfBlob = await createPdfFromImageParts(currentParts, {
      mode,
      quality: getQuality(),
      smartCut: true,
      stamp: pdfStampCheck.checked
        ? { url: currentRecord.url || '', date: currentRecord.createdAt }
        : null,
      links: pdfLinksCheck.checked ? exportablePdfLinks(currentRecord) : []
    });
    const pdfName = replaceExtension(currentRecord.filename, 'pdf');
    await triggerBlobDownload(pdfBlob, pdfName);
    showToast(t('toastDownloadingSingle', [pdfName]));
  } catch (err) {
    showToast(localizedErrorMessage(err,'errPdfFailed'),true);
  } finally {
    downloadPdfA4Btn.disabled = false;
    downloadPdfSingleBtn.disabled = false;
  }
}

function setZoom(fit) {
  document.querySelectorAll('.preview-img').forEach((img) => {
    img.classList.toggle('fit', fit);
    img.classList.toggle('actual', !fit);
  });
  fitBtn.classList.toggle('active', fit);
  actualBtn.classList.toggle('active', !fit);
}

fitBtn.addEventListener('click', () => setZoom(true));
actualBtn.addEventListener('click', () => setZoom(false));

downloadPngBtn.addEventListener('click', () => downloadImage('image/png', 'png', 'PNG'));
downloadJpgBtn.addEventListener('click', () => downloadImage('image/jpeg', 'jpg', 'JPEG'));
downloadWebpBtn.addEventListener('click', () => downloadImage('image/webp', 'webp', 'WebP'));
downloadPdfA4Btn.addEventListener('click', () => exportPdf('a4'));
downloadPdfSingleBtn.addEventListener('click', () => exportPdf('single'));

pdfStampCheck.addEventListener('change', () => {
  chrome.storage.local.set({ pdfStamp: pdfStampCheck.checked }).catch(() => {});
});

copyBtn.addEventListener('click', async () => {
  if (!currentRecord) return;
  try {
    const pngBlob = await convertBlobFormat(currentParts[0].blob, 'image/png');
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': pngBlob })
    ]);
    showToast(currentParts.length > 1
      ? t('msgImgCopiedFirst')
      : t('msgImgCopied'));
  } catch (err) {
    showToast(t('msgImgCopyDenied'), true);
  }
});

// ---- Son yakalamalar paneli ----
let historyUrls = [];

function formatDate(ts) {
  const d = new Date(ts);
  return d.toLocaleString(languageLocale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function openCapture(id) {
  window.location.href = `viewer.html?id=${encodeURIComponent(id)}`;
}

async function renderHistory() {
  let items = [];
  try {
    items = await listCaptureRecords();
  } catch (_) {
    // Liste okunamazsa boş göster
  }

  // Eşzamanlı çağrılarda çift kayıt oluşmasın diye temizliği veri geldikten sonra yap
  historyUrls.forEach((u) => URL.revokeObjectURL(u));
  historyUrls = [];
  historyList.textContent = '';

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.textContent = t('msgHistoryEmpty');
    historyList.appendChild(empty);
    return;
  }

  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'history-item' + (currentRecord && currentRecord.id === item.id ? ' current' : '');

    if (item.thumb) {
      const url = URL.createObjectURL(item.thumb);
      historyUrls.push(url);
      const img = document.createElement('img');
      img.className = 'history-thumb';
      img.src = url;
      img.alt = '';
      card.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'history-thumb-empty';
      ph.textContent = t('noPreview');
      card.appendChild(ph);
    }

    const info = document.createElement('div');
    info.className = 'history-info';
    const titleEl = document.createElement('div');
    titleEl.className = 't';
    titleEl.textContent = item.title || t('untitledPage');
    const m = document.createElement('div');
    m.className = 'm';
    m.textContent = `${formatDate(item.createdAt)} • ${item.width}×${item.height} • ${formatBytes(item.sizeBytes)}`;
    info.appendChild(titleEl);
    info.appendChild(m);
    card.appendChild(info);

    const del = document.createElement('button');
    del.className = 'history-del';
    del.title = t('deleteLabel');
    del.textContent = '×';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await deleteCaptureRecord(item.id);
      } catch (_) {
        showToast(t('errDeleteFailed'), true);
        return;
      }
      if (currentRecord && currentRecord.id === item.id) {
        // Açık olan görüntü silindiyse listedeki bir sonrakine geç
        const rest = items.filter((x) => x.id !== item.id);
        if (rest.length > 0) openCapture(rest[0].id);
        else window.location.href = 'viewer.html';
      } else {
        renderHistory();
      }
    });
    card.appendChild(del);

    card.addEventListener('click', () => openCapture(item.id));
    historyList.appendChild(card);
  }
}

function toggleHistory(forceOpen) {
  const open = forceOpen === undefined ? historyPanel.classList.contains('hidden') : forceOpen;
  historyPanel.classList.toggle('hidden', !open);
  if (open) renderHistory();
}

historyBtn.addEventListener('click', () => toggleHistory());
historyCloseBtn.addEventListener('click', () => toggleHistory(false));

// ---- Düzenleyici ----
const editorEl = document.getElementById('editor');
const editorCanvas = document.getElementById('editorCanvas');
const editorColor = document.getElementById('editorColor');
const edUndoBtn = document.getElementById('edUndoBtn');
const edRedoBtn = document.getElementById('edRedoBtn');
const edApplyBtn = document.getElementById('edApplyBtn');
const edCancelBtn = document.getElementById('edCancelBtn');
const editorTools = document.getElementById('editorTools');
const editorSizes = document.getElementById('editorSizes');
const editorPalette = document.getElementById('editorPalette');
const editorZoom = document.getElementById('editorZoom');
const editorFrameSelect = document.getElementById('editorFrameSelect');

let ed = null; // { base, state: { crop, ops, frame }, undo: [], redo: [], tool, size, color, drag }

// Çizim ölçeği görüntü genişliğine göre ayarlanır (yüksek DPI'da da okunaklı kalsın)
function unitFor(width) {
  return Math.min(4, Math.max(1, width / 1000));
}

function drawArrow(ctx, x1, y1, x2, y2, color, u) {
  const lw = 3.5 * u;
  const head = 16 * u;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  // Çizgi, ok başının içine girmesin diye biraz kısa biter
  ctx.lineTo(x2 - Math.cos(angle) * head * 0.6, y2 - Math.sin(angle) * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Bölgeyi (görüntü koordinatı) o ana kadar çizilmiş içerik üzerinden pikselleştirir
function pixelate(ctx, crop, x, y, w, h, u, offset = { x: 0, y: 0 }) {
  const x1 = Math.max(0, Math.round(x - crop.x));
  const y1 = Math.max(0, Math.round(y - crop.y));
  const x2 = Math.min(crop.w, Math.round(x + w - crop.x));
  const y2 = Math.min(crop.h, Math.round(y + h - crop.y));
  const rw = x2 - x1;
  const rh = y2 - y1;
  if (rw < 2 || rh < 2) return;
  const block = Math.max(10, Math.round(12 * u));
  const sw = Math.max(1, Math.ceil(rw / block));
  const sh = Math.max(1, Math.ceil(rh / block));
  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const tctx = tmp.getContext('2d');
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(ctx.canvas, offset.x + x1, offset.y + y1, rw, rh, 0, 0, sw, sh);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, sw, sh, offset.x + x1, offset.y + y1, rw, rh);
  ctx.restore();
}

function drawMagnifier(ctx, crop, op, u, offset = { x: 0, y: 0 }) {
  const r = op.r;
  const zoom = op.zoom || 2;
  const srcSize = Math.max(4, Math.round((r * 2) / zoom));
  const sx = Math.round(offset.x + (op.cx - crop.x) - srcSize / 2);
  const sy = Math.round(offset.y + (op.cy - crop.y) - srcSize / 2);

  const tmp = document.createElement('canvas');
  tmp.width = srcSize;
  tmp.height = srcSize;
  const tctx = tmp.getContext('2d');
  tctx.fillStyle = '#ffffff';
  tctx.fillRect(0, 0, srcSize, srcSize);
  const clampedX = Math.max(0, sx);
  const clampedY = Math.max(0, sy);
  const clampedW = Math.min(ctx.canvas.width - clampedX, srcSize - (clampedX - sx));
  const clampedH = Math.min(ctx.canvas.height - clampedY, srcSize - (clampedY - sy));
  if (clampedW > 0 && clampedH > 0) {
    tctx.drawImage(
      ctx.canvas,
      clampedX, clampedY, clampedW, clampedH,
      clampedX - sx, clampedY - sy, clampedW, clampedH
    );
  }

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.35)';
  ctx.shadowBlur = 14 * u;
  ctx.shadowOffsetY = 4 * u;
  ctx.beginPath();
  ctx.arc(op.cx, op.cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(op.cx, op.cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(tmp, 0, 0, srcSize, srcSize, op.cx - r, op.cy - r, r * 2, r * 2);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(op.cx, op.cy, r, 0, Math.PI * 2);
  ctx.lineWidth = 4 * u;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.lineWidth = 2.5 * u;
  ctx.strokeStyle = op.color || '#2563eb';
  ctx.stroke();
  ctx.restore();
}

function drawOp(ctx, op, crop, baseU, offset = { x: 0, y: 0 }) {
  const u = baseU * (op.size || 1);
  if (op.t === 'blur') {
    pixelate(ctx, crop, op.x, op.y, op.w, op.h, u, offset);
  } else if (op.t === 'highlight') {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = op.color;
    ctx.fillRect(Math.min(op.x1, op.x2), Math.min(op.y1, op.y2), Math.abs(op.x2 - op.x1), Math.abs(op.y2 - op.y1));
    ctx.restore();
  } else if (op.t === 'magnifier') {
    drawMagnifier(ctx, crop, op, u, offset);
  } else if (op.t === 'pen') {
    const points = op.points;
    if (!points.length) return;
    ctx.save();
    ctx.strokeStyle = op.color;
    ctx.fillStyle = op.color;
    ctx.lineWidth = 3.5 * u;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (points.length === 1) {
      ctx.arc(points[0].x, points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
      ctx.stroke();
    }
    ctx.restore();
  } else if (op.t === 'box') {
    ctx.save();
    ctx.strokeStyle = op.color;
    ctx.lineWidth = 3.5 * u;
    ctx.lineJoin = 'round';
    ctx.strokeRect(Math.min(op.x1, op.x2), Math.min(op.y1, op.y2), Math.abs(op.x2 - op.x1), Math.abs(op.y2 - op.y1));
    ctx.restore();
  } else if (op.t === 'arrow') {
    drawArrow(ctx, op.x1, op.y1, op.x2, op.y2, op.color, u);
  } else if (op.t === 'text') {
    ctx.save();
    const fontPx = Math.round(22 * u);
    ctx.font = `700 ${fontPx}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, fontPx / 5);
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = op.color;
    const lines = String(op.text).split('\n');
    lines.forEach((line, i) => {
      const ty = op.y + i * fontPx * 1.25;
      ctx.strokeText(line, op.x, ty);
      ctx.fillText(line, op.x, ty);
    });
    ctx.restore();
  } else if (op.t === 'step') {
    const r = 16 * u;
    ctx.save();
    ctx.fillStyle = op.color;
    ctx.beginPath();
    ctx.arc(op.x, op.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2 * u;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${Math.round(r * 1.1)}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(op.n), op.x, op.y + u);
    ctx.restore();
  }
}

function getFrameMetrics(state, base) {
  const c = state.crop;
  const frame = state.frame || 'none';
  if (frame === 'none') {
    return { frame: 'none', pad: 0, barH: 0, outW: c.w, outH: c.h };
  }
  const u = unitFor(base.width);
  const pad = Math.round(44 * u);
  const barH = Math.round(38 * u);
  return { frame, pad, barH, outW: c.w + pad * 2, outH: c.h + pad * 2 + barH };
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Sahneyi (çerçeve + kırpma + işlemler) hedef bağlama çizer
function drawScene(ctx, state, base, preview) {
  const c = state.crop;
  const u = unitFor(base.width);
  const fm = getFrameMetrics(state, base);
  const offset = { x: fm.pad, y: fm.pad + fm.barH };

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  if (fm.frame === 'none') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.w, c.h);
    ctx.translate(-c.x, -c.y);
    ctx.drawImage(base, 0, 0);
    for (const op of state.ops) drawOp(ctx, op, c, u, offset);
    if (preview) drawOp(ctx, preview, c, u, offset);
    ctx.restore();
    return;
  }

  // Arka plan dolgusu
  if (fm.frame === 'dark') {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, fm.outW, fm.outH);
  } else if (fm.frame === 'light') {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, fm.outW, fm.outH);
  } else {
    const grad = ctx.createLinearGradient(0, 0, fm.outW, fm.outH);
    grad.addColorStop(0, '#3b82f6');
    grad.addColorStop(1, '#8b5cf6');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, fm.outW, fm.outH);
  }

  const winX = fm.pad;
  const winY = fm.pad;
  const winW = c.w;
  const winH = fm.barH + c.h;
  const radius = Math.round(12 * u);

  // Pencere gölgesi
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.4)';
  ctx.shadowBlur = 28 * u;
  ctx.shadowOffsetY = 12 * u;
  roundRectPath(ctx, winX, winY, winW, winH, radius);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Pencere kırpma alanı
  roundRectPath(ctx, winX, winY, winW, winH, radius);
  ctx.clip();

  // Üst tarayıcı çubuğu
  const isDarkWin = fm.frame === 'dark';
  ctx.fillStyle = isDarkWin ? '#1e293b' : '#f8fafc';
  ctx.fillRect(winX, winY, winW, fm.barH);

  const dotR = Math.max(4, Math.round(6 * u));
  const dotY = winY + fm.barH / 2;
  const dotStartX = winX + Math.round(18 * u);
  const dotGap = Math.round(18 * u);
  ['#ef4444', '#f59e0b', '#10b981'].forEach((col, idx) => {
    ctx.beginPath();
    ctx.arc(dotStartX + idx * dotGap, dotY, dotR, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  });

  const urlText = currentRecord ? pdfDisplayUrl(currentRecord.url) : '';
  if (urlText) {
    ctx.fillStyle = isDarkWin ? '#94a3b8' : '#64748b';
    ctx.font = `600 ${Math.max(10, Math.round(12 * u))}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxW = Math.max(40, winW - dotGap * 6);
    let shown = urlText;
    if (ctx.measureText(shown).width > maxW) {
      while (shown.length > 3 && ctx.measureText(`${shown}…`).width > maxW) {
        shown = shown.slice(0, -1);
      }
      shown += '…';
    }
    ctx.fillText(shown, winX + winW / 2, dotY);
  }

  // İç görüntü sahnesi
  ctx.save();
  ctx.beginPath();
  ctx.rect(winX, winY + fm.barH, c.w, c.h);
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(winX, winY + fm.barH, c.w, c.h);
  ctx.translate(offset.x - c.x, offset.y - c.y);
  ctx.drawImage(base, 0, 0);
  for (const op of state.ops) drawOp(ctx, op, c, u, offset);
  if (preview) drawOp(ctx, preview, c, u, offset);
  ctx.restore();

  ctx.restore();
}

function renderEditor() {
  if (!ed) return;
  const c = ed.state.crop;
  const fm = getFrameMetrics(ed.state, ed.base);
  if (editorCanvas.width !== fm.outW || editorCanvas.height !== fm.outH) {
    editorCanvas.width = fm.outW;
    editorCanvas.height = fm.outH;
  }
  const ctx = editorCanvas.getContext('2d');
  let preview = null;
  const d = ed.drag;
  if (d) {
    const col = d.color;
    const sz = d.size;
    if (d.tool === 'pen') preview = { t: 'pen', points: d.points, color: col, size: sz };
    else if (d.tool === 'arrow') preview = { t: 'arrow', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color: col, size: sz };
    else if (d.tool === 'box') preview = { t: 'box', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color: col, size: sz };
    else if (d.tool === 'highlight') preview = { t: 'highlight', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color: col, size: sz };
    else if (d.tool === 'magnifier') {
      const r = Math.max(30 * unitFor(ed.base.width) * sz, Math.hypot(d.x2 - d.x1, d.y2 - d.y1));
      preview = { t: 'magnifier', cx: d.x1, cy: d.y1, r, zoom: 2, color: col, size: sz };
    }
  }
  drawScene(ctx, ed.state, ed.base, preview);

  // Kırpma ve bulanıklaştırma için seçim çerçevesi (kesikli çizgi)
  if (d && (d.tool === 'crop' || d.tool === 'blur')) {
    const u = unitFor(ed.base.width);
    ctx.save();
    ctx.setLineDash([8 * u, 6 * u]);
    ctx.lineWidth = 2 * u;
    ctx.strokeStyle = d.tool === 'crop' ? '#2563eb' : '#f59e0b';
    ctx.strokeRect(
      fm.pad + Math.min(d.x1, d.x2) - c.x,
      fm.pad + fm.barH + Math.min(d.y1, d.y2) - c.y,
      Math.abs(d.x2 - d.x1),
      Math.abs(d.y2 - d.y1)
    );
    ctx.restore();
  }
  if (editorFrameSelect) {
    editorFrameSelect.value = ed.state.frame || 'none';
  }
  edUndoBtn.disabled = ed.undo.length === 0;
  edRedoBtn.disabled = ed.redo.length === 0;
}

let editorRenderFrame = 0;
function scheduleEditorRender() {
  if (!editorRenderFrame) editorRenderFrame = requestAnimationFrame(() => {
    editorRenderFrame = 0;
    renderEditor();
  });
}

function cancelDrag() {
  if (!ed?.drag) return false;
  const pointerId = ed.drag.pointerId;
  ed.drag = null;
  if (editorCanvas.hasPointerCapture(pointerId)) editorCanvas.releasePointerCapture(pointerId);
  renderEditor();
  return true;
}

function setPressed(container, selector, predicate) {
  container.querySelectorAll(selector).forEach(button => {
    const active = predicate(button);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function setEditorColor(color) {
  if (!ed || ed.saving) return;
  ed.color = color;
  editorColor.value = color;
  setPressed(editorPalette, '[data-color]', b => b.dataset.color === color.toLowerCase());
}

function selectEditorTool(tool) {
  if (!ed || ed.saving) return;
  cancelDrag();
  ed.tool = tool;
  setPressed(editorTools, '[data-tool]', b => b.dataset.tool === tool);
  if (tool === 'highlight' && ed.color.toLowerCase() === '#ef4444')
    setEditorColor('#facc15');
}

function setEditorZoom(zoom) {
  if (!ed || ed.saving) return;
  cancelDrag();
  editorCanvas.classList.toggle('actual', zoom === 'actual');
  setPressed(editorZoom, '[data-ed-zoom]', b => b.dataset.edZoom === zoom);
}

function edPushUndo() {
  ed.undo.push(JSON.stringify(ed.state));
  if (ed.undo.length > 100) ed.undo.shift();
  ed.redo = [];
}

function edUndo() {
  if (!ed || ed.saving || cancelDrag() || ed.undo.length === 0) return;
  ed.redo.push(JSON.stringify(ed.state));
  ed.state = JSON.parse(ed.undo.pop());
  renderEditor();
}

function edRedo() {
  if (!ed || ed.saving || cancelDrag() || ed.redo.length === 0) return;
  ed.undo.push(JSON.stringify(ed.state));
  ed.state = JSON.parse(ed.redo.pop());
  renderEditor();
}

// Ekran koordinatını (canvas CSS boyutuna göre) orijinal görüntü koordinatına çevirir
function edPoint(e) {
  const rect = editorCanvas.getBoundingClientRect();
  const c = ed.state.crop;
  const fm = getFrameMetrics(ed.state, ed.base);
  const x = (e.clientX - rect.left) * (editorCanvas.width / rect.width) - fm.pad + c.x;
  const y = (e.clientY - rect.top) * (editorCanvas.height / rect.height) - (fm.pad + fm.barH) + c.y;
  return {
    x: Math.max(c.x, Math.min(c.x + c.w, x)),
    y: Math.max(c.y, Math.min(c.y + c.h, y))
  };
}

async function openEditor() {
  if (!currentRecord) return;
  if (currentParts.length > 1) {
    showToast(t('errEditorMultiPart'), true);
    return;
  }
  try {
    const base = await createImageBitmap(currentParts[0].blob);
    ed = {
      base,
      state: { crop: { x: 0, y: 0, w: base.width, h: base.height }, ops: [], frame: 'none' },
      undo: [],
      redo: [],
      tool: 'pen',
      size: 1,
      color: editorColor.value,
      drag: null
    };
    selectEditorTool('pen');
    setPressed(editorSizes, '[data-size]', b => Number(b.dataset.size) === ed.size);
    setEditorColor(ed.color);
    setEditorZoom('fit');
    if (editorFrameSelect) editorFrameSelect.value = 'none';
    document.body.classList.add('editing');
    stageEl.classList.add('hidden');
    editorEl.classList.remove('hidden');
    toggleHistory(false);
    renderEditor();
    editorTools.querySelector('[data-tool=pen]').focus();
  } catch (err) {
    showToast(t('errEditorOpen'), true);
  }
}

function closeActiveTextBox() {
  if (ed && ed.textBox) {
    ed.textBox.cancel();
  }
}

function openInlineTextBox(clientX, clientY, imgX, imgY) {
  closeActiveTextBox();
  if (!ed) return;

  const ta = document.createElement('textarea');
  ta.rows = 2;
  ta.placeholder = t('placeholderInlineText');
  const left = Math.max(8, Math.min(window.innerWidth - 250, clientX));
  const top = Math.max(8, Math.min(window.innerHeight - 90, clientY));
  ta.style.cssText =
    `position:fixed;left:${left}px;top:${top}px;z-index:60;min-width:200px;max-width:340px;` +
    'padding:6px 8px;border:2px solid #2563eb;border-radius:6px;background:#ffffff;color:#0f172a;' +
    'font:600 14px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
    'box-shadow:0 8px 24px rgba(0,0,0,0.35);resize:both;outline:none;';

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    ta.removeEventListener('keydown', onKey);
    ta.removeEventListener('blur', commit);
    if (ta.parentNode) ta.remove();
    if (ed && ed.textBox && ed.textBox.el === ta) {
      ed.textBox = null;
    }
  };

  const commit = () => {
    if (closed) return;
    const val = ta.value.trim();
    const color = ed ? ed.color : '#ef4444';
    cleanup();
    if (val && ed) {
      edPushUndo();
      ed.state.ops.push({ t: 'text', x: imgX, y: imgY, text: val, color, size: ed.size });
      renderEditor();
    }
  };

  const cancel = () => {
    cleanup();
  };

  const onKey = (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      commit();
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      cancel();
    }
  };

  ta.addEventListener('keydown', onKey);
  ta.addEventListener('blur', commit);
  document.body.appendChild(ta);
  ed.textBox = { el: ta, commit, cancel };
  requestAnimationFrame(() => ta.focus());
}

function hasEditorChanges() {
  if (!ed) return false;
  const c = ed.state.crop;
  return ed.state.ops.length > 0 || ed.state.frame !== 'none' ||
    c.x !== 0 || c.y !== 0 || c.w !== ed.base.width || c.h !== ed.base.height;
}

function discardEditor() {
  if (!ed || ed.saving) return;
  cancelDrag();
  if (ed.textBox?.el.value.trim() || hasEditorChanges()) {
    if (!window.confirm(t('confirmDiscardEdit'))) return;
  }
  closeEditor();
}

function closeEditor() {
  cancelDrag();
  closeActiveTextBox();
  if (editorRenderFrame) cancelAnimationFrame(editorRenderFrame);
  editorRenderFrame = 0;
  if (ed && ed.base) ed.base.close();
  ed = null;
  document.body.classList.remove('editing');
  editorEl.classList.add('hidden');
  stageEl.classList.remove('hidden');
  editBtn.focus();
}

async function makeThumbBlob(canvas) {
  const tw = 240;
  const scale = tw / canvas.width;
  const srcH = Math.min(canvas.height, Math.round(320 / scale));
  const th = Math.max(1, Math.round(srcH * scale));
  const t = document.createElement('canvas');
  t.width = tw;
  t.height = th;
  const tctx = t.getContext('2d');
  tctx.fillStyle = '#ffffff';
  tctx.fillRect(0, 0, tw, th);
  tctx.drawImage(canvas, 0, 0, canvas.width, srcH, 0, 0, tw, th);
  return new Promise((resolve) => t.toBlob(resolve, 'image/jpeg', 0.7));
}

// Captures created before policy v1 have no record of automatic masks / editor blur.
// They are intentionally image-only for PDF exports; original restoration stays explicit.
function exportablePdfLinks(record) {
  if (record?.pdfLinkPolicy !== 1 || record.pdfLinksDisabledReason) return [];
  return Array.isArray(record.links) ? record.links : [];
}

function pdfLinksUnavailableReason(record) {
  if (!record) return 'pdfLinksNone';
  if (record.pdfLinkPolicy !== 1 || record.pdfLinksDisabledReason === 'legacy') return 'pdfLinksLegacy';
  if (record.pdfLinksDisabledReason === 'mask') return 'pdfLinksMasked';
  if (!exportablePdfLinks(record).length) return 'pdfLinksNone';
  return null;
}

function updatePdfLinkControls(record, reset = false) {
  const reason = pdfLinksUnavailableReason(record);
  pdfLinksCheck.disabled = Boolean(reason);
  if (reason || reset) pdfLinksCheck.checked = !reason;
  pdfLinksText.textContent = t(reason || 'optPdfLinks');
  pdfLinksLabel.title = t(reason ? reason + 'Hint' : 'titlePdfLinks');
}

// Geometry here uses the same base-image coordinate system as editor operations.
// Suppress the entire annotation on a partial crop / any touch of a blur region,
// not just the hidden part: a visible fragment must not carry the hidden URL.
function editedPdfLinks(record, state, fm, baseWidth) {
  const c = state.crop;
  const crop = { x1: c.x, y1: c.y, x2: c.x + c.w, y2: c.y + c.h };
  const intersects = (a, b) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
  const masks = state.ops.filter((op) => op.t === 'blur').map((op) => ({
    // Outward pixel rounding + one-pixel margin is deliberately more conservative
    // than pixelate()'s rounded integer bounds.
    x1: Math.max(crop.x1, Math.floor(op.x) - 1),
    y1: Math.max(crop.y1, Math.floor(op.y) - 1),
    x2: Math.min(crop.x2, Math.ceil(op.x + op.w) + 1),
    y2: Math.min(crop.y2, Math.ceil(op.y + op.h) + 1)
  })).filter((b) => b.x2 > b.x1 && b.y2 > b.y1);
  // A framed image has rounded lower corners; avoid annotating clipped corner pixels.
  if (fm.frame !== 'none') {
    const r = Math.round(12 * unitFor(baseWidth));
    masks.push({ x1: crop.x1, y1: crop.y2 - r, x2: crop.x1 + r, y2: crop.y2 });
    masks.push({ x1: crop.x2 - r, y1: crop.y2 - r, x2: crop.x2, y2: crop.y2 });
  }

  const kept = [];
  const hiddenUrls = new Set();
  for (const lk of exportablePdfLinks(record)) {
    if (!lk || !isPdfLinkUrl(lk.url) || ![lk.x, lk.y, lk.w, lk.h].every(Number.isFinite) ||
        lk.w < 2 || lk.h < 2) continue;
    const b = { x1: lk.x, y1: lk.y, x2: lk.x + lk.w, y2: lk.y + lk.h };
    if (!intersects(b, crop)) continue;
    const clipped = b.x1 < crop.x1 || b.y1 < crop.y1 || b.x2 > crop.x2 || b.y2 > crop.y2;
    if (clipped || masks.some((m) => intersects(b, m))) {
      // Repeated occurrences of the same hidden target must not reintroduce its URI.
      hiddenUrls.add(lk.url);
      continue;
    }
    kept.push({ x: lk.x - c.x + fm.pad, y: lk.y - c.y + fm.pad + fm.barH,
      w: lk.w, h: lk.h, url: lk.url });
  }
  return kept.filter((lk) => !hiddenUrls.has(lk.url));
}

async function applyEditor() {
  if (!ed || ed.saving) return;
  cancelDrag();
  if (ed.textBox) ed.textBox.commit();
  const c = ed.state.crop;
  if (!hasEditorChanges()) {
    closeEditor();
    return;
  }
  ed.saving = true;
  edApplyBtn.disabled = true;
  edCancelBtn.disabled = true;
  try {
    const fm = getFrameMetrics(ed.state, ed.base);
    const out = document.createElement('canvas');
    out.width = fm.outW;
    out.height = fm.outH;
    drawScene(out.getContext('2d'), ed.state, ed.base, null);

    // Tekrarlı düzenlemelerde kalite kaybı birikmesin diye iç kayıt daima kayıpsız PNG tutulur
    const blob = await new Promise((resolve) => {
      out.toBlob(resolve, 'image/png');
    });
    if (!blob) throw localError('errSaveImage');
    const thumb = await makeThumbBlob(out);

    const nextLinks = editedPdfLinks(currentRecord, ed.state, fm, ed.base.width);
    const disabledReason = currentRecord.pdfLinkPolicy !== 1
      ? 'legacy' : currentRecord.pdfLinksDisabledReason || null;

    await updateCaptureRecord(currentRecord.id, {
      blob,
      mimeType: 'image/png',
      parts: null,
      width: out.width,
      height: out.height,
      sizeBytes: blob.size,
      thumb,
      links: nextLinks,
      pdfLinkPolicy: 1,
      pdfLinksDisabledReason: disabledReason,
      // İlk düzenlemede özgün görüntü saklanır; sonraki düzenlemelerde ilk özgün korunur
      original: currentRecord.original || {
        blob: currentParts[0].blob,
        width: currentRecord.width,
        height: currentRecord.height,
        sizeBytes: currentRecord.sizeBytes,
        links: currentRecord.links || null,
        pdfLinkPolicy: currentRecord.pdfLinkPolicy || null,
        pdfLinksDisabledReason: currentRecord.pdfLinksDisabledReason || null
      },
      autoDownload: false
    });
    // Düzenlenmiş görüntüyü yeniden yükle
    window.location.reload();
  } catch (err) {
    ed.saving = false;
    edApplyBtn.disabled = false;
    edCancelBtn.disabled = false;
    showToast(localizedErrorMessage(err,'errApplyFailed'),true);
  }
}

editBtn.addEventListener('click', openEditor);

restoreBtn.addEventListener('click', async () => {
  if (!currentRecord || !currentRecord.original) return;
  if (!window.confirm(t('confirmRestore'))) {
    return;
  }
  restoreBtn.disabled = true;
  try {
    const o = currentRecord.original;
    const bmp = await createImageBitmap(o.blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close();
    const thumb = await makeThumbBlob(c);
    await updateCaptureRecord(currentRecord.id, {
      blob: o.blob,
      width: o.width,
      height: o.height,
      sizeBytes: o.sizeBytes,
      thumb,
      links: o.links !== undefined ? o.links : [],
      pdfLinkPolicy: o.pdfLinkPolicy === 1 ? 1 : null,
      pdfLinksDisabledReason: o.pdfLinkPolicy === 1 ? (o.pdfLinksDisabledReason || null) : 'legacy',
      original: null
    });
    window.location.reload();
  } catch (err) {
    restoreBtn.disabled = false;
    showToast(localizedErrorMessage(err,'errRestoreFailed'),true);
  }
});
edApplyBtn.addEventListener('click', applyEditor);
edCancelBtn.addEventListener('click', discardEditor);
edUndoBtn.addEventListener('click', edUndo);
edRedoBtn.addEventListener('click', edRedo);

editorTools.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tool]');
  if (btn) selectEditorTool(btn.dataset.tool);
});

if (editorSizes) {
  editorSizes.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-size]');
    if (!btn || !ed || ed.saving) return;
    cancelDrag();
    ed.size = Number(btn.dataset.size) || 1;
    setPressed(editorSizes, '[data-size]', b => b === btn);
  });
}

if (editorFrameSelect) {
  editorFrameSelect.addEventListener('change', () => {
    if (!ed || ed.saving) return;
    cancelDrag();
    edPushUndo();
    ed.state.frame = editorFrameSelect.value || 'none';
    renderEditor();
  });
}

editorColor.addEventListener('input', () => setEditorColor(editorColor.value));
editorPalette.addEventListener('click', e => {
  const swatch = e.target.closest('[data-color]');
  if (swatch) setEditorColor(swatch.dataset.color);
});
editorZoom.addEventListener('click', e => {
  const button = e.target.closest('[data-ed-zoom]');
  if (button) setEditorZoom(button.dataset.edZoom);
});

editorCanvas.addEventListener('pointerdown', (e) => {
  if (!ed || ed.saving || ed.drag || !e.isPrimary || e.button !== 0) return;
  if (ed.textBox) {
    ed.textBox.commit();
    return;
  }
  e.preventDefault();
  const p = edPoint(e);
  editorCanvas.setPointerCapture(e.pointerId);
  ed.drag = {
    pointerId: e.pointerId, tool: ed.tool, color: ed.color, size: ed.size,
    x1: p.x, y1: p.y, x2: p.x, y2: p.y, points: [p]
  };
  renderEditor();
});

function appendPenPoint(drag, point) {
  const last = drag.points[drag.points.length - 1];
  if (last.x !== point.x || last.y !== point.y) drag.points.push(point);
}

editorCanvas.addEventListener('pointermove', (e) => {
  if (!ed?.drag || ed.drag.pointerId !== e.pointerId) return;
  const p = edPoint(e);
  const d = ed.drag;
  d.x2 = p.x;
  d.y2 = p.y;
  if (d.tool === 'pen') {
    for (const event of e.getCoalescedEvents?.() || []) appendPenPoint(d, edPoint(event));
    appendPenPoint(d, p);
  }
  scheduleEditorRender();
});

editorCanvas.addEventListener('pointerup', (e) => {
  if (!ed?.drag || ed.drag.pointerId !== e.pointerId) return;
  const p = edPoint(e);
  const d = ed.drag;
  d.x2 = p.x;
  d.y2 = p.y;
  ed.drag = null;
  if (editorCanvas.hasPointerCapture(e.pointerId)) editorCanvas.releasePointerCapture(e.pointerId);

  const x = Math.min(d.x1, d.x2);
  const y = Math.min(d.y1, d.y2);
  const w = Math.abs(d.x2 - d.x1);
  const h = Math.abs(d.y2 - d.y1);
  const color = d.color;
  const tool = d.tool;

  if (tool === 'pen') {
    appendPenPoint(d, p);
    edPushUndo();
    ed.state.ops.push({ t: 'pen', points: d.points, color, size: d.size });
  } else if (tool === 'crop') {
    if (w >= 16 && h >= 16) {
      edPushUndo();
      ed.state.crop = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    }
  } else if (tool === 'blur') {
    if (w >= 6 && h >= 6) {
      edPushUndo();
      ed.state.ops.push({ t: 'blur', x, y, w, h });
    }
  } else if (tool === 'box') {
    if (w >= 6 && h >= 6) {
      edPushUndo();
      ed.state.ops.push({ t: 'box', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color, size: d.size });
    }
  } else if (tool === 'highlight') {
    if (w >= 6 && h >= 6) {
      edPushUndo();
      ed.state.ops.push({ t: 'highlight', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color, size: d.size });
    }
  } else if (tool === 'magnifier') {
    const r = Math.max(30 * unitFor(ed.base.width) * d.size, Math.hypot(w, h));
    edPushUndo();
    ed.state.ops.push({ t: 'magnifier', cx: d.x1, cy: d.y1, r, zoom: 2, color, size: d.size });
  } else if (tool === 'arrow') {
    if (Math.hypot(w, h) >= 10) {
      edPushUndo();
      ed.state.ops.push({ t: 'arrow', x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, color, size: d.size });
    }
  } else if (tool === 'text') {
    openInlineTextBox(e.clientX, e.clientY, d.x1, d.y1);
  } else if (tool === 'step') {
    const n = ed.state.ops.filter((o) => o.t === 'step').length + 1;
    edPushUndo();
    ed.state.ops.push({ t: 'step', x: d.x1, y: d.y1, n, color, size: d.size });
  }
  renderEditor();
});

function cancelMatchingPointer(e) {
  if (ed?.drag && ed.drag.pointerId === e.pointerId) cancelDrag();
}
editorCanvas.addEventListener('pointercancel', cancelMatchingPointer);
editorCanvas.addEventListener('lostpointercapture', cancelMatchingPointer);

window.addEventListener('keydown', (e) => {
  if (!ed || ed.saving) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.target instanceof HTMLElement && (e.target.matches('input, textarea, select') || e.target.isContentEditable)) return;
  if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    edUndo();
  } else if (mod && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
    e.preventDefault();
    edRedo();
  } else if (!mod && !e.altKey && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    selectEditorTool('pen');
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (!cancelDrag()) discardEditor();
  }
});

// ---- Açılış ----
function showEmpty(text) {
  previewStack.classList.add('hidden');
  emptyState.classList.remove('hidden');
  if (text) emptyState.textContent = text;
}

function updateRecordLanguage() {
  const record = currentRecord;
  updatePdfLinkControls(record);
  if (!record) {
    pageTitleEl.textContent = t('imageNotFound');
    return;
  }
  document.title = `${record.title} — FullSnap`;
  pageTitleEl.textContent = record.title;
  const displayFormat = record.outputFormat === 'pdf-single'
    ? t('viewerPdfSingle')
    : record.outputFormat === 'pdf'
    ? t('viewerPdfA4')
    : record.ext.toUpperCase();
  const partInfo = currentParts.length > 1 ? t('metaPartInfo', [String(currentParts.length)]) : '';
  metaInfoEl.textContent = `${record.width} × ${record.height} px • ${formatBytes(record.sizeBytes)} • ${displayFormat}${partInfo}${record.original ? t('metaEdited') : ''}`;
  const images = previewStack.querySelectorAll('img.preview-img');
  images.forEach((img, i) => { if (i > 0) img.alt = t('imagePartAlt',[String(i+1)]); });
  if (record.partial) warningBanner.textContent = t('viewerWarningPartial');
  else if (record.truncated) warningBanner.textContent = t('viewerWarningTruncated');
}
onLanguageChange(() => {
  if (!currentRecord && emptyState.classList.contains('hidden')) return;
  updateRecordLanguage();
  if (!historyPanel.classList.contains('hidden')) renderHistory();
  toastEl.classList.add('hidden');
  const inlineText = ed?.textBox?.el;
  if (inlineText) inlineText.placeholder = t('placeholderInlineText');
});
async function init() {
  await languageReady;
  pageTitleEl.removeAttribute('data-i18n');
  updatePdfLinkControls(null, true);
  try {
    const prefs = await chrome.storage.local.get(['pdfStamp']);
    if (typeof prefs.pdfStamp === 'boolean') pdfStampCheck.checked = prefs.pdfStamp;
  } catch (_) {
    // Ayar okunamazsa kapalı kalır
  }

  const params = new URLSearchParams(window.location.search);
  let id = params.get('id');

  // Adres çubuğundan veya popup'tan id'siz açıldıysa en son yakalamayı göster
  if (!id) {
    try {
      const items = await listCaptureRecords();
      if (items.length > 0) {
        id = items[0].id;
        toggleHistory(true);
      }
    } catch (_) {
      // Liste okunamazsa aşağıda boş durum gösterilir
    }
  }

  if (!id) {
    showEmpty();
    pageTitleEl.textContent = t('imageNotFound');
    return;
  }

  try {
    const record = await getCaptureRecord(id);
    if (!record || !record.blob) {
      showEmpty();
      pageTitleEl.textContent = t('imageNotFound');
      return;
    }

    currentRecord = record;
    updatePdfLinkControls(record, true);
    currentParts = getParts(record);
    if (typeof record.pdfStamp === 'boolean') pdfStampCheck.checked = record.pdfStamp;
    if (!historyPanel.classList.contains('hidden')) renderHistory();

    // Parçaları alt alta, aralarında boşluk olmadan göster
    currentParts.forEach((part, i) => {
      const url = URL.createObjectURL(part.blob);
      currentObjectUrls.push(url);
      let img = previewImage;
      if (i > 0) {
        img = document.createElement('img');
        img.className = 'preview-img fit';
        img.alt = t('imagePartAlt',[String(i+1)]);
        previewStack.appendChild(img);
      }
      img.src = url;
    });

    updateRecordLanguage();
    if (record.original) restoreBtn.classList.remove('hidden');

    if (record.partial) {
      warningBanner.textContent = t('viewerWarningPartial');
      warningBanner.classList.remove('hidden');
    } else if (record.truncated) {
      warningBanner.textContent = t('viewerWarningTruncated');
      warningBanner.classList.remove('hidden');
    }

    if (params.get('autocopy') === '1') {
      copyBtn.click();
    } else if (record.autoDownload) {
      // Sayfa yenilenirse (F5) dosya tekrar inmesin: bayrağı hemen kapat
      try {
        await updateCaptureRecord(record.id, { autoDownload: false });
      } catch (_) {
        // Güncellenemezse yine de indirmeye devam et
      }
      if (record.outputFormat === 'pdf') {
        await exportPdf('a4');
      } else if (record.outputFormat === 'pdf-single') {
        await exportPdf('single');
      } else {
        await downloadImage(currentParts[0].blob.type, record.ext, record.filename);
      }
    }
  } catch (err) {
    showEmpty(localizedErrorMessage(err,'errLoadImage'));
  }
}

window.addEventListener('beforeunload', () => {
  currentObjectUrls.forEach((u) => URL.revokeObjectURL(u));
});

init();
