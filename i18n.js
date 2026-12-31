// Extension-local language preference. Manifest strings still follow browser locale.
const LANGUAGE_KEY = 'uiLanguage';
let uiLanguage = 'tr';
const catalogs = {};
const languageListeners = new Set();
function browserLanguage() {
  try { return chrome.i18n.getUILanguage().toLowerCase().startsWith('en') ? 'en' : 'tr'; }
  catch (_) { return 'tr'; }
}
function normalizeLanguage(value) {
  return value === 'en' || value === 'tr' ? value : browserLanguage();
}
function getLanguage() { return uiLanguage; }
function languageLocale() { return uiLanguage === 'en' ? 'en-US' : 'tr-TR'; }
function t(key, subs = []) {
  const message = catalogs[uiLanguage]?.[key]?.message;
  if (message) {
    const values = Array.isArray(subs) ? subs : [subs];
    return message.replace(/\$\$|\$([1-9])/g, (match, index) => index ? String(values[Number(index) - 1] ?? '') : '$');
  }
  try { const value = chrome.i18n.getMessage(key, subs); if (value) return value; }
  catch (_) {}
  return key;
}
function applyI18n(root = typeof document !== 'undefined' ? document : null) {
  if (!root) return;
  for (const [attribute, prop] of [['data-i18n','textContent'], ['data-i18n-title','title'], ['data-i18n-placeholder','placeholder'], ['data-i18n-alt','alt'], ['data-i18n-aria-label','ariaLabel']]) {
    root.querySelectorAll(`[${attribute}]`).forEach(el => {
      const key = el.getAttribute(attribute);
      const value = t(key);
      if (value !== key) {
        if (prop === 'ariaLabel') el.setAttribute('aria-label', value);
        else el[prop] = value;
      }
    });
  }
  if (root.documentElement) {
    root.documentElement.lang = uiLanguage;
    root.documentElement.dataset.i18nReady = 'true';
  }
}
function onLanguageChange(listener) {
  languageListeners.add(listener);
  return () => languageListeners.delete(listener);
}
function notifyLanguageChange() {
  applyI18n();
  for (const listener of languageListeners) {
    try { listener(uiLanguage); } catch (_) {}
  }
}
function updateLanguage(value) {
  const next = normalizeLanguage(value);
  if (next === uiLanguage) return;
  uiLanguage = next;
  notifyLanguageChange();
}
let pendingLanguageChange;
const languageReady = (async () => {
  // New extension installs begin in the existing browser-derived language.
  uiLanguage = browserLanguage();
  const [prefs] = await Promise.all([
    chrome.storage.local.get(LANGUAGE_KEY).catch(() => ({})),
    ...['tr','en'].map(async lang => {
      try {
        const response = await fetch(chrome.runtime.getURL(`_locales/${lang}/messages.json`));
        if (response.ok) catalogs[lang] = await response.json();
      } catch (_) {}
    })
  ]);
  uiLanguage = normalizeLanguage(pendingLanguageChange !== undefined ? pendingLanguageChange : prefs[LANGUAGE_KEY]);
  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, {once:true}));
  }
  notifyLanguageChange();
})();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.prototype.hasOwnProperty.call(changes, LANGUAGE_KEY)) {
    // Honour a preference written while the first catalogue read is in flight.
    pendingLanguageChange = changes[LANGUAGE_KEY].newValue ?? null;
    languageReady.then(() => updateLanguage(pendingLanguageChange));
  }
});
async function setLanguage(language) {
  if (language !== 'tr' && language !== 'en') return;
  await languageReady;
  // Persist before updating; no misleading temporary setting on storage failure.
  await chrome.storage.local.set({[LANGUAGE_KEY]: language});
  updateLanguage(language);
}
function localError(key, subs) {
  const err = new Error(t(key,subs));
  err.localizedKey = key;
  err.localizedSubs = subs;
  return err;
}
function localizedErrorMessage(err, fallbackKey, subs) {
  if (err?.localizedKey) return t(err.localizedKey, err.localizedSubs);
  if (err?.message) console.warn(err);
  return t(fallbackKey, subs);
}
