const DB_NAME = 'handover_vault_demo_blobs';
const STORE_NAME = 'files';
const DB_VERSION = 1;

let dbPromise = null;

/**
 * Open the isolated Demo Mode IndexedDB store.
 * The connection is reused for the page lifetime and closed on version changes.
 * @returns {Promise<IDBDatabase>}
 */
function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser does not support local file storage. Use a current version of Chrome, Edge, or Firefox.'));
      return;
    }

    let settled = false;
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => {
      settled = true;
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      settled = true;
      dbPromise = null;
      reject(req.error || new Error('Could not open local document storage.'));
    };
    req.onblocked = () => {
      if (settled) return;
      settled = true;
      dbPromise = null;
      reject(new Error('Local document storage is busy in another tab. Close other Handover Vault tabs and try again.'));
    };
  });

  return dbPromise;
}

function runTransaction(mode, action) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(STORE_NAME, mode);
      action(tx.objectStore(STORE_NAME), tx, resolve, reject);
    } catch (error) {
      reject(error);
      return;
    }

    tx.onerror = () => reject(tx.error || new Error('Local document storage failed.'));
    tx.onabort = () => reject(tx.error || new Error('Local document storage was interrupted.'));
  }));
}

/** Store a Blob or File in the Demo Mode IndexedDB store. */
export function putBlob(key, blob) {
  if (!key || !(blob instanceof Blob)) return Promise.reject(new TypeError('A document key and valid file are required.'));
  return runTransaction('readwrite', (store, tx, resolve) => {
    store.put(blob, key);
    tx.oncomplete = () => resolve();
  });
}

/** Read a Blob from the Demo Mode IndexedDB store. */
export function getBlob(key) {
  return runTransaction('readonly', (store, tx, resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error('Could not read the stored document.'));
  });
}

/** Delete one stored demo file. */
export function deleteBlob(key) {
  return runTransaction('readwrite', (store, tx, resolve) => {
    store.delete(key);
    tx.oncomplete = () => resolve();
  });
}

/** Remove every stored demo file during a demo reset. */
export function clearAllBlobs() {
  return runTransaction('readwrite', (store, tx, resolve) => {
    store.clear();
    tx.oncomplete = () => resolve();
  });
}
