/* MAG PDF Signer V3 — IndexedDB helper (shared inbox, FS handles, export history) */
(function (global) {
  'use strict';

  var DB_NAME = 'mag_pdf_signer_v3_db';
  var DB_VERSION = 1;

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('shared_inbox')) {
          db.createObjectStore('shared_inbox', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('fs_handles')) {
          db.createObjectStore('fs_handles', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('export_history')) {
          db.createObjectStore('export_history', { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function withStore(storeName, mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(storeName, mode);
        var store = tx.objectStore(storeName);
        var out;
        try {
          out = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = function () {
          resolve(out && out.result !== undefined ? out.result : out);
        };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function saveSharedFiles(files) {
    if (!files || !files.length) return Promise.resolve();
    var now = Date.now();
    return Promise.all(files.map(function (file, idx) {
      return file.arrayBuffer().then(function (buf) {
        return {
          id: 'share_' + now + '_' + idx + '_' + Math.random().toString(36).slice(2, 7),
          name: file.name || ('lampiran_' + (idx + 1) + '.pdf'),
          type: file.type || 'application/pdf',
          lastModified: file.lastModified || now,
          receivedAt: now,
          bytes: buf
        };
      });
    })).then(function (records) {
      return openDb().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction('shared_inbox', 'readwrite');
          var store = tx.objectStore('shared_inbox');
          records.forEach(function (rec) { store.put(rec); });
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { reject(tx.error); };
        });
      });
    });
  }

  function popSharedFiles() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('shared_inbox', 'readwrite');
        var store = tx.objectStore('shared_inbox');
        var items = [];
        var req = store.getAll();
        req.onsuccess = function () {
          items = req.result || [];
          store.clear();
        };
        tx.oncomplete = function () { resolve(items); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function saveDirectoryHandle(key, handle) {
    return withStore('fs_handles', 'readwrite', function (store) {
      return store.put({ key: key, handle: handle, savedAt: Date.now() });
    });
  }

  function getDirectoryHandle(key) {
    return withStore('fs_handles', 'readonly', function (store) {
      return store.get(key);
    }).then(function (row) { return row ? row.handle : null; });
  }

  function addExportHistory(entry) {
    return withStore('export_history', 'readwrite', function (store) {
      return store.put(entry);
    });
  }

  function getExportHistory() {
    return withStore('export_history', 'readonly', function (store) {
      return store.getAll();
    }).then(function (rows) {
      rows = rows || [];
      rows.sort(function (a, b) { return (b.exportedAt || 0) - (a.exportedAt || 0); });
      return rows;
    });
  }

  function clearExportHistory() {
    return withStore('export_history', 'readwrite', function (store) {
      return store.clear();
    });
  }

  global.MAGDB = {
    saveSharedFiles: saveSharedFiles,
    popSharedFiles: popSharedFiles,
    saveDirectoryHandle: saveDirectoryHandle,
    getDirectoryHandle: getDirectoryHandle,
    addExportHistory: addExportHistory,
    getExportHistory: getExportHistory,
    clearExportHistory: clearExportHistory
  };
})(typeof self !== 'undefined' ? self : window);
