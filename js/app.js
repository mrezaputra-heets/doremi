/* MAG PDF Signer V3 — Main Application Controller (100% Local & Offline RAM Processing) */
(function (global) {
  'use strict';

  if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
    global.pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';
  }

  var state = {
    signature: null, // { pngBytes, dataUrl, width, height, aspectRatio, savedAtWib }
    studioDraft: null, // Temporary result inside studio modal
    studioSourceFile: null,
    queue: [],
    selectedId: null,
    inputModeCategory: 'auto',
    pinWarningsTop: true,
    filterStatus: 'all',
    zoomMode: 'fit', // 'fit' | number (0.5 .. 2.5)
    renderedScale: 1.0,
    currentRenderTask: null,
    amagRootHandle: null,
    isBusy: false
  };

  function $(id) { return document.getElementById(id); }

  function showToast(msg, type) {
    var box = $('toastContainer');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3800);
  }

  function updateVaultUi() {
    var btn = $('btnVaultStatus');
    if (state.signature) {
      btn.textContent = '🔓 TTD Aktif (Kunci)';
      btn.className = 'btn btn-emerald btn-sm';
    } else if (global.MAGVault.hasStoredSignature()) {
      btn.textContent = '🔐 Buka Brankas PIN';
      btn.className = 'btn btn-gold btn-sm';
    } else {
      btn.textContent = '⚠️ Belum Ada TTD (Atur)';
      btn.className = 'btn btn-gold btn-sm';
    }
  }

  function updateFolderBadge() {
    var badge = $('folderBadge');
    var btnScan = $('btnScanImport');
    if (state.amagRootHandle) {
      badge.textContent = '📁 Terhubung: ' + state.amagRootHandle.name + ' (Sync Ready)';
      badge.classList.add('connected');
      btnScan.classList.remove('hidden');
    } else if (global.MAGSync.isDirectoryPickerSupported()) {
      badge.textContent = '📁 Folder TTD AMAG belum terhubung (Mode Cepat aktif)';
      badge.classList.remove('connected');
      btnScan.classList.add('hidden');
    } else {
      badge.textContent = '📱 Perangkat mobile: Mode Cepat & Arsip Subfolder .ZIP aktif';
      badge.classList.remove('connected');
      btnScan.classList.add('hidden');
    }
  }

  function getSortedQueue() {
    var list = state.queue.slice();
    if (state.filterStatus === 'warning') {
      list = list.filter(function (it) { return it.qa && it.qa.status === 'warning'; });
    } else if (state.filterStatus === 'valid') {
      list = list.filter(function (it) { return it.qa && it.qa.status === 'valid'; });
    }

    list.sort(function (a, b) {
      if (state.pinWarningsTop) {
        var wa = a.qa && a.qa.status === 'warning' ? 1 : 0;
        var wb = b.qa && b.qa.status === 'warning' ? 1 : 0;
        if (wb !== wa) return wb - wa;
      }
      return b.sortTimestamp - a.sortTimestamp;
    });
    return list;
  }

  function getSelectedItem() {
    if (!state.selectedId) return null;
    for (var i = 0; i < state.queue.length; i++) {
      if (state.queue[i].id === state.selectedId) return state.queue[i];
    }
    return null;
  }

  function applyPlacementResult(item, res) {
    item.placementPageIndex = res.pageIndex;
    item.viewPageIndex = res.pageIndex;
    item.placement = Object.assign({}, res.placement);
    item.baseWidth = res.placement.width;
    item.baseHeight = res.placement.height;
    item.scalePct = 100;
    item.box = res.box || null;
    item.claimAlternatives = res.claimAlternatives || null;
    item.qa = res.qa;
    item.signedResult = null;
  }

  async function recomputeItemPlacement(item) {
    var aspect = state.signature ? state.signature.aspectRatio : 2.5;
    var res = await global.MAGPdfAnalyzer.computeAdaptivePlacement(item.docData, item.category, aspect);
    applyPlacementResult(item, res);
  }

  function refreshItemQa(item) {
    var pageData = item.docData.pages[item.placementPageIndex] || item.docData.pages[0];
    item.qa = global.MAGPdfAnalyzer.evaluatePlacementQA(
      pageData,
      item.placement,
      item.category,
      { box: item.box }
    );
    item.signedResult = null;
  }

  async function enqueuePdfBuffers(entries) {
    if (!entries || !entries.length) return;
    if (state.isBusy) return;
    state.isBusy = true;

    var progressWrap = $('batchProgressWrap');
    var progressText = $('batchProgressText');
    var progressPct = $('batchProgressPct');
    var progressFill = $('batchProgressFill');
    progressWrap.classList.remove('hidden');

    var addedItems = [];
    var baseTime = Date.now();

    try {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        var pct = Math.round(((i + 1) / entries.length) * 100);
        progressText.textContent = 'Menganalisis ' + (i + 1) + '/' + entries.length + ': ' + entry.name;
        progressPct.textContent = pct + '%';
        progressFill.style.width = pct + '%';

        try {
          var bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
          var docData = await global.MAGPdfAnalyzer.extractPdfDocumentData(bytes);

          var category;
          if (state.inputModeCategory !== 'auto') {
            category = state.inputModeCategory;
          } else if (entry.suggestedCategory) {
            category = entry.suggestedCategory;
          } else {
            category = global.MAGPdfAnalyzer.classifyDocument(docData.pages, entry.name).category;
          }

          var aspect = state.signature ? state.signature.aspectRatio : 2.5;
          var res = await global.MAGPdfAnalyzer.computeAdaptivePlacement(docData, category, aspect);

          var item = {
            id: 'doc_' + baseTime + '_' + i + '_' + Math.random().toString(36).slice(2, 6),
            fileName: entry.name,
            originalBytes: bytes,
            addedAt: baseTime + (entries.length - i), // Preserve batch order descending
            fileLastModified: entry.lastModified || baseTime,
            sortTimestamp: baseTime + (entries.length - i),
            docData: docData,
            category: category,
            placementPageIndex: res.pageIndex,
            viewPageIndex: res.pageIndex,
            placement: Object.assign({}, res.placement),
            baseWidth: res.placement.width,
            baseHeight: res.placement.height,
            scalePct: 100,
            box: res.box || null,
            claimAlternatives: res.claimAlternatives || null,
            qa: res.qa,
            signedResult: null
          };

          state.queue.push(item);
          addedItems.push(item);
        } catch (err) {
          showToast('Gagal membaca ' + entry.name + ': ' + err.message, 'error');
        }
      }

      if (addedItems.length > 0) {
        var sorted = getSortedQueue();
        if (sorted.length > 0) {
          state.selectedId = sorted[0].id;
        }
        showToast(addedItems.length + ' PDF berhasil dianalisis di RAM lokal.', 'success');
      }
    } finally {
      state.isBusy = false;
      progressWrap.classList.add('hidden');
      renderQueue();
      await renderSelectedPreview();
    }
  }

  async function handleFileObjects(fileList, suggestedCategoriesMap) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return f && (/\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    });
    if (!files.length) {
      showToast('Tidak ada file PDF yang valid.', 'warn');
      return;
    }

    // Sort descending by lastModified so newest are processed at top
    files.sort(function (a, b) { return (b.lastModified || 0) - (a.lastModified || 0); });

    var entries = [];
    for (var i = 0; i < files.length; i++) {
      var buf = await files[i].arrayBuffer();
      entries.push({
        name: files[i].name,
        bytes: new Uint8Array(buf),
        lastModified: files[i].lastModified || Date.now(),
        suggestedCategory: suggestedCategoriesMap ? suggestedCategoriesMap[i] : null
      });
    }
    await enqueuePdfBuffers(entries);
  }

  function renderQueue() {
    var listEl = $('queueList');
    var sorted = getSortedQueue();

    var total = state.queue.length;
    var validCount = 0;
    var warnCount = 0;
    for (var i = 0; i < state.queue.length; i++) {
      if (state.queue[i].qa && state.queue[i].qa.status === 'valid') validCount++;
      else warnCount++;
    }

    $('statTotal').textContent = total + ' File';
    $('statValid').textContent = '✓ ' + validCount;
    $('statWarn').textContent = '⚠️ ' + warnCount;

    var hasDocs = total > 0;
    $('btnSignAndZipEmail').disabled = !hasDocs;
    $('btnSignAndQuickDownload').disabled = !hasDocs;
    $('btnSignAndArchiveSubfolders').disabled = !hasDocs;

    if (!sorted.length) {
      listEl.innerHTML = '<div class="queue-empty">Belum ada dokumen pada filter ini.</div>';
      return;
    }

    listEl.innerHTML = '';
    sorted.forEach(function (item) {
      var row = document.createElement('div');
      var isWarn = item.qa && item.qa.status === 'warning';
      row.className = 'queue-item' +
        (item.id === state.selectedId ? ' active' : '') +
        (isWarn ? ' is-warning' : '');
      row.dataset.id = item.id;

      var top = document.createElement('div');
      top.className = 'queue-item-top';

      var nameEl = document.createElement('div');
      nameEl.className = 'queue-item-name';
      nameEl.textContent = item.fileName;

      var qaBadge = document.createElement('span');
      qaBadge.className = 'qa-badge ' + (isWarn ? 'warning' : 'valid');
      qaBadge.textContent = item.qa ? item.qa.badge : '✓ Posisi Valid';

      top.appendChild(nameEl);
      top.appendChild(qaBadge);

      var meta = document.createElement('div');
      meta.className = 'queue-item-meta';

      var leftMeta = document.createElement('div');
      leftMeta.style.display = 'flex';
      leftMeta.style.gap = '6px';
      leftMeta.style.flexWrap = 'wrap';

      var catTag = document.createElement('span');
      catTag.className = 'cat-tag';
      catTag.textContent = item.category;
      leftMeta.appendChild(catTag);

      if (item.signedResult) {
        var sTag = document.createElement('span');
        sTag.className = 'signed-tag';
        sTag.textContent = '✓ _SIGNED';
        leftMeta.appendChild(sTag);
      }

      var timeEl = document.createElement('span');
      timeEl.textContent = 'Hal ' + (item.placementPageIndex + 1) + '/' + item.docData.numPages;

      meta.appendChild(leftMeta);
      meta.appendChild(timeEl);

      row.appendChild(top);
      row.appendChild(meta);

      row.addEventListener('click', function () {
        state.selectedId = item.id;
        renderQueue();
        renderSelectedPreview();
      });

      listEl.appendChild(row);
    });
  }

  function updateOverlayPosition(item) {
    var sigOverlay = $('sigDragOverlay');
    var boxOverlay = $('boxGuideOverlay');
    var sigImg = $('sigOverlayImg');
    var scale = state.renderedScale;
    var pageData = item.docData.pages[item.viewPageIndex];

    if (!pageData || item.viewPageIndex !== item.placementPageIndex) {
      sigOverlay.classList.add('hidden');
      boxOverlay.classList.add('hidden');
      return;
    }

    if (item.box && item.category === 'Pengajuan Dana') {
      boxOverlay.classList.remove('hidden');
      boxOverlay.style.left = (item.box.x * scale) + 'px';
      boxOverlay.style.top = ((pageData.height - item.box.y - item.box.height) * scale) + 'px';
      boxOverlay.style.width = (item.box.width * scale) + 'px';
      boxOverlay.style.height = (item.box.height * scale) + 'px';
    } else {
      boxOverlay.classList.add('hidden');
    }

    if (state.signature && state.signature.dataUrl) {
      sigImg.src = state.signature.dataUrl;
    } else {
      // Placeholder SVG preview if vault is still locked
      sigImg.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 90">' +
        '<rect x="2" y="2" width="236" height="86" rx="8" fill="rgba(11,31,54,0.08)" stroke="#0B1F36" stroke-dasharray="6 4" stroke-width="2"/>' +
        '<text x="120" y="50" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="bold" fill="#0B1F36">TTD (Buka PIN AES)</text>' +
        '</svg>'
      );
    }

    sigOverlay.classList.remove('hidden');
    sigOverlay.classList.toggle('is-valid', item.qa && item.qa.status === 'valid');
    sigOverlay.style.left = (item.placement.x * scale) + 'px';
    sigOverlay.style.top = ((pageData.height - item.placement.y - item.placement.height) * scale) + 'px';
    sigOverlay.style.width = (item.placement.width * scale) + 'px';
    sigOverlay.style.height = (item.placement.height * scale) + 'px';
  }

  function updateInspectorUi(item) {
    var qaBox = $('qaAlertBox');
    var qaBadgeText = $('qaBadgeText');
    var qaDetailText = $('qaDetailText');
    var qaRuleNote = $('qaRuleNote');

    if (!item) {
      qaBox.classList.add('hidden');
      return;
    }

    qaBox.classList.remove('hidden', 'valid', 'warning');
    var isWarn = item.qa && item.qa.status === 'warning';
    qaBox.classList.add(isWarn ? 'warning' : 'valid');
    qaBadgeText.textContent = item.qa ? item.qa.badge : '✓ Posisi Valid';
    qaDetailText.textContent = isWarn && item.qa.issues.length
      ? item.qa.issues.join(' • ')
      : 'Siap ditandatangani & dikunci (UU ITE).';
    qaRuleNote.textContent = item.placement.ruleNote || '';

    $('scaleRange').value = String(item.scalePct || 100);
    $('scaleValLabel').textContent = (item.scalePct || 100) + '%';

    // Claim Payment 1-click toggle button
    var btnToggle = $('btnClaimToggle');
    if (item.category === 'Claim Payment' && item.claimAlternatives) {
      btnToggle.classList.remove('hidden');
      var activeMode = item.claimAlternatives.activeMode;
      btnToggle.textContent = activeMode === 'bottom_right'
        ? '📍 Kanan Bawah ⇄ Pindah Kanan Atas'
        : '📍 Kanan Atas ⇄ Pindah Kanan Bawah';
    } else {
      btnToggle.classList.add('hidden');
    }
  }

  async function renderSelectedPreview() {
    var item = getSelectedItem();
    var sorted = getSortedQueue();
    var emptyEl = $('previewEmptyState');
    var wrapEl = $('previewCanvasWrap');

    var hasItem = Boolean(item);
    $('previewCategorySelect').disabled = !hasItem;
    $('btnPrevPage').disabled = !hasItem;
    $('btnNextPage').disabled = !hasItem;
    $('btnZoomOut').disabled = !hasItem;
    $('btnZoomIn').disabled = !hasItem;
    $('btnZoomFit').disabled = !hasItem;
    $('btnNudgeLeft').disabled = !hasItem;
    $('btnNudgeUp').disabled = !hasItem;
    $('btnNudgeDown').disabled = !hasItem;
    $('btnNudgeRight').disabled = !hasItem;
    $('btnRecomputeAuto').disabled = !hasItem;
    $('scaleRange').disabled = !hasItem;
    $('btnSignCurrentOne').disabled = !hasItem;

    if (!item) {
      $('previewDocName').textContent = 'Pratinjau Dokumen';
      $('pageLabel').textContent = 'Hal -/-';
      $('zoomLabel').textContent = '100%';
      $('carouselCounter').textContent = '0 / 0';
      emptyEl.classList.remove('hidden');
      wrapEl.classList.add('hidden');
      updateInspectorUi(null);
      return;
    }

    var idxInSorted = sorted.findIndex(function (x) { return x.id === item.id; });
    $('carouselCounter').textContent = (idxInSorted >= 0 ? (idxInSorted + 1) : 1) + ' / ' + sorted.length;

    $('previewDocName').textContent = item.fileName;
    $('previewCategorySelect').value = item.category;
    $('pageLabel').textContent = 'Hal ' + (item.viewPageIndex + 1) + '/' + item.docData.numPages;

    emptyEl.classList.add('hidden');
    wrapEl.classList.remove('hidden');

    var page = await item.docData.pdfDoc.getPage(item.viewPageIndex + 1);
    var baseVp = page.getViewport({ scale: 1.0 });

    var stageW = Math.max(280, $('previewStage').clientWidth - 36);
    var scale = state.zoomMode === 'fit'
      ? Math.min(1.6, Math.max(0.45, stageW / baseVp.width))
      : state.zoomMode;

    state.renderedScale = scale;
    $('zoomLabel').textContent = Math.round(scale * 100) + '%';

    var vp = page.getViewport({ scale: scale });
    var canvas = $('pdfPreviewCanvas');

    if (state.currentRenderTask) {
      try { state.currentRenderTask.cancel(); } catch (e) {}
      state.currentRenderTask = null;
    }

    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    var renderTask = page.render({ canvasContext: ctx, viewport: vp });
    state.currentRenderTask = renderTask;
    try {
      await renderTask.promise;
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      throw err;
    } finally {
      if (state.currentRenderTask === renderTask) state.currentRenderTask = null;
    }

    updateOverlayPosition(item);
    updateInspectorUi(item);
  }

  function nudgePlacement(dx, dy) {
    var item = getSelectedItem();
    if (!item) return;
    if (item.viewPageIndex !== item.placementPageIndex) {
      item.placementPageIndex = item.viewPageIndex;
    }
    var pageData = item.docData.pages[item.placementPageIndex];
    item.placement.x = Math.max(4, Math.min(pageData.width - item.placement.width - 4, item.placement.x + dx));
    item.placement.y = Math.max(4, Math.min(pageData.height - item.placement.height - 4, item.placement.y + dy));
    item.placement.anchorFound = true;
    refreshItemQa(item);
    updateOverlayPosition(item);
    updateInspectorUi(item);
    renderQueue();
  }

  function scalePlacement(pct) {
    var item = getSelectedItem();
    if (!item) return;
    var factor = pct / 100;
    var cx = item.placement.x + item.placement.width / 2;
    var cy = item.placement.y + item.placement.height / 2;
    item.scalePct = pct;
    item.placement.width = item.baseWidth * factor;
    item.placement.height = item.baseHeight * factor;
    item.placement.x = cx - item.placement.width / 2;
    item.placement.y = cy - item.placement.height / 2;
    refreshItemQa(item);
    updateOverlayPosition(item);
    updateInspectorUi(item);
    renderQueue();
  }

  function ensureUnlockedSignature() {
    if (state.signature && state.signature.dataUrl) return true;
    if (global.MAGVault.hasStoredSignature()) {
      openUnlockModal();
      showToast('Masukkan PIN 6 digit untuk membuka tanda tangan.', 'warn');
    } else {
      openStudioModal();
      showToast('Unggah tanda tangan & buat PIN 6 digit terlebih dahulu.', 'warn');
    }
    return false;
  }

  async function processSingleSign(item, mode) {
    if (!ensureUnlockedSignature()) return;
    var flattenMode = $('chkFlattenAll').checked ? 'all' : 'signed_only';
    try {
      var res = await global.MAGPdfSigner.signAndFlattenPdf({
        originalBytes: item.originalBytes,
        pdfJsDoc: item.docData.pdfDoc,
        sigDataUrl: state.signature.dataUrl,
        placement: item.placement,
        pageIndex: item.placementPageIndex,
        fileName: item.fileName,
        category: item.category,
        flattenMode: flattenMode
      });
      item.signedResult = res;

      var targetDesc = 'Downloads';
      if (mode === 'archive' && state.amagRootHandle) {
        targetDesc = await global.MAGSync.writeSignedFileToArchive(
          state.amagRootHandle,
          item.category,
          res.signedFileName,
          res.signedBytes,
          global.MAGVault.formatWibDate(new Date())
        );
      } else {
        global.MAGSync.downloadSinglePdf(res.signedFileName, res.signedBytes);
      }

      await global.MAGDB.addExportHistory({
        id: 'exp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        signedFileName: res.signedFileName,
        category: item.category,
        timestampWib: res.timestampWib,
        sha256Hex: res.sha256Hex,
        qaStatus: item.qa ? item.qa.badge : '✓ Posisi Valid',
        exportTarget: targetDesc,
        exportedAt: Date.now()
      });

      renderQueue();
      showToast('Berhasil: ' + res.signedFileName + ' (' + targetDesc + ')', 'success');
    } catch (err) {
      showToast('Gagal menandatangani: ' + err.message, 'error');
    }
  }

  async function processBatchExport(mode) {
    if (!state.queue.length) return;
    if (!ensureUnlockedSignature()) return;
    if (state.isBusy) return;

    if (mode === 'archive' && !state.amagRootHandle && global.MAGSync.isDirectoryPickerSupported()) {
      try {
        state.amagRootHandle = await global.MAGSync.pickAmagRootFolder();
        updateFolderBadge();
      } catch (err) {
        showToast('Folder TTD AMAG belum dipilih; beralih ke arsip .ZIP 4 subfolder.', 'warn');
        mode = 'archive_zip';
      }
    } else if (mode === 'archive' && !state.amagRootHandle) {
      mode = 'archive_zip';
    }

    state.isBusy = true;
    var items = getSortedQueue();
    var flattenMode = $('chkFlattenAll').checked ? 'all' : 'signed_only';
    var progressWrap = $('batchProgressWrap');
    var progressText = $('batchProgressText');
    var progressPct = $('batchProgressPct');
    var progressFill = $('batchProgressFill');
    progressWrap.classList.remove('hidden');

    var signedList = [];
    var wibDate = global.MAGVault.formatWibDate(new Date());

    try {
      if (mode === 'archive' && state.amagRootHandle) {
        await global.MAGSync.ensureAllExportSubfolders(state.amagRootHandle, wibDate);
      }

      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var pct = Math.round(((i + 1) / items.length) * 100);
        progressText.textContent = 'Flattening ' + (i + 1) + '/' + items.length + ': ' + it.fileName;
        progressPct.textContent = pct + '%';
        progressFill.style.width = pct + '%';

        var res = await global.MAGPdfSigner.signAndFlattenPdf({
          originalBytes: it.originalBytes,
          pdfJsDoc: it.docData.pdfDoc,
          sigDataUrl: state.signature.dataUrl,
          placement: it.placement,
          pageIndex: it.placementPageIndex,
          fileName: it.fileName,
          category: it.category,
          flattenMode: flattenMode
        });
        it.signedResult = res;

        var exportTarget = mode === 'zip'
          ? 'Mode Cepat (.ZIP)'
          : (mode === 'quick' ? 'Downloads' : ('TTD AMAG/Export/' + wibDate + '/' + it.category));

        if (mode === 'archive' && state.amagRootHandle) {
          exportTarget = await global.MAGSync.writeSignedFileToArchive(
            state.amagRootHandle,
            it.category,
            res.signedFileName,
            res.signedBytes,
            wibDate
          );
        } else if (mode === 'quick') {
          global.MAGSync.downloadSinglePdf(res.signedFileName, res.signedBytes);
        }

        signedList.push({
          category: it.category,
          signedFileName: res.signedFileName,
          signedBytes: res.signedBytes
        });

        await global.MAGDB.addExportHistory({
          id: 'exp_' + Date.now() + '_' + i + '_' + Math.random().toString(36).slice(2, 6),
          signedFileName: res.signedFileName,
          category: it.category,
          timestampWib: res.timestampWib,
          sha256Hex: res.sha256Hex,
          qaStatus: it.qa ? it.qa.badge : '✓ Posisi Valid',
          exportTarget: exportTarget,
          exportedAt: Date.now() + (items.length - i)
        });
      }

      if (mode === 'zip') {
        var zipName = await global.MAGSync.downloadBatchZip(signedList, { includeSubfolders: false, wibDate: wibDate });
        showToast('Berhasil mengemas ' + signedList.length + ' PDF ke ' + zipName, 'success');
      } else if (mode === 'archive_zip') {
        var archZip = await global.MAGSync.downloadBatchZip(signedList, { includeSubfolders: true, wibDate: wibDate });
        showToast('Arsip 4 Subfolder siap: ' + archZip, 'success');
      } else if (mode === 'archive') {
        showToast('Semua ' + signedList.length + ' PDF tersimpan ke 4 subfolder TTD AMAG/Export/' + wibDate, 'success');
      } else {
        showToast('Selesai mengunduh ' + signedList.length + ' dokumen _SIGNED.pdf.', 'success');
      }
    } catch (err) {
      showToast('Kesalahan batch ekspor: ' + err.message, 'error');
    } finally {
      state.isBusy = false;
      progressWrap.classList.add('hidden');
      renderQueue();
    }
  }

  /* Modals */
  function openUnlockModal() {
    $('unlockPinError').classList.add('hidden');
    $('unlockPinInput').value = '';
    $('pinUnlockModal').classList.remove('hidden');
    setTimeout(function () { $('unlockPinInput').focus(); }, 60);
  }

  function closeUnlockModal() {
    $('pinUnlockModal').classList.add('hidden');
  }

  function openStudioModal() {
    $('sigStudioError').classList.add('hidden');
    $('setupPin1').value = '';
    $('setupPin2').value = '';
    $('sigStudioModal').classList.remove('hidden');
  }

  function closeStudioModal() {
    $('sigStudioModal').classList.add('hidden');
  }

  async function refreshStudioPreview() {
    if (!state.studioSourceFile) return;
    var sens = Number($('bgSensRange').value);
    var boost = Number($('inkBoostRange').value) / 100;
    $('bgSensVal').textContent = String(sens);
    $('inkBoostVal').textContent = boost.toFixed(2) + 'x';

    try {
      var res = await global.MAGSignatureProcessor.processSignatureImage(state.studioSourceFile, {
        sensitivity: sens,
        inkBoost: boost
      });
      state.studioDraft = res;
      $('sigPreviewPlaceholder').classList.add('hidden');
      var img = $('sigStudioPreviewImg');
      img.src = res.dataUrl;
      img.classList.remove('hidden');
      $('sigStudioStats').textContent =
        'RGBA Transparan • Dimensi crop: ' + res.width + '×' + res.height + ' px • ' +
        res.stats.transparentRatio + '% latar putih dihapus bersih.';
      $('btnSaveEncryptedSig').disabled = false;
      $('sigStudioError').classList.add('hidden');
    } catch (err) {
      $('sigStudioError').textContent = err.message;
      $('sigStudioError').classList.remove('hidden');
      $('btnSaveEncryptedSig').disabled = true;
    }
  }

  async function openHistoryModal() {
    var listEl = $('historyList');
    var rows = await global.MAGDB.getExportHistory();
    if (!rows.length) {
      listEl.innerHTML = '<div style="color:#64748B;text-align:center;padding:24px;">Belum ada riwayat penandatanganan.</div>';
    } else {
      listEl.innerHTML = '';
      rows.forEach(function (r) {
        var row = document.createElement('div');
        row.className = 'history-row';
        row.innerHTML =
          '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">' +
            '<strong>' + escapeHtml(r.signedFileName) + '</strong>' +
            '<span class="cat-tag">' + escapeHtml(r.category) + ' • ' + escapeHtml(r.qaStatus) + '</span>' +
          '</div>' +
          '<div style="color:#334155;">Waktu: <strong>' + escapeHtml(r.timestampWib) + '</strong> • Tujuan: ' + escapeHtml(r.exportTarget) + '</div>' +
          '<div class="mono-hash">SHA-256 Asli: ' + escapeHtml(r.sha256Hex) + '</div>';
        listEl.appendChild(row);
      });
    }
    $('historyModal').classList.remove('hidden');
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function setupDragOverlay() {
    var overlay = $('sigDragOverlay');
    var dragging = false;
    var startX = 0, startY = 0, origPdfX = 0, origPdfY = 0;

    overlay.addEventListener('pointerdown', function (e) {
      var item = getSelectedItem();
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      origPdfX = item.placement.x;
      origPdfY = item.placement.y;
      if (overlay.setPointerCapture) overlay.setPointerCapture(e.pointerId);
    });

    overlay.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var item = getSelectedItem();
      if (!item) return;
      var sc = state.renderedScale || 1;
      var dxPdf = (e.clientX - startX) / sc;
      var dyPdf = -(e.clientY - startY) / sc;
      var pg = item.docData.pages[item.placementPageIndex];
      item.placement.x = Math.max(4, Math.min(pg.width - item.placement.width - 4, origPdfX + dxPdf));
      item.placement.y = Math.max(4, Math.min(pg.height - item.placement.height - 4, origPdfY + dyPdf));
      item.placement.anchorFound = true;
      updateOverlayPosition(item);
    });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      var item = getSelectedItem();
      if (item) {
        refreshItemQa(item);
        updateOverlayPosition(item);
        updateInspectorUi(item);
        renderQueue();
      }
    }

    overlay.addEventListener('pointerup', endDrag);
    overlay.addEventListener('pointercancel', endDrag);

    $('pdfPreviewCanvas').addEventListener('dblclick', function (e) {
      var item = getSelectedItem();
      if (!item) return;
      var rect = e.target.getBoundingClientRect();
      var sc = state.renderedScale || 1;
      var pg = item.docData.pages[item.viewPageIndex];
      var clickPdfX = (e.clientX - rect.left) / sc;
      var clickPdfY = pg.height - ((e.clientY - rect.top) / sc);
      item.placementPageIndex = item.viewPageIndex;
      item.placement.x = Math.max(4, Math.min(pg.width - item.placement.width - 4, clickPdfX - item.placement.width / 2));
      item.placement.y = Math.max(4, Math.min(pg.height - item.placement.height - 4, clickPdfY - item.placement.height / 2));
      item.placement.anchorFound = true;
      refreshItemQa(item);
      updateOverlayPosition(item);
      updateInspectorUi(item);
      renderQueue();
    });
  }

  function setupMobileCarouselSwipe() {
    var stage = $('previewStage');
    var touchStartX = null;
    var touchStartY = null;

    stage.addEventListener('touchstart', function (e) {
      if (e.target && e.target.closest && e.target.closest('#sigDragOverlay')) return;
      if (e.touches.length === 1) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      }
    }, { passive: true });

    stage.addEventListener('touchend', function (e) {
      if (touchStartX === null || !e.changedTouches.length) return;
      var dx = e.changedTouches[0].clientX - touchStartX;
      var dy = e.changedTouches[0].clientY - touchStartY;
      touchStartX = null;
      touchStartY = null;
      if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        stepCarousel(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  function stepCarousel(delta) {
    var sorted = getSortedQueue();
    if (!sorted.length) return;
    var idx = sorted.findIndex(function (x) { return x.id === state.selectedId; });
    if (idx < 0) idx = 0;
    var nextIdx = (idx + delta + sorted.length) % sorted.length;
    state.selectedId = sorted[nextIdx].id;
    renderQueue();
    renderSelectedPreview();
  }

  function bindEvents() {
    // Dropzone & multi-file picker
    var dz = $('dropzoneBox');
    var input = $('pdfFileInput');
    $('btnPickPdfs').addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function (e) {
      handleFileObjects(e.target.files);
      e.target.value = '';
    });

    dz.addEventListener('dragover', function (e) {
      e.preventDefault();
      dz.classList.add('drag-over');
    });
    dz.addEventListener('dragleave', function () { dz.classList.remove('drag-over'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault();
      dz.classList.remove('drag-over');
      if (e.dataTransfer && e.dataTransfer.files) {
        handleFileObjects(e.dataTransfer.files);
      }
    });

    // 4 Category quick menu
    document.querySelectorAll('.cat-pill').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.cat-pill').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.inputModeCategory = btn.dataset.cat;
      });
    });

    // Vault & Studio
    $('btnVaultStatus').addEventListener('click', function () {
      if (state.signature) {
        state.signature = null;
        updateVaultUi();
        renderSelectedPreview();
        showToast('Brankas tanda tangan dikunci (dihapus dari RAM).', 'warn');
      } else if (global.MAGVault.hasStoredSignature()) {
        openUnlockModal();
      } else {
        openStudioModal();
      }
    });
    $('btnSetupSignature').addEventListener('click', openStudioModal);
    $('btnClosePinModal').addEventListener('click', closeUnlockModal);
    $('btnCloseStudioModal').addEventListener('click', closeStudioModal);
    $('btnOpenStudioFromUnlock').addEventListener('click', function () {
      closeUnlockModal();
      openStudioModal();
    });

    $('pinUnlockForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var pin = $('unlockPinInput').value.trim();
      try {
        var unlocked = await global.MAGVault.unlockEncryptedSignature(pin);
        state.signature = unlocked;
        closeUnlockModal();
        updateVaultUi();
        // Re-fit queued items using exact signature aspectRatio
        for (var i = 0; i < state.queue.length; i++) {
          await recomputeItemPlacement(state.queue[i]);
        }
        renderQueue();
        await renderSelectedPreview();
        showToast('Tanda tangan dibuka ke RAM lokal.', 'success');
      } catch (err) {
        $('unlockPinError').textContent = err.message;
        $('unlockPinError').classList.remove('hidden');
      }
    });

    $('sigUploadInput').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      state.studioSourceFile = file;
      refreshStudioPreview();
    });
    $('bgSensRange').addEventListener('input', refreshStudioPreview);
    $('inkBoostRange').addEventListener('input', refreshStudioPreview);

    $('sigStudioForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var errEl = $('sigStudioError');
      errEl.classList.add('hidden');
      try {
        if (!state.studioDraft) throw new Error('Unggah gambar tanda tangan terlebih dahulu.');
        var p1 = $('setupPin1').value.trim();
        var p2 = $('setupPin2').value.trim();
        if (p1 !== p2) throw new Error('Konfirmasi PIN 6 digit tidak sama.');

        await global.MAGVault.saveEncryptedSignature(p1, state.studioDraft.pngBytes, {
          width: state.studioDraft.width,
          height: state.studioDraft.height,
          aspectRatio: state.studioDraft.aspectRatio
        });
        state.signature = {
          pngBytes: state.studioDraft.pngBytes,
          dataUrl: state.studioDraft.dataUrl,
          width: state.studioDraft.width,
          height: state.studioDraft.height,
          aspectRatio: state.studioDraft.aspectRatio
        };
        closeStudioModal();
        updateVaultUi();
        for (var i = 0; i < state.queue.length; i++) {
          await recomputeItemPlacement(state.queue[i]);
        }
        renderQueue();
        await renderSelectedPreview();
        showToast('Tanda tangan transparan terenkripsi AES tersimpan di perangkat.', 'success');
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    });

    // TTD AMAG Folder Sync
    $('btnPickFolder').addEventListener('click', async function () {
      try {
        state.amagRootHandle = await global.MAGSync.pickAmagRootFolder();
        updateFolderBadge();
        showToast('Folder TTD AMAG terhubung: ' + state.amagRootHandle.name, 'success');
      } catch (err) {
        showToast(err.message, 'warn');
      }
    });

    $('btnScanImport').addEventListener('click', async function () {
      if (!state.amagRootHandle) return;
      try {
        var found = await global.MAGSync.scanImportFolder(state.amagRootHandle);
        if (!found.length) {
          showToast('Tidak ada PDF baru di folder TTD AMAG/Import.', 'warn');
          return;
        }
        var files = found.map(function (x) { return x.file; });
        var catMap = found.map(function (x) { return x.suggestedCategory; });
        await handleFileObjects(files, catMap);
      } catch (err) {
        showToast('Gagal memindai folder Import: ' + err.message, 'error');
      }
    });

    // Queue controls
    $('btnToggleSortMode').addEventListener('click', function () {
      state.pinWarningsTop = !state.pinWarningsTop;
      $('btnToggleSortMode').textContent = state.pinWarningsTop ? '📌 Pin ⚠️ di Atas' : '🕒 Murni Terbaru';
      renderQueue();
    });
    $('queueFilter').addEventListener('change', function (e) {
      state.filterStatus = e.target.value;
      renderQueue();
    });
    $('btnClearQueue').addEventListener('click', function () {
      state.queue.forEach(function (it) {
        try { if (it.docData && it.docData.pdfDoc) it.docData.pdfDoc.destroy(); } catch (e) {}
      });
      state.queue = [];
      state.selectedId = null;
      renderQueue();
      renderSelectedPreview();
    });

    // Preview toolbar
    $('previewCategorySelect').addEventListener('change', async function (e) {
      var item = getSelectedItem();
      if (!item) return;
      item.category = e.target.value;
      await recomputeItemPlacement(item);
      renderQueue();
      await renderSelectedPreview();
    });

    $('btnClaimToggle').addEventListener('click', function () {
      var item = getSelectedItem();
      if (!item || !item.claimAlternatives) return;
      var nextMode = item.claimAlternatives.activeMode === 'bottom_right' ? 'top_right' : 'bottom_right';
      item.claimAlternatives.activeMode = nextMode;
      var chosen = item.claimAlternatives[nextMode];
      item.placement = Object.assign({}, chosen);
      item.baseWidth = chosen.width;
      item.baseHeight = chosen.height;
      item.scalePct = 100;
      item.viewPageIndex = item.placementPageIndex;
      refreshItemQa(item);
      renderQueue();
      renderSelectedPreview();
    });

    $('btnPrevPage').addEventListener('click', function () {
      var item = getSelectedItem();
      if (!item || item.viewPageIndex <= 0) return;
      item.viewPageIndex--;
      renderSelectedPreview();
    });
    $('btnNextPage').addEventListener('click', function () {
      var item = getSelectedItem();
      if (!item || item.viewPageIndex >= item.docData.numPages - 1) return;
      item.viewPageIndex++;
      renderSelectedPreview();
    });

    $('btnZoomIn').addEventListener('click', function () {
      state.zoomMode = Math.min(2.4, (state.renderedScale || 1) + 0.2);
      renderSelectedPreview();
    });
    $('btnZoomOut').addEventListener('click', function () {
      state.zoomMode = Math.max(0.45, (state.renderedScale || 1) - 0.2);
      renderSelectedPreview();
    });
    $('btnZoomFit').addEventListener('click', function () {
      state.zoomMode = 'fit';
      renderSelectedPreview();
    });

    // Mobile carousel buttons
    $('btnCarouselPrev').addEventListener('click', function () { stepCarousel(-1); });
    $('btnCarouselNext').addEventListener('click', function () { stepCarousel(1); });

    // Fine tune controls
    $('btnNudgeLeft').addEventListener('click', function () { nudgePlacement(-5, 0); });
    $('btnNudgeRight').addEventListener('click', function () { nudgePlacement(5, 0); });
    $('btnNudgeUp').addEventListener('click', function () { nudgePlacement(0, 5); });
    $('btnNudgeDown').addEventListener('click', function () { nudgePlacement(0, -5); });
    $('scaleRange').addEventListener('input', function (e) {
      scalePlacement(Number(e.target.value));
    });
    $('btnRecomputeAuto').addEventListener('click', async function () {
      var item = getSelectedItem();
      if (!item) return;
      await recomputeItemPlacement(item);
      renderQueue();
      await renderSelectedPreview();
    });

    // Sign & Export
    $('btnSignCurrentOne').addEventListener('click', function () {
      var item = getSelectedItem();
      if (item) processSingleSign(item, 'quick');
    });
    $('btnSignAndZipEmail').addEventListener('click', function () { processBatchExport('zip'); });
    $('btnSignAndQuickDownload').addEventListener('click', function () { processBatchExport('quick'); });
    $('btnSignAndArchiveSubfolders').addEventListener('click', function () { processBatchExport('archive'); });

    // History modal
    $('btnHistory').addEventListener('click', openHistoryModal);
    $('btnCloseHistoryModal').addEventListener('click', function () { $('historyModal').classList.add('hidden'); });
    $('btnClearHistory').addEventListener('click', async function () {
      await global.MAGDB.clearExportHistory();
      openHistoryModal();
    });

    setupDragOverlay();
    setupMobileCarouselSwipe();
  }

  async function init() {
    bindEvents();
    updateVaultUi();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }

    // Restore saved TTD AMAG folder handle if available
    var savedHandle = await global.MAGSync.getSavedAmagRootFolder();
    if (savedHandle) {
      state.amagRootHandle = savedHandle;
    }
    updateFolderBadge();

    // Check Web Share Target inbox (Android / HarmonyOS email PDF shares)
    try {
      var sharedItems = await global.MAGDB.popSharedFiles();
      if (sharedItems && sharedItems.length) {
        sharedItems.sort(function (a, b) { return (b.lastModified || 0) - (a.lastModified || 0); });
        await enqueuePdfBuffers(sharedItems.map(function (s) {
          return {
            name: s.name,
            bytes: new Uint8Array(s.bytes),
            lastModified: s.lastModified
          };
        }));
      }
    } catch (e) {
      // Ignore empty share inbox
    }

    // Prompt PIN unlock or signature setup smoothly on startup
    if (global.MAGVault.hasStoredSignature()) {
      openUnlockModal();
    } else {
      openStudioModal();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
