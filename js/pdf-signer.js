/* MAG PDF Signer V3 — Local Flattening PDF Signer & UU ITE Micro Audit Stamp */
(function (global) {
  'use strict';

  function loadImageFromDataUrl(dataUrl) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Gagal memuat gambar tanda tangan ke memori.')); };
      img.src = dataUrl;
    });
  }

  function buildSignedFileName(originalName) {
    var clean = (originalName || 'dokumen.pdf').replace(/\.pdf$/i, '');
    if (/_SIGNED$/i.test(clean)) return clean + '.pdf';
    return clean + '_SIGNED.pdf';
  }

  async function renderPageToFlattenedJpeg(pdfJsDoc, pageNum, scale, overlayFn) {
    var page = await pdfJsDoc.getPage(pageNum);
    var baseVp = page.getViewport({ scale: 1.0 });
    var vp = page.getViewport({ scale: scale });

    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    if (typeof overlayFn === 'function') {
      overlayFn(ctx, baseVp, vp, scale);
    }

    var blob = await new Promise(function (resolve) {
      canvas.toBlob(resolve, 'image/jpeg', 0.93);
    });
    var buf = await blob.arrayBuffer();
    var jpgBytes = new Uint8Array(buf);

    // Release canvas RAM immediately for batch safety (50+ files)
    canvas.width = 0;
    canvas.height = 0;

    return {
      jpgBytes: jpgBytes,
      pdfWidth: baseVp.width,
      pdfHeight: baseVp.height
    };
  }

  function drawMicroAuditStamp(ctx, baseVp, scale, timestampWib, sha256Hex) {
    var stampText = 'UU ITE AUDIT | ' + timestampWib + ' | SHA-256: ' + sha256Hex;
    var fontSizePx = Math.max(8, 5.8 * scale);
    ctx.save();
    ctx.font = '600 ' + fontSizePx.toFixed(1) + 'px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

    var textMetrics = ctx.measureText(stampText);
    var padX = 5 * scale;
    var padY = 2.5 * scale;
    var x = 12 * scale;
    var y = (baseVp.height - 8) * scale;

    // Subtle translucent white backing behind micro-stamp for crisp legibility on any document
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    ctx.fillRect(x - padX * 0.5, y - fontSizePx - padY * 0.4, textMetrics.width + padX, fontSizePx + padY * 1.1);

    ctx.fillStyle = '#334155';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(stampText, x, y);

    // Subtle security micro-border line above stamp
    ctx.strokeStyle = 'rgba(15, 41, 66, 0.25)';
    ctx.lineWidth = Math.max(0.7, 0.5 * scale);
    ctx.beginPath();
    ctx.moveTo(x - padX * 0.5, y - fontSizePx - padY * 0.6);
    ctx.lineTo(x + textMetrics.width + padX * 0.5, y - fontSizePx - padY * 0.6);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Signs & flattens PDF 100% locally in RAM.
   * Produces _SIGNED.pdf where signature + micro audit stamp are permanently merged into locked pixels.
   */
  async function signAndFlattenPdf(params) {
    var originalBytes = params.originalBytes;
    var pdfJsDoc = params.pdfJsDoc;
    var sigDataUrl = params.sigDataUrl;
    var placement = params.placement;
    var targetPageIndex = params.pageIndex || 0;
    var flattenAll = params.flattenMode === 'all'
      ? true
      : (params.flattenMode === 'signed_only' ? false : (pdfJsDoc.numPages <= 10));

    var isConstrainedMobile = typeof navigator !== 'undefined' && /Android|HarmonyOS|Mobile/i.test(navigator.userAgent || '');
    var scale = params.renderScale || (isConstrainedMobile ? 2.0 : 2.35);

    var sha256Hex = await global.MAGVault.computeSha256Hex(originalBytes);
    var timestampWib = global.MAGVault.formatWibTimestamp(new Date());
    var sigImg = await loadImageFromDataUrl(sigDataUrl);

    var outDoc;
    var targetPageNum = targetPageIndex + 1;

    function drawOverlayOnTargetPage(ctx, baseVp, vp, sc) {
      var px = placement.x * sc;
      var py = (baseVp.height - placement.y - placement.height) * sc;
      var pw = placement.width * sc;
      var ph = placement.height * sc;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sigImg, px, py, pw, ph);
      ctx.restore();

      drawMicroAuditStamp(ctx, baseVp, sc, timestampWib, sha256Hex);
    }

    if (flattenAll) {
      outDoc = await global.PDFLib.PDFDocument.create();
      for (var p = 1; p <= pdfJsDoc.numPages; p++) {
        var rendered = await renderPageToFlattenedJpeg(
          pdfJsDoc,
          p,
          scale,
          p === targetPageNum ? drawOverlayOnTargetPage : null
        );
        var jpgImg = await outDoc.embedJpg(rendered.jpgBytes);
        var newPage = outDoc.addPage([rendered.pdfWidth, rendered.pdfHeight]);
        newPage.drawImage(jpgImg, {
          x: 0,
          y: 0,
          width: rendered.pdfWidth,
          height: rendered.pdfHeight
        });
      }
    } else {
      // Load original, flatten any interactive AcroForm fields, and replace signed page with flattened raster layer
      outDoc = await global.PDFLib.PDFDocument.load(originalBytes.slice(), { ignoreEncryption: true });
      try {
        var form = outDoc.getForm();
        if (form) form.flatten();
      } catch (e) {
        // Document has no AcroForm or read-only form; safe to proceed
      }

      var signedRendered = await renderPageToFlattenedJpeg(
        pdfJsDoc,
        targetPageNum,
        scale,
        drawOverlayOnTargetPage
      );
      var signedJpg = await outDoc.embedJpg(signedRendered.jpgBytes);
      outDoc.removePage(targetPageIndex);
      var insertedPage = outDoc.insertPage(targetPageIndex, [signedRendered.pdfWidth, signedRendered.pdfHeight]);
      insertedPage.drawImage(signedJpg, {
        x: 0,
        y: 0,
        width: signedRendered.pdfWidth,
        height: signedRendered.pdfHeight
      });
    }

    // Embed UU ITE Audit Metadata
    var signedName = buildSignedFileName(params.fileName);
    outDoc.setTitle(signedName);
    outDoc.setAuthor('M. Reza Putra (PT Asuransi Multi Artha Guna, Tbk)');
    outDoc.setSubject('UU ITE Locked Audit | ' + timestampWib + ' | Original SHA-256: ' + sha256Hex);
    outDoc.setKeywords(['MAG PDF Signer V3', 'UU ITE', 'Flattened', params.category || 'Dokumen', sha256Hex]);
    outDoc.setProducer('MAG PDF Signer V3 — 100% Local & Offline');
    outDoc.setCreator('MAG PDF Signer V3');
    outDoc.setModificationDate(new Date());

    var signedBytes = await outDoc.save({ useObjectStreams: true });

    return {
      signedBytes: signedBytes,
      signedFileName: signedName,
      sha256Hex: sha256Hex,
      timestampWib: timestampWib,
      flattenedAllPages: flattenAll
    };
  }

  global.MAGPdfSigner = {
    buildSignedFileName: buildSignedFileName,
    signAndFlattenPdf: signAndFlattenPdf
  };
})(window);
