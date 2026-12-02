/* MAG PDF Signer V3 — File System Access API (TTD AMAG Sync), Quick Downloads & ZIP Export */
(function (global) {
  'use strict';

  var CATEGORY_FOLDERS = [
    'Renewal Notice',
    'Claim Payment',
    'Pengajuan Dana',
    'Dokumen Lain'
  ];

  function isDirectoryPickerSupported() {
    return typeof global.showDirectoryPicker === 'function';
  }

  async function verifyPermission(handle, readWrite) {
    if (!handle) return false;
    var opts = { mode: readWrite ? 'readwrite' : 'read' };
    if (typeof handle.queryPermission === 'function') {
      var cur = await handle.queryPermission(opts);
      if (cur === 'granted') return true;
    }
    if (typeof handle.requestPermission === 'function') {
      var req = await handle.requestPermission(opts);
      return req === 'granted';
    }
    return false;
  }

  async function pickAmagRootFolder() {
    if (!isDirectoryPickerSupported()) {
      throw new Error(
        'Browser perangkat ini belum mendukung File System Access API (showDirectoryPicker). ' +
        'Gunakan Mode Cepat (Download / ZIP) atau Mode Arsip Subfolder (.ZIP).'
      );
    }
    var handle = await global.showDirectoryPicker({
      id: 'ttd-amag-root',
      mode: 'readwrite'
    });
    var ok = await verifyPermission(handle, true);
    if (!ok) {
      throw new Error('Izin tulis ke folder TTD AMAG tidak diberikan.');
    }
    if (global.MAGDB) {
      await global.MAGDB.saveDirectoryHandle('amag_root', handle);
    }
    return handle;
  }

  async function getSavedAmagRootFolder() {
    if (!global.MAGDB || !isDirectoryPickerSupported()) return null;
    try {
      return await global.MAGDB.getDirectoryHandle('amag_root');
    } catch (e) {
      return null;
    }
  }

  async function ensureDirPath(rootHandle, segments) {
    var cur = rootHandle;
    for (var i = 0; i < segments.length; i++) {
      cur = await cur.getDirectoryHandle(segments[i], { create: true });
    }
    return cur;
  }

  async function ensureAllExportSubfolders(rootHandle, wibDate) {
    var dateFolder = wibDate || global.MAGVault.formatWibDate(new Date());
    for (var i = 0; i < CATEGORY_FOLDERS.length; i++) {
      await ensureDirPath(rootHandle, ['Export', dateFolder, CATEGORY_FOLDERS[i]]);
    }
  }

  async function writeSignedFileToArchive(rootHandle, category, signedFileName, signedBytes, wibDate) {
    var ok = await verifyPermission(rootHandle, true);
    if (!ok) throw new Error('Izin tulis folder TTD AMAG ditolak.');
    var cat = CATEGORY_FOLDERS.indexOf(category) >= 0 ? category : 'Dokumen Lain';
    var dateFolder = wibDate || global.MAGVault.formatWibDate(new Date());
    var targetDir = await ensureDirPath(rootHandle, ['Export', dateFolder, cat]);
    var fileHandle = await targetDir.getFileHandle(signedFileName, { create: true });
    var writable = await fileHandle.createWritable();
    await writable.write(signedBytes);
    await writable.close();
    return 'Export/' + dateFolder + '/' + cat + '/' + signedFileName;
  }

  async function walkImportDir(dirHandle, relParts, results) {
    for await (var entry of dirHandle.values()) {
      if (entry.kind === 'directory') {
        await walkImportDir(entry, relParts.concat([entry.name]), results);
      } else if (entry.kind === 'file' && /\.pdf$/i.test(entry.name) && !/_SIGNED\.pdf$/i.test(entry.name)) {
        var file = await entry.getFile();
        var suggestedCategory = null;
        for (var i = 0; i < relParts.length; i++) {
          for (var c = 0; c < CATEGORY_FOLDERS.length; c++) {
            if (relParts[i].toLowerCase() === CATEGORY_FOLDERS[c].toLowerCase()) {
              suggestedCategory = CATEGORY_FOLDERS[c];
              break;
            }
          }
        }
        results.push({
          file: file,
          suggestedCategory: suggestedCategory,
          relativePath: 'Import/' + relParts.concat([entry.name]).join('/')
        });
      }
    }
  }

  async function scanImportFolder(rootHandle) {
    var ok = await verifyPermission(rootHandle, false);
    if (!ok) throw new Error('Izin baca folder TTD AMAG belum diberikan.');
    var importDir;
    try {
      importDir = await rootHandle.getDirectoryHandle('Import', { create: false });
    } catch (e) {
      return [];
    }
    var found = [];
    await walkImportDir(importDir, [], found);
    found.sort(function (a, b) { return (b.file.lastModified || 0) - (a.file.lastModified || 0); });
    return found;
  }

  function triggerBlobDownload(blob, fileName) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1500);
  }

  function downloadSinglePdf(signedFileName, signedBytes) {
    var blob = new Blob([signedBytes], { type: 'application/pdf' });
    triggerBlobDownload(blob, signedFileName);
  }

  async function downloadBatchZip(signedItems, options) {
    var opts = options || {};
    var includeSubfolders = Boolean(opts.includeSubfolders);
    var wibDate = opts.wibDate || global.MAGVault.formatWibDate(new Date());
    var zip = new global.JSZip();

    for (var i = 0; i < signedItems.length; i++) {
      var it = signedItems[i];
      var cat = CATEGORY_FOLDERS.indexOf(it.category) >= 0 ? it.category : 'Dokumen Lain';
      var pathInZip = includeSubfolders
        ? ('TTD AMAG/Export/' + wibDate + '/' + cat + '/' + it.signedFileName)
        : it.signedFileName;
      zip.file(pathInZip, it.signedBytes);
    }

    var blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } });
    var stamp = global.MAGVault.formatWibTimestamp(new Date()).replace(/[: ]/g, '-').replace('-WIB', '');
    var zipName = includeSubfolders
      ? ('TTD_AMAG_Arsip_' + wibDate + '.zip')
      : ('TTD_AMAG_Signed_' + stamp + '.zip');

    triggerBlobDownload(blob, zipName);
    return zipName;
  }

  global.MAGSync = {
    CATEGORY_FOLDERS: CATEGORY_FOLDERS,
    isDirectoryPickerSupported: isDirectoryPickerSupported,
    verifyPermission: verifyPermission,
    pickAmagRootFolder: pickAmagRootFolder,
    getSavedAmagRootFolder: getSavedAmagRootFolder,
    ensureAllExportSubfolders: ensureAllExportSubfolders,
    writeSignedFileToArchive: writeSignedFileToArchive,
    scanImportFolder: scanImportFolder,
    downloadSinglePdf: downloadSinglePdf,
    downloadBatchZip: downloadBatchZip
  };
})(window);
