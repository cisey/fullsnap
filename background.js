importScripts('db.js', 'i18n.js');

const CAPTURE_MIN_INTERVAL_MS = 560; // Chrome MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND (2/sn) koruması
const PART_MAX_HEIGHT = 30000;       // Tek bir görüntü parçasının en büyük yüksekliği (tarayıcı sınırı 32.767 px)
const PART_MAX_AREA = 150000000;     // Tek parça için en büyük piksel alanı (canvas alan sınırının altında kalmak için)
const MAX_TOTAL_PX = 160000;         // Toplam yakalanacak en büyük yükseklik (bellek koruması)

let isCapturing = false;
let isQuickCopying = false;
let cancelRequested = false;
let finishRequested = false; // "Burada bitir ve kaydet": o ana kadar yakalananı kaydet
let loopActive = false;      // Kaydırarak yakalama döngüsü çalışıyor mu
let currentMode = '';
let lastPercent = 0;
let lastStatusKey = '';
let lastStatusSubs;
const globalLastCaptureTime = { value: 0 };
const sleepAborters = new Set();
const sleepWakers = new Set();

class CaptureCancelledError extends Error {
  constructor() {
    super(t('errCancelledByUser'));
    this.localizedKey = 'errCancelledByUser';
    this.code = 'CANCELLED';
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!['GET_STATUS','CANCEL_CAPTURE','FINISH_CAPTURE','QUICK_COPY_VISIBLE','START_CAPTURE'].includes(message?.type)) return false;
  languageReady.then(() => handleRuntimeMessage(message,sender,sendResponse)).catch(() => sendResponse(errorResponse(null,'errUnexpected')));
  return true;
});
function errorResponse(err, fallbackKey) {
  if (err && !err.localizedKey) console.warn(err);
  const errorKey = err?.localizedKey || fallbackKey;
  const errorSubs = err?.localizedSubs;
  return {ok:false, error:t(errorKey,errorSubs), errorKey, errorSubs};
}
function handleRuntimeMessage(message, sender, sendResponse) {
  if (message.type === 'GET_STATUS') {
    sendResponse({
      isCapturing,
      mode: currentMode,
      percent: lastPercent,
      statusText: lastStatusKey ? t(lastStatusKey,lastStatusSubs) : '',
      canFinish: loopActive
    });
    return false;
  }

  if (message.type === 'CANCEL_CAPTURE') {
    if (!isCapturing) {
      sendResponse(errorResponse(null, 'errNoActiveCapture'));
      return false;
    }
    cancelRequested = true;
    for (const abort of sleepAborters) {
      abort();
    }
    sleepAborters.clear();
    chrome.action.setBadgeText({ text: '×' });
    chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'FINISH_CAPTURE') {
    if (!isCapturing || !loopActive) {
      sendResponse(errorResponse(null, 'errCannotFinish'));
      return false;
    }
    finishRequested = true;
    // Bekleme (hız sınırı) süreleri varsa hemen uyandır
    for (const wake of Array.from(sleepWakers)) {
      wake();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'QUICK_COPY_VISIBLE') {
    if (isCapturing) {
      sendResponse(errorResponse(null, 'errAlreadyCapturing'));
      return false;
    }
    captureVisibleDataUrl(message.options || {})
      .then((res) => sendResponse({ ok: true, ...res }))
      .catch((err) => sendResponse(errorResponse(err, 'errCaptureVisibleFailed')));
    return true;
  }

  if (message.type === 'START_CAPTURE') {
    if (isCapturing) {
      sendResponse(errorResponse(null, 'errAlreadyCapturing'));
      return false;
    }

    handleCapture(message.options)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((err) => {
        if (err && err.code === 'CANCELLED') {
          sendResponse({ ok: false, cancelled: true, error: err.message });
        } else {
          sendResponse(errorResponse(err, 'errCaptureGeneric'));
        }
      });

    return true; // Asenkron yanıt
  }
}

// ---- Sağ tık menüsü ----
const MENU_ITEMS = [
  { id: 'ts-full', titleKey: 'menuFull', mode: 'full' },
  { id: 'ts-visible', titleKey: 'menuVisible', mode: 'visible' },
  { id: 'ts-region', titleKey: 'menuRegion', mode: 'region' },
  { id: 'ts-element', titleKey: 'menuElement', mode: 'element' },
  { id: 'ts-copy-visible', titleKey: 'menuCopyVisible', mode: 'copy-visible' }
];
const DEFAULT_PREFS = {
  format: 'png', quality: 92, hideFixed: true, hideBanners: false, maskSensitive: false, autoDownload: true, waitLazy: false, pdfStamp: false, delay: 0, filenamePattern: 'title-date'
};
const MENU_FORMATS = ['png', 'jpeg', 'webp', 'pdf', 'pdf-single'];

let menuQueue = Promise.resolve();
function createContextMenus() {
  menuQueue = menuQueue.catch(() => {}).then(async () => {
    await languageReady;
    await new Promise(resolve => chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      resolve();
    }));
    const ignoreError = () => void chrome.runtime.lastError;
    chrome.contextMenus.create({ id: 'ts-root', title: 'FullSnap', contexts: ['all'] }, ignoreError);
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create({ id:item.id, parentId:'ts-root', title:t(item.titleKey), contexts:['all'] }, ignoreError);
    }
    await chrome.action.setTitle({title:t('actionTitle')});
  });
  return menuQueue;
}
chrome.runtime.onInstalled.addListener(createContextMenus);
chrome.runtime.onStartup.addListener(createContextMenus);
onLanguageChange(() => { createContextMenus().catch(console.warn); });

// Popup kapalıyken durumu eklenti simgesinde kısaca göster (örn. "!" = bu sayfa yakalanamıyor)
function flashBadge(text, color) {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  setTimeout(() => {
    if (!isCapturing) chrome.action.setBadgeText({ text: '' });
  }, 3000);
}

// Sağ tık menüsünden yakalama: popup'ta en son kaydedilen ayarlar kullanılır
async function captureFromMenu(menuItemId, targetTab) {
  await languageReady;
  const item = MENU_ITEMS.find((m) => m.id === menuItemId);
  if (!item) return;
  if (isCapturing) {
    flashBadge('!', '#f59e0b');
    return;
  }

  let stored = {};
  try {
    stored = await chrome.storage.local.get(Object.keys(DEFAULT_PREFS));
  } catch (_) {
    // Okunamazsa varsayılan ayarlar kullanılır
  }
  const prefs = { ...DEFAULT_PREFS, ...stored };
  const format = MENU_FORMATS.includes(prefs.format) ? prefs.format : 'png';
  const quality = Math.min(100, Math.max(50, Number(prefs.quality) || 92)) / 100;
  const delaySec = [0, 3, 5].includes(Number(prefs.delay)) ? Number(prefs.delay) : 0;

  // Sağ tık menüsü kapansın, ekran görüntüsüne girmesin
  if (item.mode !== 'region' && item.mode !== 'element') {
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  if (item.mode === 'copy-visible') {
    try {
      const { dataUrl, tab, width, height } = await captureVisibleDataUrl({
        hideBanners: Boolean(prefs.hideBanners),
        maskSensitive: Boolean(prefs.maskSensitive),
        targetTab
      });
      const [{ result: copied }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [dataUrl],
        func: async (url) => {
          try {
            const res = await fetch(url);
            const blob = await res.blob();
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            return true;
          } catch (_) {
            return false;
          }
        }
      });
      if (copied) {
        flashBadge('✓', '#10b981');
      } else {
        // Yedek: sayfa clipboard izni reddedildiyse önizleme sekmesini autocopy=1 ile aç
        const blob = await dataUrlToBlob(dataUrl);
        const id = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const filename = buildSafeFilename(tab, 'png', prefs.filenamePattern || 'title-date');
        await saveCaptureRecord({
          id,
          blob,
          mimeType: 'image/png',
          ext: 'png',
          quality: 0.92,
          thumb: null,
          outputFormat: 'png',
          filename,
          title: tab.title || t('untitledPage'),
          url: tab.url || '',
          width,
          height,
          sizeBytes: blob.size,
          createdAt: Date.now(),
          pdfStamp: false,
          autoDownload: false,
          truncated: false,
          partial: false
        });
        await pruneOldCaptures(10);
        await chrome.tabs.create({ url: chrome.runtime.getURL(`viewer.html?id=${encodeURIComponent(id)}&autocopy=1`) });
      }
    } catch (_) {
      flashBadge('!', '#dc2626');
    }
    return;
  }

  try {
    await handleCapture({
      mode: item.mode,
      format,
      quality,
      hideFixed: prefs.hideFixed !== false,
      hideBanners: Boolean(prefs.hideBanners),
      maskSensitive: Boolean(prefs.maskSensitive),
      autoDownload: prefs.autoDownload !== false,
      waitLazy: Boolean(prefs.waitLazy),
      pdfStamp: Boolean(prefs.pdfStamp),
      delaySec,
      filenamePattern: prefs.filenamePattern || 'title-date',
      targetTab
    });
  } catch (err) {
    if (err && err.code === 'CANCELLED') return;
    flashBadge('!', '#dc2626');
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  captureFromMenu(info.menuItemId, tab);
});

function throwIfCancelled() {
  if (cancelRequested) {
    throw new CaptureCancelledError();
  }
}

function sleepAbortable(ms) {
  return new Promise((resolve, reject) => {
    if (cancelRequested) {
      reject(new CaptureCancelledError());
      return;
    }
    if (finishRequested) {
      resolve();
      return;
    }
    const cleanup = () => {
      sleepAborters.delete(abort);
      sleepWakers.delete(wake);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new CaptureCancelledError());
    };

    // "Burada bitir" istenirse beklemeyi erken bitir (iptal değil)
    const wake = () => {
      clearTimeout(timer);
      cleanup();
      resolve();
    };

    sleepAborters.add(abort);
    sleepWakers.add(wake);
  });
}

function sendProgress(percent, key, subs) {
  lastPercent = percent;
  lastStatusKey = key;
  lastStatusSubs = subs;
  const statusText = t(key, subs);
  const badgeText = percent >= 100 ? '✓' : `${percent}%`;
  chrome.action.setBadgeText({ text: badgeText });
  chrome.action.setBadgeBackgroundColor({ color: percent >= 100 ? '#10b981' : '#2563eb' });
  chrome.runtime.sendMessage({
    type: 'CAPTURE_PROGRESS',
    percent,
    statusText,
    canFinish: loopActive
  }).catch(() => {
    // Popup kapalıysa hata verme
  });
}

function notifyCancelled() {
  chrome.runtime.sendMessage({
    type: 'CAPTURE_CANCELLED'
  }).catch(() => {});
}

function clearBadgeSoon(delayMs = 2000) {
  setTimeout(() => {
    if (!isCapturing) {
      chrome.action.setBadgeText({ text: '' });
    }
  }, delayMs);
}

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

function buildSafeFilename(tab, ext, pattern = 'title-date') {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0')
  ].join('');

  if (pattern === 'date') {
    return `fullsnap-${stamp}.${ext}`;
  }

  const sanitize = (str, fallback) => (str || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '') || fallback;

  if (pattern === 'domain-date') {
    let host = 'sayfa';
    try {
      host = new URL(tab && tab.url ? tab.url : '').hostname.replace(/^www\./, '') || 'sayfa';
    } catch (_) {}
    return `${sanitize(host, 'sayfa')}-${stamp}.${ext}`;
  }

  const title = tab && typeof tab === 'object' ? tab.title : tab;
  return `${sanitize(title, 'ekran-goruntusu')}-${stamp}.${ext}`;
}

function watchCaptureTab(tab) {
  let invalidated = false;
  const onActivated = ({ windowId, tabId }) => {
    if (windowId === tab.windowId && tabId !== tab.id) invalidated = true;
  };
  const onUpdated = (tabId, change) => {
    if (tabId === tab.id && (change.status === 'loading' || change.url !== undefined)) {
      invalidated = true;
    }
  };
  const onRemoved = (tabId) => {
    if (tabId === tab.id) invalidated = true;
  };
  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  chrome.tabs.onRemoved.addListener(onRemoved);
  return {
    async check() {
      const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
      if (invalidated || active?.id !== tab.id) throw localError('errCaptureTabChanged');
    },
    close() {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
    }
  };
}

async function captureVisibleDataUrl(options = {}) {
  const { hideBanners = false, maskSensitive = false, targetTab = null } = options;
  if (isCapturing || isQuickCopying) throw localError('errAlreadyCapturing');
  isQuickCopying = true;
  let tab;
  let target;
  try {
    tab = targetTab?.id ? targetTab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab?.id) throw localError('errNoActiveTab');
    if (isRestrictedUrl(tab.url)) throw localError('errRestrictedUrl');
    target = watchCaptureTab(tab);
    await target.check();
    if (hideBanners) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: hideCookieBannersInPage }).catch(() => {});
    }
    const blob = await captureFrame(tab, target, globalLastCaptureTime, maskSensitive);
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    bitmap.close();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    await target.check();
    return { dataUrl: 'data:image/png;base64,' + btoa(bin), tab, width, height };
  } finally {
    target?.close();
    if (target && hideBanners) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          if (Array.isArray(window.__tsHiddenBanners)) {
            for (const item of window.__tsHiddenBanners) {
              if (item.el) item.el.style.visibility = item.prevVisibility || '';
            }
            delete window.__tsHiddenBanners;
          }
        }
      }).catch(() => {});
    }
    isQuickCopying = false;
  }
}

async function readSensitiveFields(tabId) {
  try {
    const [{ result: data }] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [false, true],
      func: collectPageElementsInPage
    });
    if (!Array.isArray(data?.sensitive) || !(data.viewportWidth > 0 && data.viewportHeight > 0)) {
      throw new Error('Invalid sensitive field coordinates');
    }
    return data;
  } catch (err) {
    throw localError('errCaptureMaskFailed');
  }
}

async function captureFrame(tab, target, lastCaptureTimeRef, maskSensitive, stopOnFinish = false) {
  throwIfCancelled();
  if (stopOnFinish && finishRequested) return null;
  const elapsed = Date.now() - lastCaptureTimeRef.value;
  if (elapsed < CAPTURE_MIN_INTERVAL_MS) {
    await sleepAbortable(CAPTURE_MIN_INTERVAL_MS - elapsed);
  }
  const before = maskSensitive ? await readSensitiveFields(tab.id) : null;
  await target.check();
  throwIfCancelled();
  if (stopOnFinish && finishRequested) return null;

  let dataUrl;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } finally {
    lastCaptureTimeRef.value = Date.now();
    await target.check();
  }
  throwIfCancelled();

  const blob = await dataUrlToBlob(dataUrl);
  if (!maskSensitive) return blob;

  try {
    const after = await readSensitiveFields(tab.id);
    if (before.viewportWidth !== after.viewportWidth || before.viewportHeight !== after.viewportHeight) {
      throw new Error('Viewport changed during capture');
    }
    const rects = new Map();
    for (const { left, top, width, height } of [...before.sensitive, ...after.sensitive]) {
      rects.set([left, top, width, height].join(','), { left, top, width, height });
    }
    if (rects.size === 0) return blob;
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const scaleX = canvas.width / before.viewportWidth;
      const scaleY = canvas.height / before.viewportHeight;
      maskCanvasRects(canvas, Array.from(rects.values(), (rect) => ({
        x: rect.left * scaleX,
        y: rect.top * scaleY,
        w: rect.width * scaleX,
        h: rect.height * scaleY
      })));
      return await canvas.convertToBlob({ type: 'image/png' });
    } finally {
      bitmap.close();
    }
  } catch (err) {
    throw localError('errCaptureMaskFailed');
  } finally {
    await target.check();
    throwIfCancelled();
  }
}

async function dataUrlToBlob(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}

// ---- Görüntü tabanlı hizalama yardımcıları ----
const GRAY_COL_STEP = 4;

// Karenin kaydırılan içerik şeridini küçültülmüş gri tonlamaya çevirir
function extractGrayStrip(bitmap, srcY, srcH) {
  const w = bitmap.width;
  const canvas = new OffscreenCanvas(w, srcH);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, srcY, w, srcH, 0, 0, w, srcH);
  const { data } = ctx.getImageData(0, 0, w, srcH);
  const gw = Math.floor(w / GRAY_COL_STEP);
  const gray = new Uint8Array(gw * srcH);
  for (let y = 0; y < srcH; y++) {
    const rowIn = y * w * 4;
    const rowOut = y * gw;
    for (let x = 0; x < gw; x++) {
      const p = rowIn + x * GRAY_COL_STEP * 4;
      gray[rowOut + x] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
  }
  return { gray, gw, h: srcH };
}

// cur karesinin üst satırları, prev karesinin kaç piksel aşağısında bulunuyor?
// "expected" kaydırma bilgisinden gelen tahmindir; asıl değer görüntüden bulunur.
function findVerticalShift(prev, cur, expected) {
  const { gw, h } = prev;
  const overlap = h - expected;
  if (expected <= 0 || overlap < 60) return Math.max(0, expected);

  const range = Math.round(overlap * 0.4);
  const rows = Math.min(overlap - range, 240);
  if (rows < 24) return expected;

  const sMin = Math.max(1, expected - range);
  const sMax = Math.min(h - rows, expected + range);
  let bestShift = expected;
  let bestCost = Infinity;
  let bestMad = Infinity;

  for (let s = sMin; s <= sMax; s++) {
    const penalty = Math.abs(s - expected) * 0.01; // belirsiz (boş) bölgelerde tahmine yakın olanı seç
    const limit = (bestCost - penalty) * rows * gw;
    let sum = 0;
    for (let r = 0; r < rows; r++) {
      const a = r * gw;
      const b = (r + s) * gw;
      for (let x = 0; x < gw; x++) {
        const d = cur.gray[a + x] - prev.gray[b + x];
        sum += d < 0 ? -d : d;
      }
      if (sum > limit) break;
    }
    const mad = sum / (rows * gw);
    const cost = mad + penalty;
    if (cost < bestCost) {
      bestCost = cost;
      bestMad = mad;
      bestShift = s;
    }
  }

  // Güvenilir eşleşme bulunamadıysa kaydırma bilgisine güven
  return bestMad > 25 ? expected : bestShift;
}

// Chrome'un saniyede 2 yakalama sınırı için, kaydırmadan ÖNCE bekle
async function waitForCaptureSlot(lastCaptureTimeRef) {
  throwIfCancelled();
  const elapsed = Date.now() - lastCaptureTimeRef.value;
  if (elapsed < CAPTURE_MIN_INTERVAL_MS) {
    await sleepAbortable(CAPTURE_MIN_INTERVAL_MS - elapsed);
  }
}

// Sayfanın üstüne yarı saydam bir katman koyar; kullanıcı sürükleyerek bir alan seçer.
// Fare ekran kenarlarına yaklaşınca sayfayı otomatik kaydırır; belge koordinatı döndürür.
function pickRegionInPage(hintText) {
  return new Promise((resolve) => {
    const old = document.getElementById('__ts_region_overlay');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = '__ts_region_overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:rgba(15,23,42,0.35);user-select:none;-webkit-user-select:none;touch-action:none;';

    const hint = document.createElement('div');
    hint.textContent = hintText || '';
    hint.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);padding:8px 14px;border-radius:8px;background:#0f172a;color:#f8fafc;font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);pointer-events:none;white-space:nowrap;';

    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;display:none;border:2px solid #2563eb;box-shadow:0 0 0 100000px rgba(15,23,42,0.45);pointer-events:none;';

    overlay.appendChild(hint);
    overlay.appendChild(box);
    document.documentElement.appendChild(overlay);

    let startDocX = 0;
    let startDocY = 0;
    let lastClientX = 0;
    let lastClientY = 0;
    let docRect = null;
    let dragging = false;
    let rafId = 0;

    function cleanup(result) {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('__ts_abort_picker', onAbort);
      overlay.remove();
      resolve(result);
    }

    function onAbort() {
      cleanup(null);
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(null);
      }
    }

    function updateBox(clientX, clientY) {
      const curDocX = clientX + window.scrollX;
      const curDocY = clientY + window.scrollY;
      const left = Math.max(0, Math.min(startDocX, curDocX));
      const top = Math.max(0, Math.min(startDocY, curDocY));
      const right = Math.max(startDocX, curDocX);
      const bottom = Math.max(startDocY, curDocY);
      docRect = { docX: left, docY: top, w: right - left, h: bottom - top };

      const visLeft = left - window.scrollX;
      const visTop = top - window.scrollY;
      box.style.display = 'block';
      box.style.left = `${visLeft}px`;
      box.style.top = `${visTop}px`;
      box.style.width = `${docRect.w}px`;
      box.style.height = `${docRect.h}px`;
      overlay.style.background = 'transparent';
      hint.style.display = 'none';
    }

    function autoScrollLoop() {
      if (!dragging) {
        rafId = 0;
        return;
      }
      const vh = window.innerHeight;
      let dy = 0;
      if (lastClientY > vh - 45) {
        dy = Math.min(28, Math.ceil((lastClientY - (vh - 45)) * 0.6));
      } else if (lastClientY < 45) {
        dy = -Math.min(28, Math.ceil((45 - lastClientY) * 0.6));
      }
      if (dy !== 0) {
        const before = window.scrollY;
        window.scrollBy(0, dy);
        if (window.scrollY !== before) {
          updateBox(lastClientX, lastClientY);
        }
      }
      rafId = requestAnimationFrame(autoScrollLoop);
    }

    overlay.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      startDocX = e.clientX + window.scrollX;
      startDocY = e.clientY + window.scrollY;
      overlay.setPointerCapture(e.pointerId);
      updateBox(e.clientX, e.clientY);
      if (!rafId) rafId = requestAnimationFrame(autoScrollLoop);
    });

    overlay.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      lastClientX = e.clientX;
      lastClientY = e.clientY;
      updateBox(e.clientX, e.clientY);
    });

    overlay.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      updateBox(e.clientX, e.clientY);
      if (docRect && docRect.w >= 8 && docRect.h >= 8) {
        cleanup({
          ...docRect,
          scrollX: window.scrollX,
          scrollY: window.scrollY,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        });
      } else {
        docRect = null;
        box.style.display = 'none';
        overlay.style.background = 'rgba(15,23,42,0.35)';
        hint.style.display = 'block';
      }
    });

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('__ts_abort_picker', onAbort, { once: true });
  });
}

// Sayfa içindeki HTML öğelerini vurgular; tıklanan öğenin belge koordinatlarını döndürür.
function pickElementInPage(hintText) {
  return new Promise((resolve) => {
    const old = document.getElementById('__ts_element_overlay');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = '__ts_element_overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';

    const hint = document.createElement('div');
    hint.textContent = hintText || '';
    hint.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);padding:8px 14px;border-radius:8px;background:#0f172a;color:#f8fafc;font:600 13px -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);pointer-events:none;white-space:nowrap;';

    const highlight = document.createElement('div');
    highlight.style.cssText = 'position:fixed;display:none;border:2px solid #2563eb;background:rgba(37,99,235,0.14);border-radius:3px;pointer-events:none;transition:all 0.05s ease;';

    overlay.appendChild(highlight);
    overlay.appendChild(hint);
    document.documentElement.appendChild(overlay);

    let currentEl = null;
    let childStack = [];

    function updateHighlight(el) {
      if (!el || el === document.documentElement) {
        highlight.style.display = 'none';
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) {
        highlight.style.display = 'none';
        return;
      }
      highlight.style.display = 'block';
      highlight.style.left = `${r.left}px`;
      highlight.style.top = `${r.top}px`;
      highlight.style.width = `${r.width}px`;
      highlight.style.height = `${r.height}px`;
    }

    function cleanup(result) {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('pointerdown', onBlock, true);
      document.removeEventListener('mousedown', onBlock, true);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('__ts_abort_picker', onAbort);
      overlay.remove();
      resolve(result);
    }

    function onAbort() {
      cleanup(null);
    }

    function onMove(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (el && el !== currentEl && !overlay.contains(el)) {
        currentEl = el;
        childStack = [];
        updateHighlight(currentEl);
      }
    }

    function onBlock(e) {
      e.preventDefault();
      e.stopPropagation();
    }

    function onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      const target = currentEl || document.elementFromPoint(e.clientX, e.clientY);
      if (!target || target === document.documentElement) {
        cleanup(null);
        return;
      }
      const r = target.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) {
        cleanup(null);
        return;
      }
      cleanup({
        docX: r.left + window.scrollX,
        docY: r.top + window.scrollY,
        w: r.width,
        h: r.height,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight
      });
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cleanup(null);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (currentEl && currentEl.parentElement && currentEl.parentElement !== document.documentElement) {
          childStack.push(currentEl);
          currentEl = currentEl.parentElement;
          updateHighlight(currentEl);
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (childStack.length > 0) {
          currentEl = childStack.pop();
          updateHighlight(currentEl);
        } else if (currentEl && currentEl.firstElementChild) {
          currentEl = currentEl.firstElementChild;
          updateHighlight(currentEl);
        }
      }
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('pointerdown', onBlock, true);
    document.addEventListener('mousedown', onBlock, true);
    document.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('__ts_abort_picker', onAbort, { once: true });
  });
}

// Seçim sürerken servis çalışanı uykuya dalmasın; iptal veya sekme kapanması/yenilenmesi kilitlemesin
async function runPagePicker(tabId, pickerFunc, overlayId, hintText) {
  const keepAlive = setInterval(() => {
    chrome.runtime.getPlatformInfo().catch(() => {});
  }, 20000);

  let abortFn = null;
  let onRemoved = null;
  let onUpdated = null;

  const cancelPromise = new Promise((_, reject) => {
    let settled = false;
    const cancelWithError = (removeOverlay) => {
      if (settled) return;
      settled = true;
      if (removeOverlay) {
        chrome.scripting.executeScript({
          target: { tabId },
          args: [overlayId],
          func: (id) => {
            window.dispatchEvent(new CustomEvent('__ts_abort_picker'));
            const el = document.getElementById(id);
            if (el) el.remove();
          }
        }).catch(() => {});
      }
      reject(new CaptureCancelledError());
    };

    abortFn = () => cancelWithError(true);
    sleepAborters.add(abortFn);

    onRemoved = (removedTabId) => {
      if (removedTabId === tabId) cancelWithError(false);
    };
    onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'loading') {
        cancelWithError(false);
      }
    };

    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });

  const scriptPromise = chrome.scripting.executeScript({
    target: { tabId },
    args: [hintText],
    func: pickerFunc
  }).then(([{ result }]) => result || null);
  scriptPromise.catch(() => {});

  try {
    return await Promise.race([scriptPromise, cancelPromise]);
  } finally {
    clearInterval(keepAlive);
    if (abortFn) sleepAborters.delete(abortFn);
    if (onRemoved) chrome.tabs.onRemoved.removeListener(onRemoved);
    if (onUpdated) chrome.tabs.onUpdated.removeListener(onUpdated);
  }
}

// Sayfa içindeki görünür linkleri ve/veya hassas form alanlarını ekran koordinatında toplar
function collectPageElementsInPage(collectLinks, collectSensitive, maxLinks = 500) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const links = [];
  const sensitive = [];

  function isVisible(el, rect, minSize = 4) {
    if (rect.width < minSize || rect.height < minSize) return false;
    const st = window.getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) {
      return false;
    }
    return true;
  }

  if (collectLinks) {
    const anchors = document.querySelectorAll('a[href]');
    for (const a of anchors) {
      if (links.length >= maxLinks) break;
      const href = a.href || '';
      if (!/^(https?:|mailto:)/i.test(href)) continue;
      const rect = a.getBoundingClientRect();
      if (!isVisible(a, rect)) continue;
      links.push({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        url: href
      });
    }
  }

  if (collectSensitive) {
    const inputs = document.querySelectorAll(
      'input[type="password"], input[type="email"], input[type="tel"], input[autocomplete*="cc-"]'
    );
    for (const inp of inputs) {
      const rect = inp.getBoundingClientRect();
      if (!isVisible(inp, rect, 1) || rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) continue;
      sensitive.push({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      });
    }
  }

  return {
    links,
    sensitive,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    viewportWidth: vw,
    viewportHeight: vh
  };
}

// Yaygın çerez / onay bannerlarını geçici olarak gizler; finally bloğunda geri açılır
function hideCookieBannersInPage() {
  const selectors = [
    '#onetrust-consent-sdk',
    '#CybotCookiebotDialog',
    '.cc-window',
    '#didomi-host',
    '[id*="cookie" i]',
    '[class*="cookie-banner" i]',
    '[class*="cookie-consent" i]',
    '[aria-label*="cookie" i]',
    '[aria-label*="çerez" i]'
  ].join(',');

  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const hidden = window.__tsHiddenBanners || [];
  const candidates = document.querySelectorAll(selectors);
  const toHide = [];

  for (const el of candidates) {
    const st = window.getComputedStyle(el);
    if (st.visibility === 'hidden' || st.display === 'none') continue;
    if (st.position !== 'fixed' && st.position !== 'sticky') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    // Güvenlik sınırı: yüksekliği ekranın %60'ından küçük sabit öğeler veya tam ekran karartma backdrop'ları
    const isBackdrop = parseFloat(st.backgroundColor?.split(',')[3] || '1') < 0.9 && rect.width >= vw * 0.9 && rect.height >= vh * 0.9;
    if (rect.height < vh * 0.6 || isBackdrop) {
      toHide.push({ el, prevVisibility: el.style.visibility });
    }
  }

  for (const item of toHide) {
    item.el.style.setProperty('visibility', 'hidden', 'important');
    hidden.push(item);
  }
  window.__tsHiddenBanners = hidden;
}

// OffscreenCanvas üzerinde verilen görüntü pikseli dikdörtgenlerini 12px bloklarla pikselleştirir
function maskCanvasRects(canvas, rects) {
  if (!rects || rects.length === 0) return;
  const ctx = canvas.getContext('2d');
  const block = 12;
  for (const r of rects) {
    const rx = Math.max(0, Math.floor(r.x));
    const ry = Math.max(0, Math.floor(r.y));
    const rw = Math.min(canvas.width, Math.ceil(r.x + r.w)) - rx;
    const rh = Math.min(canvas.height, Math.ceil(r.y + r.h)) - ry;
    if (rw < 1 || rh < 1) continue;
    const sw = Math.max(1, Math.ceil(rw / block));
    const sh = Math.max(1, Math.ceil(rh / block));
    const tmp = new OffscreenCanvas(sw, sh);
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(canvas, rx, ry, rw, rh, 0, 0, sw, sh);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, sw, sh, rx, ry, rw, rh);
    ctx.restore();
  }
}

async function captureDocumentRect(tab, rect, opts) {
  const { hideFixed, maskSensitive, lastCaptureTimeRef, target } = opts;
  const fitsViewport =
    rect.docX >= rect.scrollX &&
    rect.docY >= rect.scrollY &&
    rect.docX + rect.w <= rect.scrollX + rect.viewportWidth &&
    rect.docY + rect.h <= rect.scrollY + rect.viewportHeight;

  if (fitsViewport) {
    await sleepAbortable(150);
    const blob = await captureFrame(tab, target, lastCaptureTimeRef, maskSensitive);
    const bitmap = await createImageBitmap(blob);
    throwIfCancelled();

    const scaleX = bitmap.width / rect.viewportWidth;
    const scaleY = bitmap.height / rect.viewportHeight;
    const sx = Math.max(0, Math.round((rect.docX - rect.scrollX) * scaleX));
    const sy = Math.max(0, Math.round((rect.docY - rect.scrollY) * scaleY));
    const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(rect.w * scaleX)));
    const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(rect.h * scaleY)));

    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
    bitmap.close();

    let pageData = null;
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [!maskSensitive, false],
        func: collectPageElementsInPage
      });
      pageData = result;
    } catch (_) {}

    const links = [];
    if (pageData && Array.isArray(pageData.links)) {
      for (const lk of pageData.links) {
        const lx = (lk.left + pageData.scrollX - rect.docX) * scaleX;
        const ly = (lk.top + pageData.scrollY - rect.docY) * scaleY;
        const lw = lk.width * scaleX;
        const lh = lk.height * scaleY;
        if (lx + lw <= 0 || ly + lh <= 0 || lx >= sw || ly >= sh) continue;
        links.push({
          x: Math.max(0, lx),
          y: Math.max(0, ly),
          w: Math.min(sw, lx + lw) - Math.max(0, lx),
          h: Math.min(sh, ly + lh) - Math.max(0, ly),
          url: lk.url
        });
      }
    }

    return { canvas, links };
  }

  // Çok kareli belge dikdörtgeni yakalama (kaydırmalı seçim veya uzun HTML öğesi)
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const html = document.documentElement;
      const styleEl = document.createElement('style');
      styleEl.id = '__ts_capture_style';
      styleEl.textContent = 'html::-webkit-scrollbar, body::-webkit-scrollbar { display: none !important; } html, body { scrollbar-width: none !important; } html { scroll-behavior: auto !important; }';
      document.head.appendChild(styleEl);
      window.__tsCaptureState = {
        isContainer: false,
        container: null,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        scrollBehavior: html.style.scrollBehavior,
        hiddenFixedElements: [],
        hiddenSet: new WeakSet()
      };
      html.style.scrollBehavior = 'auto';
    }
  });

  const vw = rect.viewportWidth;
  const vh = rect.viewportHeight;
  const endY = rect.docY + rect.h;
  const slices = [];
  let curY = rect.docY;

  for (let i = 0; curY < endY; i++) {
    throwIfCancelled();
    await waitForCaptureSlot(lastCaptureTimeRef);
    await target.check();
    const [{ result: pos }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [Math.max(0, rect.docX), curY, i > 0 && hideFixed],
      func: (sx, sy, shouldHide) => new Promise((resolve) => {
        window.scrollTo(sx, sy);
        setTimeout(() => {
          if (shouldHide && window.__tsCaptureState) {
            const state = window.__tsCaptureState;
            const vh2 = window.innerHeight;
            const vw2 = window.innerWidth;
            const toHide = [];
            for (const el of document.querySelectorAll('*')) {
              if (state.hiddenSet.has(el)) continue;
              const st = window.getComputedStyle(el);
              if ((st.position === 'fixed' || st.position === 'sticky') && st.visibility !== 'hidden') {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) continue;
                if (r.width * r.height > vw2 * vh2 * 0.45 || r.height > vh2 * 0.45) continue;
                toHide.push({ el, prevVisibility: el.style.visibility });
              }
            }
            for (const item of toHide) {
              state.hiddenSet.add(item.el);
              state.hiddenFixedElements.push(item);
              item.el.style.setProperty('visibility', 'hidden', 'important');
            }
          }
          setTimeout(() => resolve({ scrollX: window.scrollX, scrollY: window.scrollY }), 50);
        }, 40);
      })
    });

    const blob = await captureFrame(tab, target, lastCaptureTimeRef, maskSensitive);
    slices.push({ blob, scrollX: pos.scrollX, scrollY: pos.scrollY });
    if (pos.scrollY + vh >= endY) break;
    const nextY = pos.scrollY + vh;
    if (nextY <= curY) break;
    curY = nextY;
  }

  let pageData = null;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [!maskSensitive, false],
      func: collectPageElementsInPage
    });
    pageData = result;
  } catch (_) {}

  const firstBmp = await createImageBitmap(slices[0].blob);
  const scaleX = firstBmp.width / vw;
  const scaleY = firstBmp.height / vh;
  const outW = Math.max(1, Math.min(PART_MAX_HEIGHT, Math.round(rect.w * scaleX)));
  const maxAllowedH = Math.min(PART_MAX_HEIGHT, Math.floor(PART_MAX_AREA / outW));
  const outH = Math.max(1, Math.min(maxAllowedH, Math.round(rect.h * scaleY)));
  firstBmp.close();

  const canvas = new OffscreenCanvas(outW, outH);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);

  for (const sl of slices) {
    const bmp = await createImageBitmap(sl.blob);
    const visDocLeft = sl.scrollX;
    const visDocTop = sl.scrollY;
    const ix1 = Math.max(rect.docX, visDocLeft);
    const iy1 = Math.max(rect.docY, visDocTop);
    const ix2 = Math.min(rect.docX + rect.w, visDocLeft + vw);
    const iy2 = Math.min(rect.docY + rect.h, visDocTop + vh);
    if (ix2 > ix1 && iy2 > iy1) {
      const srcX = Math.round((ix1 - visDocLeft) * scaleX);
      const srcY = Math.round((iy1 - visDocTop) * scaleY);
      const srcW = Math.max(1, Math.round((ix2 - ix1) * scaleX));
      const srcH = Math.max(1, Math.round((iy2 - iy1) * scaleY));
      const dstX = Math.round((ix1 - rect.docX) * scaleX);
      const dstY = Math.round((iy1 - rect.docY) * scaleY);
      ctx.drawImage(bmp, srcX, srcY, srcW, srcH, dstX, dstY, srcW, srcH);
    }
    bmp.close();
  }

  const links = [];
  if (pageData && Array.isArray(pageData.links)) {
    for (const lk of pageData.links) {
      const lx = (lk.left + pageData.scrollX - rect.docX) * scaleX;
      const ly = (lk.top + pageData.scrollY - rect.docY) * scaleY;
      const lw = lk.width * scaleX;
      const lh = lk.height * scaleY;
      if (lx + lw <= 0 || ly + lh <= 0 || lx >= outW || ly >= outH) continue;
      links.push({
        x: Math.max(0, lx),
        y: Math.max(0, ly),
        w: Math.min(outW, lx + lw) - Math.max(0, lx),
        h: Math.min(outH, ly + lh) - Math.max(0, ly),
        url: lk.url
      });
    }
  }

  return { canvas, links };
}

async function handleCapture(options = {}) {
  const {
    mode = 'full',
    format = 'png',
    quality = 0.92,
    hideFixed = true,
    hideBanners = false,
    maskSensitive = false,
    autoDownload = true,
    delaySec = 0,
    waitLazy = false,
    pdfStamp = false,
    filenamePattern = 'title-date',
    targetTab = null
  } = options;
  const pdfStampEnabled = Boolean(pdfStamp);

  if (isCapturing || isQuickCopying) throw localError('errAlreadyCapturing');
  isCapturing = true;
  cancelRequested = false;
  finishRequested = false;
  loopActive = false;
  currentMode = mode;
  lastPercent = 0;
  lastStatusKey = '';
  lastStatusSubs = undefined;
  const lastCaptureTimeRef = globalLastCaptureTime;
  let tab;
  let target;
  let captureError;

  try {
    tab = targetTab?.id ? targetTab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab?.id) throw localError('errNoActiveTab');
    if (isRestrictedUrl(tab.url)) throw localError('errRestrictedUrl');
    target = watchCaptureTab(tab);
    await target.check();

    // Seçili alan veya HTML öğesi modu: önce seçim yap, sonra (varsa) gecikme geri sayımı
    let region = null;
    if (mode === 'region') {
      sendProgress(2, 'statusPickRegion');
      region = await runPagePicker(tab.id, pickRegionInPage, '__ts_region_overlay', t('hintRegionPicker'));
      throwIfCancelled();
      if (!region) {
        throw new CaptureCancelledError();
      }
    } else if (mode === 'element') {
      sendProgress(2, 'statusPickElement');
      region = await runPagePicker(tab.id, pickElementInPage, '__ts_element_overlay', t('hintElementPicker'));
      throwIfCancelled();
      if (!region) {
        throw new CaptureCancelledError();
      }
    }

    // Gecikmeli yakalama: açılır menü / hover gibi durumları hazırlamak için geri sayım
    const waitSec = Math.max(0, Math.min(10, Math.floor(Number(delaySec) || 0)));
    for (let s = waitSec; s > 0; s--) {
      sendProgress(2, 'statusDelayPrepare', [String(s)]);
      chrome.action.setBadgeText({ text: String(s) });
      await sleepAbortable(1000);
    }

    sendProgress(5, 'statusPagePreparing');
    await target.check();
    throwIfCancelled();

    if (hideBanners) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: hideCookieBannersInPage
      }).catch(() => {});
    }

    // Seçili alan veya HTML öğesi modu
    if (mode === 'region' || mode === 'element') {
      sendProgress(40, mode === 'element' ? 'statusCapturingElement' : 'statusCapturingRegion');
      const { canvas, links } = await captureDocumentRect(tab, region, {
        hideFixed,
        maskSensitive,
        lastCaptureTimeRef,
        target
      });

      await target.check();
      return await finalizeAndOpenViewer({
        canvas,
        links,
        tab,
        format,
        quality,
        autoDownload,
        pdfStamp: pdfStampEnabled,
        maskSensitive,
        filenamePattern,
        truncated: false
      });
    }

    // Görünür alan modu
    if (mode === 'visible') {
      sendProgress(40, 'statusCapturingVisible');
      const blob = await captureFrame(tab, target, lastCaptureTimeRef, maskSensitive);
      const bitmap = await createImageBitmap(blob);
      throwIfCancelled();

      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      let pageData = null;
      try {
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          args: [!maskSensitive, false],
          func: collectPageElementsInPage
        });
        pageData = result;
      } catch (_) {}

      const links = [];
      if (pageData && Array.isArray(pageData.links)) {
        const sx = canvas.width / pageData.viewportWidth;
        const sy = canvas.height / pageData.viewportHeight;
        for (const lk of pageData.links) {
          const lx = lk.left * sx;
          const ly = lk.top * sy;
          const lw = lk.width * sx;
          const lh = lk.height * sy;
          if (lx + lw <= 0 || ly + lh <= 0 || lx >= canvas.width || ly >= canvas.height) continue;
          links.push({
            x: Math.max(0, lx),
            y: Math.max(0, ly),
            w: Math.min(canvas.width, lx + lw) - Math.max(0, lx),
            h: Math.min(canvas.height, ly + lh) - Math.max(0, ly),
            url: lk.url
          });
        }
      }


      await target.check();
      return await finalizeAndOpenViewer({
        canvas,
        links,
        tab,
        format,
        quality,
        autoDownload,
        pdfStamp: pdfStampEnabled,
        maskSensitive,
        filenamePattern,
        truncated: false
      });
    }

    // Tam sayfa modu: Aktif kaydırılabilir alanı (pencere veya tam ekran modal/panel) tespit et
    const [{ result: metrics }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const html = document.documentElement;
        const body = document.body;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const dpr = window.devicePixelRatio || 1;

        const rootStyle = window.getComputedStyle(html);
        const bodyStyle = body ? window.getComputedStyle(body) : null;
        const docOverflowHidden =
          rootStyle.overflowY === 'hidden' ||
          (bodyStyle && bodyStyle.overflowY === 'hidden' && rootStyle.overflowY === 'visible');
        const docScrollHeight = Math.max(body ? body.scrollHeight : 0, html.scrollHeight);
        const docCanScroll = !docOverflowHidden && docScrollHeight > vh + 40;

        function isScrollableElement(el) {
          if (!el || el === html || el === body) return false;
          const style = window.getComputedStyle(el);
          const oy = style.overflowY;
          if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false;
          if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
            return false;
          }
          if (el.scrollHeight <= el.clientHeight + 20) return false;
          const rect = el.getBoundingClientRect();
          if (rect.bottom <= 0 || rect.top >= vh) return false;
          if (docCanScroll) {
            if (rect.width < vw * 0.6) return false;
            if (style.position !== 'fixed' && rect.height < vh * 0.78) return false;
          } else {
            if (rect.width < vw * 0.5 || rect.height < vh * 0.35) return false;
          }
          return true;
        }

        function findActiveScrollContainer() {
          const probePoints = [
            [Math.floor(vw * 0.5), Math.floor(vh * 0.65)],
            [Math.floor(vw * 0.5), Math.floor(vh * 0.5)],
            [Math.floor(vw * 0.5), Math.floor(vh * 0.8)]
          ];

          for (const [px, py] of probePoints) {
            let cur = document.elementFromPoint(px, py);
            while (cur && cur !== html && cur !== body) {
              if (isScrollableElement(cur)) {
                return cur;
              }
              cur = cur.parentElement;
            }
          }
          return null;
        }

        const scrollContainer = findActiveScrollContainer();
        const isContainer = Boolean(scrollContainer);

        const styleEl = document.createElement('style');
        styleEl.id = '__ts_capture_style';
        styleEl.textContent = `
          html::-webkit-scrollbar, body::-webkit-scrollbar, .__ts_no_scrollbar::-webkit-scrollbar { display: none !important; }
          html, body, .__ts_no_scrollbar { scrollbar-width: none !important; }
          html, .__ts_no_scrollbar { scroll-behavior: auto !important; overflow-anchor: none !important; scroll-snap-type: none !important; }
        `;
        document.head.appendChild(styleEl);

        if (isContainer) {
          window.__tsCaptureState = {
            isContainer: true,
            container: scrollContainer,
            scrollLeft: scrollContainer.scrollLeft,
            scrollTop: scrollContainer.scrollTop,
            scrollBehavior: scrollContainer.style.scrollBehavior,
            hiddenFixedElements: [],
            hiddenSet: new WeakSet()
          };

          scrollContainer.style.scrollBehavior = 'auto';
          scrollContainer.classList.add('__ts_no_scrollbar');

          const rect = scrollContainer.getBoundingClientRect();
          const containerTop = Math.max(0, Math.round(rect.top));
          const visibleHeight = Math.min(scrollContainer.clientHeight, Math.max(1, Math.round(vh - containerTop)));
          const totalHeight = scrollContainer.scrollHeight;

          return {
            isContainer: true,
            totalHeight,
            viewportWidth: vw,
            viewportHeight: vh,
            containerTop,
            stepHeight: visibleHeight,
            dpr
          };
        }

        window.__tsCaptureState = {
          isContainer: false,
          container: null,
          scrollX: window.scrollX,
          scrollY: window.scrollY,
          scrollBehavior: html.style.scrollBehavior,
          hiddenFixedElements: [],
          hiddenSet: new WeakSet()
        };

        html.style.scrollBehavior = 'auto';

        const totalHeight = Math.max(
          body ? body.scrollHeight : 0,
          body ? body.offsetHeight : 0,
          html.clientHeight,
          html.scrollHeight,
          html.offsetHeight
        );

        return {
          isContainer: false,
          totalHeight,
          viewportWidth: vw,
          viewportHeight: vh,
          containerTop: 0,
          stepHeight: vh,
          dpr
        };
      }
    });

    throwIfCancelled();

    if (!metrics || !metrics.viewportHeight || !metrics.stepHeight) {
      throw localError('errPageSizeFailed');
    }

    const { isContainer, totalHeight, viewportHeight, containerTop, stepHeight, dpr } = metrics;
    const bottomChrome = isContainer ? Math.max(0, viewportHeight - (containerTop + stepHeight)) : 0;
    const extraChrome = containerTop + bottomChrome;

    const maxContentCssHeight = Math.max(stepHeight, Math.floor(MAX_TOTAL_PX / dpr) - extraChrome);
    let contentHeight = Math.min(totalHeight, maxContentCssHeight);
    let truncated = totalHeight > maxContentCssHeight;

    // Birleşme noktalarında görüntüleri piksel piksel hizalayabilmek için yeterli çakışma payı
    const overlapCssTarget = stepHeight > 240 ? Math.min(240, Math.floor(stepHeight * 0.25)) : 0;
    const effectiveStep = Math.max(60, stepHeight - overlapCssTarget);

    // Kareler bellekte şişmesin diye data URL yerine Blob olarak tutulur
    const slices = [];
    let targetY = 0;
    let finishedEarly = false;
    loopActive = true;

    for (let i = 0; ; i++) {
      throwIfCancelled();
      // Kullanıcı "burada bitir" dedi: en az bir bölüm varsa yeni bölüm almadan çık
      if (finishRequested && slices.length > 0) {
        finishedEarly = true;
        break;
      }
      const maxScrollY = Math.max(0, contentHeight - stepHeight);
      const estimated = Math.max(i + 1, Math.ceil(maxScrollY / effectiveStep) + 1);
      const pct = Math.min(85, Math.round(((i + 0.5) / estimated) * 80) + 5);
      sendProgress(pct, 'statusCapturingSection', [String(i + 1), String(estimated)]);

      await waitForCaptureSlot(lastCaptureTimeRef);
      await target.check();
      if (finishRequested && slices.length > 0) {
        finishedEarly = true;
        break;
      }

      const [{ result: scrollInfo }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [targetY, i > 0 && hideFixed, containerTop, stepHeight, waitLazy],
        func: (y, shouldHideFixed, cropTop, cropH, lazy) => {
          return new Promise((resolve) => {
            const state = window.__tsCaptureState;
            const container = state && state.isContainer ? state.container : null;
            const getY = () => (container ? container.scrollTop : window.scrollY);

            const readTotal = () => {
              if (container) return container.scrollHeight;
              const html = document.documentElement;
              const body = document.body;
              return Math.max(
                body ? body.scrollHeight : 0,
                body ? body.offsetHeight : 0,
                html.clientHeight,
                html.scrollHeight,
                html.offsetHeight
              );
            };

            // Ekrandaki (ve hemen yakınındaki) görsellerin yüklenmesini en fazla 2,5 sn bekle
            const waitImages = () => new Promise((done) => {
              const vh = window.innerHeight;
              const pending = Array.from(document.images).filter((img) => {
                if (img.complete) return false;
                const r = img.getBoundingClientRect();
                return r.bottom > -200 && r.top < vh + 200;
              });
              if (pending.length === 0) {
                done();
                return;
              }
              let left = pending.length;
              const one = () => {
                left--;
                if (left <= 0) done();
              };
              pending.forEach((img) => {
                img.addEventListener('load', one, { once: true });
                img.addEventListener('error', one, { once: true });
              });
              setTimeout(done, 2500);
            });

            // Kaydırma tamamen durana kadar bekle (yumuşak kaydırma / geç yüklenen içerik için)
            const waitStable = (done) => {
              let last = getY();
              let stable = 0;
              let frame;
              const finish = () => {
                cancelAnimationFrame(frame);
                clearTimeout(timeout);
                done();
              };
              const tick = () => {
                const cur = getY();
                stable = Math.abs(cur - last) < 0.5 ? stable + 1 : 0;
                last = cur;
                if (stable >= 4) finish();
                else frame = requestAnimationFrame(tick);
              };
              const timeout = setTimeout(finish, 2000);
              frame = requestAnimationFrame(tick);
            };

            if (container) {
              container.scrollTop = y;
            } else {
              window.scrollTo(0, y);
            }

            waitStable(() => {
              setTimeout(() => {
                if (shouldHideFixed && state) {
                  const vw = window.innerWidth;
                  const vh = window.innerHeight;
                  const viewportArea = vw * vh;
                  const cropBottom = cropTop + cropH;
                  const candidates = document.querySelectorAll('*');
                  const toHide = [];

                  // Okuma geçişi: layout thrashing'i önlemek için önce gizlenecek öğeleri topla
                  for (const el of candidates) {
                    if (state.hiddenSet.has(el)) continue;
                    if (container && (el === container || el.contains(container))) continue;

                    const style = window.getComputedStyle(el);
                    if ((style.position === 'fixed' || style.position === 'sticky') && style.visibility !== 'hidden') {
                      const rect = el.getBoundingClientRect();
                      if (rect.width === 0 || rect.height === 0) continue;

                      const elArea = rect.width * rect.height;
                      // Ekranın %45'inden büyük tam ekran katmanlar (modal vb.) gizlenmez
                      if (elArea > viewportArea * 0.45 || rect.height > vh * 0.45) {
                        continue;
                      }

                      // Kapsayıcı modunda yalnızca kaydırılan içerik alanıyla çakışan yapışkan/sabit çubukları gizle
                      if (container) {
                        const overlapsScrollRegion = rect.bottom > cropTop + 2 && rect.top < cropBottom - 2;
                        if (!overlapsScrollRegion) continue;
                      }

                      toHide.push({
                        el,
                        prevVisibility: el.style.visibility
                      });
                    }
                  }

                  // Yazma geçişi: toplu gizleme
                  for (const item of toHide) {
                    state.hiddenSet.add(item.el);
                    state.hiddenFixedElements.push(item);
                    item.el.style.setProperty('visibility', 'hidden', 'important');
                  }
                }

                waitStable(() => {
                  const finish = () => setTimeout(() => resolve({ actualY: getY(), totalHeight: readTotal() }), 60);
                  if (!lazy) {
                    finish();
                    return;
                  }
                  // Yavaş yüklenen içerik: görselleri bekle, sonra kısa ek süre tanı
                  waitImages().then(() => setTimeout(finish, 350));
                });
              }, 40);
            });
          });
        }
      });

      throwIfCancelled();
      const actualY = scrollInfo ? scrollInfo.actualY : targetY;
      if (i > 0 && slices.length > 0 && actualY <= slices[slices.length - 1].actualY) {
        break;
      }

      // Sayfa kaydırdıkça uzuyorsa (yavaş yükleme / sonsuz kaydırma) yüksekliği güncelle
      if (waitLazy && scrollInfo && scrollInfo.totalHeight) {
        if (scrollInfo.totalHeight > maxContentCssHeight) truncated = true;
        const grown = Math.min(scrollInfo.totalHeight, maxContentCssHeight);
        if (grown > contentHeight) contentHeight = grown;
      }

      const frameBlob = await captureFrame(tab, target, lastCaptureTimeRef, maskSensitive, slices.length > 0);
      if (!frameBlob) {
        // Bekleme sırasında "burada bitir" istendi; bu bölüm alınmadan çık
        finishedEarly = true;
        break;
      }

      // Görüntü alındıktan sonra konumu tekrar oku (arada kayma olduysa yakala)
      let finalY = actualY;
      try {
        const [{ result: posAfter }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => {
            const s = window.__tsCaptureState;
            return s && s.isContainer && s.container ? s.container.scrollTop : window.scrollY;
          }
        });
        if (typeof posAfter === 'number') finalY = posAfter;
      } catch (_) {
        // Okunamazsa ilk değeri kullan
      }
      slices.push({ blob: frameBlob, actualY: finalY });

      const newMaxScrollY = Math.max(0, contentHeight - stepHeight);
      if (targetY >= newMaxScrollY) break;
      targetY = Math.min(newMaxScrollY, targetY + effectiveStep);
    }
    loopActive = false;

    throwIfCancelled();
    sendProgress(90, 'statusStitching');

    const sliceBitmap = (idx) => createImageBitmap(slices[idx].blob);

    const firstBitmap = await sliceBitmap(0);
    const scale = firstBitmap.height / viewportHeight;
    const canvasWidth = firstBitmap.width;
    const frameHeightPx = firstBitmap.height;
    firstBitmap.close();

    const cropTopCss = isContainer ? containerTop : 0;
    const cropTopPx = Math.round(cropTopCss * scale);
    const cropHeightPx = Math.min(frameHeightPx - cropTopPx, Math.round(stepHeight * scale));
    const bottomChromePx = isContainer ? Math.max(0, frameHeightPx - cropTopPx - cropHeightPx) : 0;

    // 1. geçiş: ardışık kareler arasındaki GERÇEK kayma miktarını görüntülerden ölç
    sendProgress(91, 'statusAligning');
    const offsets = [0];
    let prevGray = null;
    for (let i = 0; i < slices.length; i++) {
      throwIfCancelled();
      const bmp = await sliceBitmap(i);
      const gray = extractGrayStrip(bmp, cropTopPx, cropHeightPx);
      bmp.close();
      if (i > 0) {
        const expected = Math.round((slices[i].actualY - slices[i - 1].actualY) * scale);
        offsets.push(offsets[i - 1] + findVerticalShift(prevGray, gray, expected));
      }
      prevGray = gray;
    }

    const coveredPx = offsets[offsets.length - 1] + cropHeightPx;
    const fullHeightPx = cropTopPx + coveredPx + bottomChromePx;
    const totalPx = Math.min(MAX_TOTAL_PX, fullHeightPx);
    const wasTruncated = truncated || fullHeightPx > MAX_TOTAL_PX;

    // Tarayıcı canvas sınırını aşan sayfalar birden çok parçaya bölünür
    const partHeight = Math.max(2000, Math.min(PART_MAX_HEIGHT, Math.floor(PART_MAX_AREA / canvasWidth)));
    const partCount = Math.max(1, Math.ceil(totalPx / partHeight));

    // Her karenin son görüntüde hangi satırları nereye çizeceği
    const segmentsFor = (i) => {
      const isLast = i === slices.length - 1;
      const segs = [];
      if (i === 0) {
        // İlk kare: üst sabit alan + ilk içerik bölümü (tek kare varsa alt şerit dahil hepsi)
        const h = isLast ? frameHeightPx : Math.min(frameHeightPx, cropTopPx + cropHeightPx);
        segs.push({ srcY: 0, srcH: h, destY: 0 });
      } else {
        // Önceki karenin alt kenarındaki sabit öğeler kalmasın diye taze piksellerle değiştir
        const prevEnd = offsets[i - 1] + cropHeightPx;
        const maxSafeOverwrite = hideFixed
          ? Math.min(Math.round(220 * scale), Math.floor(cropHeightPx * 0.4))
          : Math.round(30 * scale);
        const overwritePx = Math.max(0, Math.min(maxSafeOverwrite, prevEnd - offsets[i]));
        const srcRow = Math.max(0, prevEnd - overwritePx - offsets[i]);
        const srcH = cropHeightPx - srcRow;
        if (srcH > 0) {
          segs.push({ srcY: cropTopPx + srcRow, srcH, destY: cropTopPx + offsets[i] + srcRow });
        }
        if (isLast && bottomChromePx > 0) {
          segs.push({
            srcY: cropTopPx + cropHeightPx,
            srcH: bottomChromePx,
            destY: cropTopPx + offsets[i] + cropHeightPx
          });
        }
      }
      return segs;
    };

    const formatInfo = getFormatInfo(format, quality);
    const parts = [];
    let thumb = null;

    // Tam sayfa modunda linkleri ve hassas alanları sayfa eski konumuna dönmeden topla
    let fullLinks = [];
    try {
      const [{ result: rawPageData }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [maskSensitive ? 0 : 500],
        func: (maxLinks) => {
          const state = window.__tsCaptureState;
          if (state && Array.isArray(state.hiddenFixedElements)) {
            for (const item of state.hiddenFixedElements) {
              if (item.el) {
                item.el.style.visibility = item.prevVisibility || '';
              }
            }
          }
          const isCont = state && state.isContainer && state.container;
          const baseScrollY = isCont ? state.container.scrollTop : window.scrollY;
          const baseScrollX = isCont ? state.container.scrollLeft : window.scrollX;
          const contRect = isCont ? state.container.getBoundingClientRect() : null;
          const links = [];

          const isVis = (el, r) => {
            if (r.width < 4 || r.height < 4) return false;
            const st = window.getComputedStyle(el);
            return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) !== 0;
          };

          for (const a of document.querySelectorAll('a[href]')) {
            if (links.length >= maxLinks) break;
            const href = a.href || '';
            if (!/^(https?:|mailto:)/i.test(href)) continue;
            const r = a.getBoundingClientRect();
            if (!isVis(a, r)) continue;
            if (isCont && !state.container.contains(a)) continue;
            const docY = isCont ? (r.top - contRect.top + baseScrollY) : (r.top + baseScrollY);
            const docX = isCont ? (r.left + baseScrollX) : (r.left + baseScrollX);
            links.push({ x: docX, y: docY, w: r.width, h: r.height, url: href });
          }

          return links;
        }
      });

      if (rawPageData) {
        const toImageCoords = (item) => ({
          x: item.x * scale,
          y: cropTopPx + item.y * scale,
          w: item.w * scale,
          h: item.h * scale,
          url: item.url
        });
        fullLinks = rawPageData
          .map(toImageCoords)
          .filter((lk) => lk.y + lk.h > 0 && lk.y < totalPx);
      }
    } catch (_) {}

    // 2. geçiş: her parça için kareleri ölçülen konumlara çiz
    for (let p = 0; p < partCount; p++) {
      throwIfCancelled();
      if (partCount > 1) {
        sendProgress(92 + Math.round((p / partCount) * 3), 'statusPreparingPart', [String(p + 1), String(partCount)]);
      }
      const partTop = p * partHeight;
      const partH = Math.min(partHeight, totalPx - partTop);

      const canvas = new OffscreenCanvas(canvasWidth, partH);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvasWidth, partH);

      for (let i = 0; i < slices.length; i++) {
        const segs = segmentsFor(i).filter((sg) => sg.destY < partTop + partH && sg.destY + sg.srcH > partTop);
        if (segs.length === 0) continue;
        throwIfCancelled();
        const bitmap = await sliceBitmap(i);
        for (const sg of segs) {
          ctx.drawImage(bitmap, 0, sg.srcY, canvasWidth, sg.srcH, 0, sg.destY - partTop, canvasWidth, sg.srcH);
        }
        bitmap.close();
      }

      if (p === 0) {
        try {
          thumb = await makeThumbnail(canvas);
        } catch (_) {
          // Küçük resim üretilemezse listede yer tutucu gösterilir
        }
      }
      parts.push(await canvasToPart(canvas, formatInfo));
    }

    await target.check();
    throwIfCancelled();
    return await finalizeAndOpenViewer({
      parts,
      thumb,
      links: fullLinks,
      tab,
      format,
      quality,
      autoDownload,
      pdfStamp: pdfStampEnabled,
      maskSensitive,
      filenamePattern,
      truncated: wasTruncated,
      partial: finishedEarly
    });
  } catch (err) {
    captureError = err;
    throw err;
  } finally {
    target?.close();
    // Sayfayı her durumda (iptal veya hata dahil) eski haline döndür
    try {
      if (target) await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const styleEl = document.getElementById('__ts_capture_style');
          if (styleEl) styleEl.remove();
          const regionOverlay = document.getElementById('__ts_region_overlay');
          if (regionOverlay) regionOverlay.remove();
          const elementOverlay = document.getElementById('__ts_element_overlay');
          if (elementOverlay) elementOverlay.remove();

          if (Array.isArray(window.__tsHiddenBanners)) {
            for (const item of window.__tsHiddenBanners) {
              if (item.el) {
                item.el.style.visibility = item.prevVisibility || '';
              }
            }
            delete window.__tsHiddenBanners;
          }

          const state = window.__tsCaptureState;
          if (state) {
            if (Array.isArray(state.hiddenFixedElements)) {
              for (const item of state.hiddenFixedElements) {
                if (item.el) {
                  item.el.style.visibility = item.prevVisibility || '';
                }
              }
            }
            if (state.isContainer && state.container) {
              state.container.classList.remove('__ts_no_scrollbar');
              state.container.style.scrollBehavior = state.scrollBehavior || '';
              state.container.scrollLeft = state.scrollLeft || 0;
              state.container.scrollTop = state.scrollTop || 0;
            } else {
              document.documentElement.style.scrollBehavior = state.scrollBehavior || '';
              window.scrollTo(state.scrollX || 0, state.scrollY || 0);
            }
            delete window.__tsCaptureState;
          }
        }
      });
    } catch (_) {
      // Sekme kapandıysa yoksay
    }

    isCapturing = false;
    cancelRequested = false;
    finishRequested = false;
    loopActive = false;
    currentMode = '';
    lastPercent = 0;
    lastStatusKey = '';
    lastStatusSubs = undefined;
    sleepAborters.clear();
    sleepWakers.clear();
    clearBadgeSoon(2000);
    if (captureError?.code === 'CANCELLED') {
      notifyCancelled();
    } else if (captureError) {
      const response = errorResponse(captureError, 'errCaptureGeneric');
      chrome.runtime.sendMessage({ type: 'CAPTURE_FAILED', ...response }).catch(() => {});
    }
  }
}

// Geçmiş listesi için küçük önizleme (en fazla 240x320 px, üst kısım)
async function makeThumbnail(canvas) {
  const tw = 240;
  const scale = tw / canvas.width;
  const srcH = Math.min(canvas.height, Math.round(320 / scale));
  const th = Math.max(1, Math.round(srcH * scale));
  const thumbCanvas = new OffscreenCanvas(tw, th);
  const tctx = thumbCanvas.getContext('2d');
  tctx.fillStyle = '#ffffff';
  tctx.fillRect(0, 0, tw, th);
  tctx.drawImage(canvas, 0, 0, canvas.width, srcH, 0, 0, tw, th);
  return thumbCanvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
}

function getFormatInfo(format, quality) {
  const isPdf = format === 'pdf' || format === 'pdf-single';
  const mimeType = format === 'jpeg' ? 'image/jpeg' : (format === 'webp' ? 'image/webp' : 'image/png');
  const ext = isPdf ? 'pdf' : (format === 'jpeg' ? 'jpg' : (format === 'webp' ? 'webp' : 'png'));
  const lossy = format === 'jpeg' || format === 'webp';
  const safeQuality = quality >= 0.3 && quality <= 1 ? quality : 0.92;
  return { isPdf, mimeType, ext, lossy, safeQuality };
}

async function canvasToPart(canvas, info) {
  const blobOptions = info.lossy ? { type: info.mimeType, quality: info.safeQuality } : { type: info.mimeType };
  const blob = await canvas.convertToBlob(blobOptions);
  return { blob, width: canvas.width, height: canvas.height };
}

// Tek canvas (görünür alan / seçili alan) veya hazır parça listesi (tam sayfa) ile önizleme sekmesini açar
async function finalizeAndOpenViewer({ canvas, parts, thumb, links = null, tab, format, quality, autoDownload, pdfStamp = false, maskSensitive = false, filenamePattern = 'title-date', truncated, partial = false }) {
  throwIfCancelled();
  sendProgress(96, 'statusPreparingFile');

  const info = getFormatInfo(format, quality);
  const { mimeType, ext, safeQuality } = info;

  if (canvas) {
    try {
      thumb = await makeThumbnail(canvas);
    } catch (_) {
      thumb = null;
    }
    parts = [await canvasToPart(canvas, info)];
  }

  throwIfCancelled();

  const id = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const filename = buildSafeFilename(tab, ext, filenamePattern);
  const totalHeight = parts.reduce((sum, p) => sum + p.height, 0);
  const totalBytes = parts.reduce((sum, p) => sum + p.blob.size, 0);

  await saveCaptureRecord({
    id,
    blob: parts[0].blob,
    parts: parts.length > 1 ? parts : undefined,
    mimeType,
    ext,
    quality: safeQuality,
    thumb: thumb || null,
    // Automatic masking does not establish which anchor metadata is safe.
    // Do not store any link annotations for this capture, even if a caller collected them.
    links: !maskSensitive && Array.isArray(links) && links.length > 0 ? links : [],
    pdfLinkPolicy: 1,
    pdfLinksDisabledReason: maskSensitive ? 'mask' : null,
    outputFormat: format,
    filename,
    title: tab.title || t('untitledPage'),
    url: tab.url || '',
    width: parts[0].width,
    height: totalHeight,
    sizeBytes: totalBytes,
    createdAt: Date.now(),
    pdfStamp: Boolean(pdfStamp),
    autoDownload,
    truncated,
    partial
  });

  await pruneOldCaptures(10);
  throwIfCancelled();

  sendProgress(100, 'statusDone');

  const viewerUrl = chrome.runtime.getURL(`viewer.html?id=${encodeURIComponent(id)}`);
  await chrome.tabs.create({ url: viewerUrl });

  return { id, filename, width: parts[0].width, height: totalHeight };
}
