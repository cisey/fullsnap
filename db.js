// IndexedDB yardımcı modülü — büyük tam sayfa ekran görüntülerini
// Service Worker ile önizleme sekmesi arasında boyut sınırı olmadan aktarır.

const DB_NAME = 'TamSayfaScreenshotDB';
const DB_VERSION = 2;
const STORE_NAME = 'captures';
const META_STORE = 'captures_meta';

function extractMeta(r) {
  return {
    id: r.id,
    title: r.title,
    url: r.url,
    width: r.width,
    height: r.height,
    sizeBytes: r.sizeBytes,
    createdAt: r.createdAt,
    ext: r.ext,
    outputFormat: r.outputFormat,
    thumb: r.thumb || null
  };
}

function openScreenshotDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' });
      }
      if (event.oldVersion === 1) {
        const tx = event.target.transaction;
        const oldStore = tx.objectStore(STORE_NAME);
        const metaStore = tx.objectStore(META_STORE);
        oldStore.openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            metaStore.put(extractMeta(cursor.value));
            cursor.continue();
          }
        };
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveCaptureRecord(record) {
  const db = await openScreenshotDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.objectStore(META_STORE).put(extractMeta(record));
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function getCaptureRecord(id) {
  const db = await openScreenshotDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

// Var olan bir kaydın bazı alanlarını günceller (örn. autoDownload bayrağı)
async function updateCaptureRecord(id, patch) {
  const db = await openScreenshotDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const metaStore = tx.objectStore(META_STORE);
    const req = store.get(id);
    req.onsuccess = () => {
      const record = req.result;
      if (record) {
        const updated = { ...record, ...patch };
        store.put(updated);
        metaStore.put(extractMeta(updated));
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

// Kayıtlı yakalamaları yeniden eskiye doğru listeler (ağır blob'lar olmadan yalnızca üst veri + küçük resim)
async function listCaptureRecords() {
  const db = await openScreenshotDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly');
    const req = tx.objectStore(META_STORE).getAll();
    req.onsuccess = () => {
      db.close();
      const items = (req.result || []).map(extractMeta);
      items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(items);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

async function deleteCaptureRecord(id) {
  const db = await openScreenshotDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.objectStore(META_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function pruneOldCaptures(maxKeep = 10) {
  const db = await openScreenshotDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const metaStore = tx.objectStore(META_STORE);
    const req = metaStore.getAll();
    req.onsuccess = () => {
      const items = req.result || [];
      if (items.length > maxKeep) {
        items.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        const toDelete = items.slice(0, items.length - maxKeep);
        toDelete.forEach((item) => {
          store.delete(item.id);
          metaStore.delete(item.id);
        });
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
