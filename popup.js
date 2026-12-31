const languageSelect = document.getElementById('languageSelect');
const captureFullBtn = document.getElementById('captureFullBtn');
const captureVisibleBtn = document.getElementById('captureVisibleBtn');
const captureRegionBtn = document.getElementById('captureRegionBtn');
const captureElementBtn = document.getElementById('captureElementBtn');
const quickCopyBtn = document.getElementById('quickCopyBtn');
const historyLink = document.getElementById('historyLink');
const formatSelect = document.getElementById('formatSelect');
const qualityRow = document.getElementById('qualityRow');
const qualitySlider = document.getElementById('qualitySlider');
const qualityValue = document.getElementById('qualityValue');
const delaySelect = document.getElementById('delaySelect');
const filenameSelect = document.getElementById('filenameSelect');
const hideFixedCheck = document.getElementById('hideFixedCheck');
const hideBannersCheck = document.getElementById('hideBannersCheck');
const maskSensitiveCheck = document.getElementById('maskSensitiveCheck');
const autoDownloadCheck = document.getElementById('autoDownloadCheck');
const waitLazyCheck = document.getElementById('waitLazyCheck');
const pdfStampCheck = document.getElementById('pdfStampCheck');
const popupContent = document.getElementById('popupContent');
const progressBox = document.getElementById('progressBox');
const progressBar = document.getElementById('progressBar');
const statusText = document.getElementById('statusText');
const percentText = document.getElementById('percentText');
const cancelBtn = document.getElementById('cancelBtn');
const finishBtn = document.getElementById('finishBtn');
let finishSent = false;
const infoBox = document.getElementById('infoBox');
const errorBox = document.getElementById('errorBox');

const ALLOWED_FORMATS = new Set(['png', 'jpeg', 'webp', 'pdf', 'pdf-single']);
const ALLOWED_DELAYS = new Set(['0', '3', '5']);
const ALLOWED_FILENAMES = new Set(['title-date', 'domain-date', 'date']);

// PNG kayıpsız olduğu için kalite çubuğu yalnızca diğer formatlarda anlamlı
function updateQualityUi() {
  qualityValue.textContent = t('percentage', [qualitySlider.value]);
  qualityRow.classList.toggle('hidden', formatSelect.value === 'png');
}

// Ayarlar chrome.storage.local'da tutulur (arka plan servisi de okuyabilsin diye).
// Eski sürümden kalan localStorage değerleri ilk açılışta bir kez taşınır.
async function loadPreferences() {
  let prefs = {};
  try {
    prefs = await chrome.storage.local.get([
      'format', 'hideFixed', 'hideBanners', 'maskSensitive', 'autoDownload', 'waitLazy', 'pdfStamp', 'quality', 'delay', 'filenamePattern', 'migrated'
    ]);

    if (!prefs.migrated) {
      const legacy = {};
      const oldFormat = localStorage.getItem('ts_format');
      const oldHideFixed = localStorage.getItem('ts_hideFixed');
      const oldAutoDownload = localStorage.getItem('ts_autoDownload');
      if (ALLOWED_FORMATS.has(oldFormat)) legacy.format = oldFormat;
      if (oldHideFixed !== null) legacy.hideFixed = oldHideFixed === 'true';
      if (oldAutoDownload !== null) legacy.autoDownload = oldAutoDownload === 'true';
      legacy.migrated = true;
      await chrome.storage.local.set(legacy);
      prefs = { ...prefs, ...legacy };
    }
  } catch (_) {
    // Okunamazsa varsayılan ayarlarla devam et
  }

  if (ALLOWED_FORMATS.has(prefs.format)) {
    formatSelect.value = prefs.format;
  }
  if (typeof prefs.hideFixed === 'boolean') {
    hideFixedCheck.checked = prefs.hideFixed;
  }
  if (typeof prefs.hideBanners === 'boolean') {
    hideBannersCheck.checked = prefs.hideBanners;
  }
  if (typeof prefs.maskSensitive === 'boolean') {
    maskSensitiveCheck.checked = prefs.maskSensitive;
  }
  if (typeof prefs.autoDownload === 'boolean') {
    autoDownloadCheck.checked = prefs.autoDownload;
  }
  if (typeof prefs.waitLazy === 'boolean') {
    waitLazyCheck.checked = prefs.waitLazy;
  }
  if (typeof prefs.pdfStamp === 'boolean') {
    pdfStampCheck.checked = prefs.pdfStamp;
  }
  const q = Number(prefs.quality);
  if (q >= 50 && q <= 100) {
    qualitySlider.value = String(q);
  }
  if (ALLOWED_DELAYS.has(String(prefs.delay))) {
    delaySelect.value = String(prefs.delay);
  }
  if (ALLOWED_FILENAMES.has(prefs.filenamePattern)) {
    filenameSelect.value = prefs.filenamePattern;
  }
  updateQualityUi();
}

function savePreferences() {
  chrome.storage.local.set({
    format: formatSelect.value,
    hideFixed: hideFixedCheck.checked,
    hideBanners: hideBannersCheck.checked,
    maskSensitive: maskSensitiveCheck.checked,
    autoDownload: autoDownloadCheck.checked,
    waitLazy: waitLazyCheck.checked,
    pdfStamp: pdfStampCheck.checked,
    quality: Number(qualitySlider.value),
    delay: Number(delaySelect.value),
    filenamePattern: filenameSelect.value
  }).catch(() => {});
}

formatSelect.addEventListener('change', () => {
  updateQualityUi();
  savePreferences();
});
qualitySlider.addEventListener('input', updateQualityUi);
qualitySlider.addEventListener('change', savePreferences);
delaySelect.addEventListener('change', savePreferences);
filenameSelect.addEventListener('change', savePreferences);
hideFixedCheck.addEventListener('change', savePreferences);
hideBannersCheck.addEventListener('change', savePreferences);
maskSensitiveCheck.addEventListener('change', savePreferences);
autoDownloadCheck.addEventListener('change', savePreferences);
waitLazyCheck.addEventListener('change', savePreferences);
pdfStampCheck.addEventListener('change', savePreferences);

function setBusy(busy, showCaptureControls = false) {
  popupContent.classList.toggle('capture-in-progress', busy && showCaptureControls);
  if (showCaptureControls) window.scrollTo(0, 0);
  captureFullBtn.disabled = busy;
  captureVisibleBtn.disabled = busy;
  captureRegionBtn.disabled = busy;
  captureElementBtn.disabled = busy;
  quickCopyBtn.disabled = busy;
  languageSelect.disabled = busy;
  formatSelect.disabled = busy;
  qualitySlider.disabled = busy;
  delaySelect.disabled = busy;
  filenameSelect.disabled = busy;
  hideFixedCheck.disabled = busy;
  hideBannersCheck.disabled = busy;
  maskSensitiveCheck.disabled = busy;
  autoDownloadCheck.disabled = busy;
  waitLazyCheck.disabled = busy;
  pdfStampCheck.disabled = busy;
  cancelBtn.disabled = !busy;
  if (busy) {
    cancelBtn.classList.remove('hidden');
  } else {
    finishBtn.classList.add('hidden');
    finishBtn.disabled = true;
    finishSent = false;
  }
}

function clearMessages() {
  errorBox.textContent = '';
  errorBox.classList.add('hidden');
  infoBox.textContent = '';
  infoBox.classList.add('hidden');
}

function showError(msg) {
  infoBox.classList.add('hidden');
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function showInfo(msg) {
  errorBox.classList.add('hidden');
  infoBox.textContent = msg;
  infoBox.classList.remove('hidden');
}

function updateProgress(percent, text, canFinish) {
  progressBox.classList.remove('hidden');
  progressBar.style.width = `${percent}%`;
  percentText.textContent = t('percentage',[String(percent)]);
  statusText.removeAttribute('data-i18n');
  statusText.textContent = text;
  // "Burada bitir" yalnızca bölüm bölüm yakalama sürerken anlamlıdır
  if (!finishBtn.classList.contains('hidden') && !finishSent) {
    finishBtn.disabled = typeof canFinish === 'boolean'
      ? !canFinish
      : true;
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'CAPTURE_PROGRESS') {
    updateProgress(message.percent, message.statusText, message.canFinish);
  } else if (message.type === 'CAPTURE_CANCELLED') {
    progressBox.classList.add('hidden');
    setBusy(false);
    showInfo(t('msgCancelled'));
  } else if (message.type === 'CAPTURE_FAILED') {
    progressBox.classList.add('hidden');
    setBusy(false);
    showError(t(message.errorKey || 'errCaptureGeneric', message.errorSubs));
  }
});

finishBtn.addEventListener('click', async () => {
  finishSent = true;
  finishBtn.disabled = true;
  cancelBtn.disabled = true;
  statusText.textContent = t('statusSavingPartial');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'FINISH_CAPTURE' });
    if (!res || !res.ok) {
      throw localError(res?.errorKey || 'errFinishEarlyFailed', res?.errorSubs);
    }
  } catch (err) {
    finishSent = false;
    cancelBtn.disabled = false;
    chrome.runtime.sendMessage({ type: 'GET_STATUS' }).then((status) => {
      if (status?.isCapturing) updateProgress(status.percent, status.statusText, status.canFinish);
    }).catch(() => {});
    showError(localizedErrorMessage(err, 'errFinishEarlyFailed'));
  }
});

cancelBtn.addEventListener('click', async () => {
  cancelBtn.disabled = true;
  statusText.textContent = t('statusStopping');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CANCEL_CAPTURE' });
    if (!res?.ok) throw localError(res?.errorKey || 'errNoActiveCapture', res?.errorSubs);
  } catch (_) {
    progressBox.classList.add('hidden');
    setBusy(false);
  }
});

async function startCapture(mode) {
  clearMessages();
  savePreferences();
  setBusy(true, true);
  finishSent = false;
  finishBtn.classList.toggle('hidden', mode !== 'full');
  finishBtn.disabled = true;
  const delaySec = Number(delaySelect.value);
  updateProgress(delaySec > 0 ? 2 : 5, delaySec > 0 ? t('statusDelayStart', [String(delaySec)]) : t('statusStarting'), false);

  try {
    const pending = chrome.runtime.sendMessage({
      type: 'START_CAPTURE',
      options: {
        mode,
        format: formatSelect.value,
        quality: Number(qualitySlider.value) / 100,
        hideFixed: hideFixedCheck.checked,
        hideBanners: hideBannersCheck.checked,
        maskSensitive: maskSensitiveCheck.checked,
        autoDownload: autoDownloadCheck.checked,
        waitLazy: waitLazyCheck.checked,
        pdfStamp: pdfStampCheck.checked,
        delaySec,
        filenamePattern: filenameSelect.value
      }
    });

    // Seçili alan veya HTML öğesi modunda popup'ı kapat ki sayfa görünsün; yakalama arka planda sürer
    if (mode === 'region' || mode === 'element') {
      pending.catch(() => {});
      setTimeout(() => window.close(), 150);
      return;
    }

    const response = await pending;

    if (response && response.cancelled) {
      progressBox.classList.add('hidden');
      showInfo(t('msgCancelled'));
      return;
    }

    if (!response || !response.ok) {
      throw localError(response?.errorKey || 'msgCaptureError', response?.errorSubs);
    }

    updateProgress(100, t('msgPreviewOpened'));
    cancelBtn.classList.add('hidden');
  } catch (err) {
    progressBox.classList.add('hidden');
    showError(localizedErrorMessage(err, 'errUnexpected'));
  } finally {
    setBusy(false);
  }
}

captureFullBtn.addEventListener('click', () => startCapture('full'));
captureVisibleBtn.addEventListener('click', () => startCapture('visible'));
captureRegionBtn.addEventListener('click', () => startCapture('region'));
captureElementBtn.addEventListener('click', () => startCapture('element'));
quickCopyBtn.addEventListener('click', async () => {
  clearMessages();
  setBusy(true);
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'QUICK_COPY_VISIBLE',
      options: {
        hideBanners: hideBannersCheck.checked,
        maskSensitive: maskSensitiveCheck.checked
      }
    });
    if (!res || !res.ok || !res.dataUrl) {
      throw localError(res?.errorKey || 'errCaptureVisibleFailed', res?.errorSubs);
    }
    const blob = await (await fetch(res.dataUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    showInfo(t('msgCopied'));
  } catch (err) {
    showError(localizedErrorMessage(err, 'msgCopyFailed'));
  } finally {
    setBusy(false);
  }
});
historyLink.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') });
});

languageSelect.addEventListener('change', async () => {
  languageSelect.disabled = true;
  try { await setLanguage(languageSelect.value); }
  catch (_) { languageSelect.value = getLanguage(); showError(t('errLanguageSave')); }
  finally { languageSelect.disabled = captureFullBtn.disabled; }
});
onLanguageChange(language => {
  languageSelect.value = language;
  updateQualityUi();
  clearMessages();
});
languageReady.then(async () => {
  languageSelect.value = getLanguage();
  await loadPreferences();
  try {
    const res = await chrome.runtime.sendMessage({type:'GET_STATUS'});
    if (res?.isCapturing) {
      setBusy(true,true);
      finishBtn.classList.toggle('hidden', res.mode !== 'full');
      updateProgress(res.percent || 10, res.statusText || t('statusContinuing'), Boolean(res.canFinish));
    }
  } catch (_) {}
  languageSelect.disabled = captureFullBtn.disabled;
});
