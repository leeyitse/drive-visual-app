/**
 * IndexedDB Cache Layer — Google Drive 視覺化管理 App (M1)
 *
 * 硬規則：
 * - 檔案中繼資料一律存 IndexedDB（不用 localStorage）
 * - 只存入通過雙通道白名單（通道 A / 通道 B）的檔案；電腦同步區與孤兒檔嚴禁寫入
 * - 登出或點「清除本機快取」即完整清空 IndexedDB
 */

const DB_NAME = 'drive-visual-app-cache';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_META = 'meta';

const HISTORY_DB_NAME = 'drive-visual-app-history';
const HISTORY_DB_VERSION = 1;
const STORE_HISTORY = 'history';

let dbPromise = null;
let historyDbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        const fileStore = db.createObjectStore(STORE_FILES, { keyPath: 'id' });
        fileStore.createIndex('channel', 'channel', { unique: false });
        fileStore.createIndex('modifiedTime', 'modifiedTime', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('無法開啟 IndexedDB'));
    };
  });

  return dbPromise;
}

export function openHistoryDb() {
  if (historyDbPromise) return historyDbPromise;

  historyDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(HISTORY_DB_NAME, HISTORY_DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_HISTORY)) {
        const histStore = db.createObjectStore(STORE_HISTORY, { keyPath: 'id' });
        histStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        historyDbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      historyDbPromise = null;
      reject(request.error || new Error('無法開啟整理紀錄 IndexedDB'));
    };
  });

  return historyDbPromise;
}

export async function getAllFiles() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const req = tx.objectStore(STORE_FILES).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Replaces the entire cached file set with strictly whitelisted (Channel A + B) items.
 */
export async function replaceAllFiles(whitelistedFiles) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    store.clear();

    for (const file of whitelistedFiles) {
      if (file.channel !== 'A' && file.channel !== 'B') {
        continue;
      }
      store.put(file);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getMeta(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function setMetaBatch(entries) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    for (const [key, value] of Object.entries(entries)) {
      store.put({ key, value });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllMeta() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).getAll();
    req.onsuccess = () => {
      const map = {};
      for (const item of req.result || []) {
        map[item.key] = item.value;
      }
      resolve(map);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function addHistoryEntry(entry) {
  const db = await openHistoryDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HISTORY, 'readwrite');
    tx.objectStore(STORE_HISTORY).put(entry);
    tx.oncomplete = () => resolve(entry);
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateHistoryEntry(entry) {
  return addHistoryEntry(entry);
}

export async function getAllHistory() {
  const db = await openHistoryDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HISTORY, 'readonly');
    const req = tx.objectStore(STORE_HISTORY).getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Completely wipes all cached files, metadata, and local operation history (called on sign-out or manual clear).
 */
export async function clearAllCache() {
  const [db, histDb] = await Promise.all([openDb(), openHistoryDb()]);
  await Promise.all([
    new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_FILES, STORE_META], 'readwrite');
      tx.objectStore(STORE_FILES).clear();
      tx.objectStore(STORE_META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }),
    new Promise((resolve, reject) => {
      const tx = histDb.transaction(STORE_HISTORY, 'readwrite');
      tx.objectStore(STORE_HISTORY).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }),
  ]);
}
