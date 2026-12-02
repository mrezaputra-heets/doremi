/* MAG PDF Signer V3 — Adaptive PDF Layout Analyzer, Auto-Classifier & QA Self-Check Engine */
(function (global) {
  'use strict';

  var CATEGORIES = [
    'Renewal Notice',
    'Claim Payment',
    'Pengajuan Dana',
    'Dokumen Lain'
  ];

  var NAME_REGEX = /(?:m\.?\s*|muhammad\s+)?reza\s+putra(?:\s*,?\s*(?:s\.?[a-z]{1,5}\.?|m\.?[a-z]{1,5}\.?|a\.?a\.?a\.?i\.?k\.?|a\.?c\.?i\.?i\.?|c\.?h\.?r\.?m\.?|[a-z]{2,6}\.?))*/i;
  var COMPANY_REGEX = /pt\.?\s*asuransi\s+multi\s+artha\s+guna(?:\s*,?\s*tbk\.?)?/i;
  var HORMAT_REGEX = /hormat\s+kami/i;
  var DISETUJUI_REGEX = /(?:disetujui|menyetujui|approved\s+by)/i;
  var TOTAL_REGEX = /\b(?:grand\s+)?total(?:\s+(?:claim|payment|pembayaran|klaim|net|amount))?\b/i;

  function mulMatrix(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }

  function applyMatrix(m, x, y) {
    return [
      m[0] * x + m[2] * y + m[4],
      m[1] * x + m[3] * y + m[5]
    ];
  }

  function groupTextItemsIntoLines(items) {
    if (!items || !items.length) return [];
    var sorted = items.slice().sort(function (a, b) {
      if (Math.abs(b.baselineY - a.baselineY) > 3.2) return b.baselineY - a.baselineY;
      return a.x - b.x;
    });

    var lines = [];
    for (var i = 0; i < sorted.length; i++) {
      var it = sorted[i];
      var placed = false;
      for (var j = lines.length - 1; j >= 0 && j >= lines.length - 6; j--) {
        var ln = lines[j];
        var tol = Math.max(3.5, Math.min(ln.height, it.height) * 0.45);
        if (Math.abs(ln.baselineY - it.baselineY) <= tol) {
          ln.items.push(it);
          ln.x = Math.min(ln.x, it.x);
          ln.right = Math.max(ln.right, it.right);
          ln.bottom = Math.min(ln.bottom, it.bottom);
          ln.top = Math.max(ln.top, it.top);
          ln.height = ln.top - ln.bottom;
          placed = true;
          break;
        }
      }
      if (!placed) {
        lines.push({
          items: [it],
          baselineY: it.baselineY,
          x: it.x,
          right: it.right,
          bottom: it.bottom,
          top: it.top,
          height: it.height,
          text: ''
        });
      }
    }

    for (var k = 0; k < lines.length; k++) {
      lines[k].items.sort(function (a, b) { return a.x - b.x; });
      var joined = '';
      var prevRight = null;
      for (var m = 0; m < lines[k].items.length; m++) {
        var chunk = lines[k].items[m];
        if (prevRight !== null && (chunk.x - prevRight) > Math.max(1.8, chunk.fontSize * 0.18)) {
          joined += ' ';
        }
        joined += chunk.str;
        prevRight = chunk.right;
      }
      lines[k].text = joined.replace(/\s+/g, ' ').trim();
    }

    return lines.filter(function (l) { return l.text.length > 0; });
  }

  function extractVectorLines(opList, viewport) {
    var OPS = global.pdfjsLib.OPS;
    var hLines = [];
    var vLines = [];
    var rects = [];

    var ctm = viewport.transform.slice();
    var stack = [];
    var curSegments = [];
    var curX = 0, curY = 0, startX = 0, startY = 0;

    function toNorm(vx, vy) {
      return { x: vx, y: viewport.height - vy };
    }

    function pushSegment(x1, y1, x2, y2) {
      var p1 = applyMatrix(ctm, x1, y1);
      var p2 = applyMatrix(ctm, x2, y2);
      var n1 = toNorm(p1[0], p1[1]);
      var n2 = toNorm(p2[0], p2[1]);
      curSegments.push({ x1: n1.x, y1: n1.y, x2: n2.x, y2: n2.y, isRect: false });
    }

    function pushRect(rx, ry, rw, rh) {
      var p1 = applyMatrix(ctm, rx, ry);
      var p2 = applyMatrix(ctm, rx + rw, ry + rh);
      var n1 = toNorm(p1[0], p1[1]);
      var n2 = toNorm(p2[0], p2[1]);
      var minX = Math.min(n1.x, n2.x);
      var maxX = Math.max(n1.x, n2.x);
      var minY = Math.min(n1.y, n2.y);
      var maxY = Math.max(n1.y, n2.y);
      curSegments.push({ isRect: true, minX: minX, maxX: maxX, minY: minY, maxY: maxY });
    }

    function commitPath(isStroke, isFill) {
      for (var i = 0; i < curSegments.length; i++) {
        var s = curSegments[i];
        if (s.isRect) {
          var w = s.maxX - s.minX;
          var h = s.maxY - s.minY;
          if (isStroke && w >= 6 && h >= 6) {
            rects.push({ x1: s.minX, x2: s.maxX, y1: s.minY, y2: s.maxY, w: w, h: h });
            hLines.push({ y: s.minY, x1: s.minX, x2: s.maxX });
            hLines.push({ y: s.maxY, x1: s.minX, x2: s.maxX });
            vLines.push({ x: s.minX, y1: s.minY, y2: s.maxY });
            vLines.push({ x: s.maxX, y1: s.minY, y2: s.maxY });
          } else if (isFill) {
            // Thin filled rects are commonly used as table borders in Crystal Reports / Excel PDFs
            if (h <= 3.5 && w >= 10) {
              hLines.push({ y: (s.minY + s.maxY) / 2, x1: s.minX, x2: s.maxX });
            } else if (w <= 3.5 && h >= 10) {
              vLines.push({ x: (s.minX + s.maxX) / 2, y1: s.minY, y2: s.maxY });
            } else if (w >= 14 && h >= 14) {
              // Ignore large shaded background rects unless bordered
            }
          }
        } else if (isStroke) {
          var dx = Math.abs(s.x2 - s.x1);
          var dy = Math.abs(s.y2 - s.y1);
          if (dy <= 2.5 && dx >= 10) {
            hLines.push({
              y: (s.y1 + s.y2) / 2,
              x1: Math.min(s.x1, s.x2),
              x2: Math.max(s.x1, s.x2)
            });
          } else if (dx <= 2.5 && dy >= 10) {
            vLines.push({
              x: (s.x1 + s.x2) / 2,
              y1: Math.min(s.y1, s.y2),
              y2: Math.max(s.y1, s.y2)
            });
          }
        }
      }
      curSegments = [];
    }

    var fnArray = opList.fnArray;
    var argsArray = opList.argsArray;

    for (var i = 0; i < fnArray.length; i++) {
      var fn = fnArray[i];
      var args = argsArray[i];

      if (fn === OPS.save) {
        stack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        if (stack.length) ctm = stack.pop();
      } else if (fn === OPS.transform && args && args.length === 6) {
        ctm = mulMatrix(ctm, args);
      } else if (fn === OPS.moveTo && args) {
        curX = args[0]; curY = args[1];
        startX = curX; startY = curY;
      } else if (fn === OPS.lineTo && args) {
        pushSegment(curX, curY, args[0], args[1]);
        curX = args[0]; curY = args[1];
      } else if (fn === OPS.closePath) {
        pushSegment(curX, curY, startX, startY);
        curX = startX; curY = startY;
      } else if (fn === OPS.rectangle && args) {
        pushRect(args[0], args[1], args[2], args[3]);
      } else if (fn === OPS.constructPath && args) {
        var subOps = args[0] || [];
        var coords = args[1] || [];
        var ci = 0;
        for (var si = 0; si < subOps.length; si++) {
          var sop = subOps[si];
          if (sop === OPS.moveTo) {
            curX = coords[ci++]; curY = coords[ci++];
            startX = curX; startY = curY;
          } else if (sop === OPS.lineTo) {
            var nx = coords[ci++], ny = coords[ci++];
            pushSegment(curX, curY, nx, ny);
            curX = nx; curY = ny;
          } else if (sop === OPS.curveTo) {
            ci += 4;
            curX = coords[ci++]; curY = coords[ci++];
          } else if (sop === OPS.curveTo2 || sop === OPS.curveTo3) {
            ci += 2;
            curX = coords[ci++]; curY = coords[ci++];
          } else if (sop === OPS.closePath) {
            pushSegment(curX, curY, startX, startY);
            curX = startX; curY = startY;
          } else if (sop === OPS.rectangle) {
            var rx = coords[ci++], ry = coords[ci++], rw = coords[ci++], rh = coords[ci++];
            pushRect(rx, ry, rw, rh);
          }
        }
      } else if (fn === OPS.stroke || fn === OPS.closeStroke) {
        commitPath(true, false);
      } else if (fn === OPS.fill || fn === OPS.eoFill) {
        commitPath(false, true);
      } else if (fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) {
        commitPath(true, true);
      } else if (fn === OPS.endPath) {
        curSegments = [];
      }
    }

    return { hLines: hLines, vLines: vLines, rects: rects };
  }

  var sharedWorker = null;
  function getSharedWorker() {
    if (!sharedWorker && global.pdfjsLib && global.pdfjsLib.PDFWorker) {
      sharedWorker = new global.pdfjsLib.PDFWorker({ name: 'mag-pdf-worker' });
    }
    return sharedWorker;
  }

  async function extractPdfDocumentData(pdfBytes) {
    var loadingTask = global.pdfjsLib.getDocument({
      data: pdfBytes.slice(),
      worker: getSharedWorker(),
      verbosity: 0
    });
    var pdfDoc = await loadingTask.promise;
    var pages = [];

    for (var p = 1; p <= pdfDoc.numPages; p++) {
      var page = await pdfDoc.getPage(p);
      var viewport = page.getViewport({ scale: 1.0 });
      var textContent = await page.getTextContent();
      var opList = await page.getOperatorList();

      var items = [];
      for (var i = 0; i < textContent.items.length; i++) {
        var it = textContent.items[i];
        if (!it.str || !it.str.trim()) continue;
        var tx = global.pdfjsLib.Util.transform(viewport.transform, it.transform);
        var vx = tx[4];
        var vy = tx[5];
        var fontSize = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || it.height || 10;
        var w = Math.max(2, Math.abs(it.width) * viewport.scale);
        var baselineY = viewport.height - vy;
        var bottom = baselineY - fontSize * 0.22;
        var top = baselineY + fontSize * 0.85;
        items.push({
          str: it.str,
          x: vx,
          right: vx + w,
          baselineY: baselineY,
          bottom: bottom,
          top: top,
          height: top - bottom,
          width: w,
          fontSize: fontSize
        });
      }

      var lines = groupTextItemsIntoLines(items);
      var vectors = extractVectorLines(opList, viewport);
      var fullText = lines.map(function (l) { return l.text; }).join('\n');

      pages.push({
        pageIndex: p - 1,
        pageNumber: p,
        width: viewport.width,
        height: viewport.height,
        items: items,
        lines: lines,
        vectors: vectors,
        fullText: fullText
      });
    }

    return {
      pdfDoc: pdfDoc,
      numPages: pdfDoc.numPages,
      pages: pages
    };
  }

  /**
   * Pixel fallback for rasterized or complex PDFs when vector borders around Pengajuan Dana box are missing.
   */
  async function detectBoxFromRenderedPixels(pdfDoc, pageData, anchorLine) {
    try {
      var page = await pdfDoc.getPage(pageData.pageNumber);
      var scale = 1.5;
      var viewport = page.getViewport({ scale: scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: viewport }).promise;

      var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      var cw = canvas.width;
      var ch = canvas.height;

      function isDark(px, py) {
        if (px < 0 || py < 0 || px >= cw || py >= ch) return false;
        var idx = (py * cw + px) * 4;
        return (imgData[idx] * 0.299 + imgData[idx + 1] * 0.587 + imgData[idx + 2] * 0.114) < 165;
      }

      // Scan upward from anchor topY for dark horizontal border runs, and outward for vertical borders
      var anchorCx = Math.round(((anchorLine.x + anchorLine.right) / 2) * scale);
      var anchorTopPx = Math.round((pageData.height - anchorLine.top) * scale);

      var foundH = [];
      for (var py = Math.max(4, anchorTopPx - 2); py >= Math.max(4, anchorTopPx - Math.round(160 * scale)); py--) {
        var darkRun = 0;
        for (var sx = Math.max(0, anchorCx - Math.round(90 * scale)); sx <= Math.min(cw - 1, anchorCx + Math.round(90 * scale)); sx++) {
          if (isDark(sx, py)) darkRun++;
        }
        if (darkRun >= Math.round(95 * scale)) {
          var pdfY = pageData.height - (py / scale);
          if (!foundH.length || Math.abs(foundH[foundH.length - 1] - pdfY) > 6) {
            foundH.push(pdfY);
          }
        }
      }

      var probeMidPy = Math.max(4, anchorTopPx - Math.round(35 * scale));
      var leftX = null, rightX = null;
      for (var lx = anchorCx; lx >= Math.max(4, anchorCx - Math.round(180 * scale)); lx--) {
        var vCountL = 0;
        for (var dy = -Math.round(18 * scale); dy <= Math.round(18 * scale); dy++) {
          if (isDark(lx, probeMidPy + dy)) vCountL++;
        }
        if (vCountL >= Math.round(28 * scale)) { leftX = lx / scale; break; }
      }
      for (var rx = anchorCx; rx <= Math.min(cw - 4, anchorCx + Math.round(180 * scale)); rx++) {
        var vCountR = 0;
        for (var dy2 = -Math.round(18 * scale); dy2 <= Math.round(18 * scale); dy2++) {
          if (isDark(rx, probeMidPy + dy2)) vCountR++;
        }
        if (vCountR >= Math.round(28 * scale)) { rightX = rx / scale; break; }
      }

      canvas.width = 0; canvas.height = 0;

      if (leftX !== null && rightX !== null && foundH.length >= 1) {
        return {
          leftX: leftX,
          rightX: rightX,
          hLinesY: foundH
        };
      }
    } catch (e) {
      // Fallback ignored safely
    }
    return null;
  }

  function classifyDocument(pages, fileName) {
    var allText = (fileName || '') + '\n' + pages.map(function (p) { return p.fullText; }).join('\n');
    var lower = allText.toLowerCase();

    var scores = {
      'Renewal Notice': 0,
      'Claim Payment': 0,
      'Pengajuan Dana': 0,
      'Dokumen Lain': 1
    };

    if (/renewal\s*notice|perpanjangan\s*polis|jatuh\s*tempo\s*polis/.test(lower)) scores['Renewal Notice'] += 8;
    if (COMPANY_REGEX.test(allText) && HORMAT_REGEX.test(allText)) scores['Renewal Notice'] += 5;
    if (/polis\s*no|no\.?\s*polis|tertanggung|insured/.test(lower)) scores['Renewal Notice'] += 2;

    if (/claim\s*payment|pembayaran\s*klaim|claim\s*voucher|loss\s*date|claim\s*no/.test(lower)) scores['Claim Payment'] += 8;
    if (/\btotal\b/.test(lower) && /\bpage\b/.test(lower) && /\buser\b/.test(lower)) scores['Claim Payment'] += 5;
    if (/claim/.test(lower) && /payment/.test(lower)) scores['Claim Payment'] += 4;

    if (/pengajuan\s*dana|permohonan\s*dana|cash\s*advance|reimbursement|kasbon|voucher\s*pengeluaran/.test(lower)) scores['Pengajuan Dana'] += 8;
    if (DISETUJUI_REGEX.test(allText) && NAME_REGEX.test(allText)) scores['Pengajuan Dana'] += 5;
    if (/diajukan|diperiksa|diketahui|disetujui/.test(lower)) scores['Pengajuan Dana'] += 3;

    var bestCat = 'Dokumen Lain';
    var bestScore = scores['Dokumen Lain'];
    for (var i = 0; i < CATEGORIES.length; i++) {
      var c = CATEGORIES[i];
      if (scores[c] > bestScore) {
        bestScore = scores[c];
        bestCat = c;
      }
    }
    return {
      category: bestCat,
      scores: scores
    };
  }

  function fitSignatureInBox(box, sigAspect, marginRatio) {
    var padX = box.width * marginRatio;
    var padY = box.height * marginRatio;
    var innerW = Math.max(12, box.width - 2 * padX);
    var innerH = Math.max(10, box.height - 2 * padY);

    var w = innerW;
    var h = w / sigAspect;
    if (h > innerH) {
      h = innerH;
      w = h * sigAspect;
    }
    var x = box.x + padX + (innerW - w) / 2;
    var y = box.y + padY + (innerH - h) / 2;
    return { x: x, y: y, width: w, height: h };
  }

  function evaluatePlacementQA(pageData, placement, category, extraInfo) {
    var issues = [];
    var margin = 12;

    if (!placement) {
      return {
        status: 'warning',
        badge: '⚠️ Cek Posisi',
        issues: ['Posisi tanda tangan belum ditentukan.']
      };
    }

    if (!placement.anchorFound) {
      issues.push(placement.anchorReason || 'Teks/garis jangkar utama tidak ditemukan otomatis.');
    }

    if (
      placement.x < margin ||
      placement.y < margin ||
      placement.x + placement.width > pageData.width - margin ||
      placement.y + placement.height > pageData.height - margin
    ) {
      issues.push('Tanda tangan keluar atau terlalu dekat dengan batas tepi kertas.');
    }

    if (placement.height < 16 || placement.width < 28) {
      issues.push('Ukuran tanda tangan terlalu kecil (' + Math.round(placement.height) + ' pt); cek ruang kosong.');
    }

    if (extraInfo && extraInfo.box) {
      var b = extraInfo.box;
      if (
        placement.x < b.x + 1 ||
        placement.y < b.y + 1 ||
        placement.x + placement.width > b.x + b.width - 1 ||
        placement.y + placement.height > b.y + b.height - 1
      ) {
        issues.push('Tanda tangan menyentuh atau melewati garis kotak persetujuan.');
      }
    }

    // Check overlap with important text items on the same page
    var overlapTexts = [];
    var padTol = 1.5;
    for (var i = 0; i < pageData.lines.length; i++) {
      var ln = pageData.lines[i];
      if (!ln.text || ln.text.length < 2) continue;
      var overlapX = !(placement.x + placement.width - padTol <= ln.x || placement.x + padTol >= ln.right);
      var overlapY = !(placement.y + placement.height - padTol <= ln.bottom || placement.y + padTol >= ln.top);
      if (overlapX && overlapY) {
        overlapTexts.push(ln.text.slice(0, 32));
      }
    }
    if (overlapTexts.length > 0) {
      issues.push('Menimpa teks dokumen: "' + overlapTexts[0] + '".');
    }

    return {
      status: issues.length === 0 ? 'valid' : 'warning',
      badge: issues.length === 0 ? '✓ Posisi Valid' : '⚠️ Cek Posisi',
      issues: issues
    };
  }

  function findNameLineOnPage(pageData) {
    var matches = [];
    for (var i = 0; i < pageData.lines.length; i++) {
      if (NAME_REGEX.test(pageData.lines[i].text)) {
        matches.push(pageData.lines[i]);
      }
    }
    if (!matches.length) return null;
    // Prefer the lowest matching name block on the page (typical signature block)
    matches.sort(function (a, b) { return a.baselineY - b.baselineY; });
    return matches[0];
  }

  function computeRenewalNoticePlacement(pages, sigAspect) {
    var bestPage = null;
    var bestCompany = null;
    var bestHormat = null;
    var bestName = null;
    var bestScore = -1;

    for (var i = 0; i < pages.length; i++) {
      var pg = pages[i];
      var compLine = null;
      var hormatLine = null;
      var nameLine = findNameLineOnPage(pg);

      for (var j = 0; j < pg.lines.length; j++) {
        var ln = pg.lines[j];
        if (COMPANY_REGEX.test(ln.text)) compLine = ln;
        if (HORMAT_REGEX.test(ln.text)) hormatLine = ln;
      }

      var score = (compLine ? 3 : 0) + (hormatLine ? 2 : 0) + (nameLine ? 4 : 0);
      if (compLine && nameLine && compLine.bottom > nameLine.top) score += 4;
      if (score > bestScore && (nameLine || compLine)) {
        bestScore = score;
        bestPage = pg;
        bestCompany = compLine;
        bestHormat = hormatLine;
        bestName = nameLine;
      }
    }

    if (!bestPage) {
      var fallbackPg = pages[0];
      var fw = 120;
      var fh = fw / sigAspect;
      return {
        pageIndex: 0,
        placement: {
          x: 60, y: 120, width: fw, height: fh,
          anchorFound: false,
          anchorReason: 'Blok "Hormat kami / PT Asuransi Multi Artha Guna" dan "Reza Putra" tidak ditemukan.',
          ruleNote: 'Fallback default Renewal Notice'
        }
      };
    }

    var topAnchor = bestCompany || bestHormat;
    if (bestCompany && bestHormat && bestCompany.bottom < bestHormat.bottom && bestName && bestCompany.bottom > bestName.top) {
      topAnchor = bestCompany;
    }

    if (topAnchor && bestName && topAnchor.bottom > bestName.top + 6) {
      var rawGap = topAnchor.bottom - bestName.top;
      var pad = Math.min(5, Math.max(2, rawGap * 0.08));
      var availH = Math.max(14, rawGap - 2 * pad);
      var sigH = Math.min(availH, 68);
      var maxW = Math.max(150, (topAnchor.right - topAnchor.x) * 1.15, (bestName.right - bestName.x) * 1.25);
      var sigW = sigH * sigAspect;
      if (sigW > maxW) {
        sigW = maxW;
        sigH = sigW / sigAspect;
      }
      var blockLeft = Math.min(topAnchor.x, bestName.x);
      var blockRight = Math.max(topAnchor.right, bestName.right);
      var centerX = (blockLeft + blockRight) / 2;
      var x = Math.max(18, Math.min(bestPage.width - sigW - 18, centerX - sigW / 2));
      // Place cleanly inside vertical gap
      var y = bestName.top + pad + Math.max(0, (availH - sigH) / 2);

      return {
        pageIndex: bestPage.pageIndex,
        placement: {
          x: x,
          y: y,
          width: sigW,
          height: sigH,
          anchorFound: true,
          ruleNote: 'Renewal Notice: celah ' + Math.round(rawGap) + ' pt di antara blok perusahaan & Reza Putra (Hal. ' + bestPage.pageNumber + ')'
        }
      };
    }

    // Partial anchor (only name found or only company found)
    var pH = 48;
    var pW = pH * sigAspect;
    var px = bestName ? bestName.x : (topAnchor ? topAnchor.x : 60);
    var py = bestName ? (bestName.top + 6) : (topAnchor ? Math.max(36, topAnchor.bottom - pH - 8) : 120);
    px = Math.max(18, Math.min(bestPage.width - pW - 18, px));

    return {
      pageIndex: bestPage.pageIndex,
      placement: {
        x: px, y: py, width: pW, height: pH,
        anchorFound: Boolean(bestName && topAnchor),
        anchorReason: !bestName
          ? 'Nama "Reza Putra" tidak ditemukan di dokumen.'
          : 'Blok "Hormat kami / PT AMAG" tidak ditemukan di atas nama.',
        ruleNote: 'Penempatan parsial Renewal Notice (Hal. ' + bestPage.pageNumber + ')'
      }
    };
  }

  function computeClaimPaymentPlacement(pages, sigAspect) {
    // Use last non-empty page
    var pg = pages[pages.length - 1];
    for (var p = pages.length - 1; p >= 0; p--) {
      if (pages[p].lines.length > 0) { pg = pages[p]; break; }
    }

    // 1. Compute Bottom-Right Candidate (below Total / last table line)
    var totalLines = pg.lines.filter(function (l) { return TOTAL_REGEX.test(l.text); });
    totalLines.sort(function (a, b) { return a.baselineY - b.baselineY; });
    var totalLine = totalLines.length ? totalLines[0] : null;

    var lowerHLines = pg.vectors.hLines.filter(function (h) {
      return (h.x2 - h.x1) >= pg.width * 0.22 && h.y < pg.height * 0.78;
    }).sort(function (a, b) { return a.y - b.y; });

    var anchorBottomY = null;
    if (totalLine) {
      anchorBottomY = totalLine.bottom;
      for (var hi = 0; hi < lowerHLines.length; hi++) {
        if (lowerHLines[hi].y <= totalLine.bottom + 4 && lowerHLines[hi].y >= totalLine.bottom - 22) {
          anchorBottomY = Math.min(anchorBottomY, lowerHLines[hi].y);
        }
      }
    } else if (lowerHLines.length) {
      anchorBottomY = lowerHLines[0].y;
    }

    // Determine bottom floor (above any footer note or 24pt margin)
    var safeBottomY = 26;
    for (var fi = 0; fi < pg.lines.length; fi++) {
      var fl = pg.lines[fi];
      if (fl.top < 42 && (!totalLine || fl.top < totalLine.bottom - 15)) {
        safeBottomY = Math.max(safeBottomY, fl.top + 6);
      }
    }

    var freeSpaceBelow = anchorBottomY !== null ? (anchorBottomY - safeBottomY) : 0;
    var brH = Math.min(58, Math.max(36, freeSpaceBelow * 0.72));
    var brW = brH * sigAspect;
    var brRightEdge = pg.width - 34;
    if (lowerHLines.length) {
      brRightEdge = Math.min(pg.width - 24, Math.max(pg.width * 0.65, lowerHLines[0].x2));
    }
    var brX = Math.max(24, brRightEdge - brW);
    var brY = anchorBottomY !== null
      ? Math.max(safeBottomY, anchorBottomY - brH - Math.min(10, Math.max(4, freeSpaceBelow * 0.12)))
      : 42;

    var bottomRightPlacement = {
      mode: 'bottom_right',
      x: brX,
      y: brY,
      width: brW,
      height: brH,
      freeSpaceBelow: Math.round(freeSpaceBelow),
      anchorFound: anchorBottomY !== null,
      anchorReason: anchorBottomY === null ? 'Garis akhir tabel / kata kunci "Total" tidak ditemukan.' : '',
      ruleNote: 'Claim Payment Kanan Bawah (ruang bawah Total: ' + Math.round(freeSpaceBelow) + ' pt)'
    };

    // 2. Compute Top-Right Candidate (between title & main table header, below PAGE / User block)
    var topPageUserBottom = null;
    var titleBottom = null;
    for (var ti = 0; ti < pg.lines.length; ti++) {
      var tl = pg.lines[ti];
      if (tl.top > pg.height * 0.72) {
        if (/\b(?:page|user|printed|date|hal)\b/i.test(tl.text) && tl.x > pg.width * 0.52) {
          topPageUserBottom = topPageUserBottom === null ? tl.bottom : Math.min(topPageUserBottom, tl.bottom);
        } else if (tl.top > pg.height * 0.78) {
          titleBottom = titleBottom === null ? tl.bottom : Math.min(titleBottom, tl.bottom);
        }
      }
    }

    var upperHLines = pg.vectors.hLines.filter(function (h) {
      return (h.x2 - h.x1) >= pg.width * 0.35 && h.y > pg.height * 0.48 && h.y < pg.height * 0.90;
    }).sort(function (a, b) { return b.y - a.y; });

    var tableHeaderTopY = upperHLines.length ? upperHLines[0].y : (pg.height * 0.72);
    var topCeilingY = topPageUserBottom !== null
      ? (topPageUserBottom - 4)
      : (titleBottom !== null ? (titleBottom - 4) : (pg.height - 40));

    if (topCeilingY <= tableHeaderTopY + 18) {
      topCeilingY = Math.min(pg.height - 28, tableHeaderTopY + 62);
    }

    var topGap = Math.max(22, topCeilingY - tableHeaderTopY);
    var trH = Math.min(54, Math.max(26, topGap - 6));
    var trW = trH * sigAspect;
    var trX = Math.max(24, pg.width - 34 - trW);
    var trY = tableHeaderTopY + Math.max(3, (topGap - trH) / 2);

    var topRightPlacement = {
      mode: 'top_right',
      x: trX,
      y: trY,
      width: trW,
      height: trH,
      freeSpaceBelow: Math.round(freeSpaceBelow),
      anchorFound: true,
      ruleNote: 'Claim Payment Kanan Atas (Fallback otomatis — ruang bawah < 65 pt: ' + Math.round(freeSpaceBelow) + ' pt)'
    };

    var chosenMode = (anchorBottomY !== null && freeSpaceBelow >= 65) ? 'bottom_right' : 'top_right';
    var chosen = chosenMode === 'bottom_right' ? bottomRightPlacement : topRightPlacement;

    return {
      pageIndex: pg.pageIndex,
      placement: Object.assign({}, chosen),
      claimAlternatives: {
        activeMode: chosenMode,
        bottom_right: bottomRightPlacement,
        top_right: topRightPlacement
      }
    };
  }

  async function computePengajuanDanaPlacement(pdfDoc, pages, sigAspect) {
    var targetPage = null;
    var nameLine = null;
    var disetujuiLine = null;

    for (var i = 0; i < pages.length; i++) {
      var pg = pages[i];
      var foundName = findNameLineOnPage(pg);
      if (foundName) {
        targetPage = pg;
        nameLine = foundName;
        for (var j = 0; j < pg.lines.length; j++) {
          if (DISETUJUI_REGEX.test(pg.lines[j].text)) {
            disetujuiLine = pg.lines[j];
            break;
          }
        }
        break;
      }
    }

    if (!targetPage || !nameLine) {
      var fp = pages[pages.length - 1];
      var fw = 110;
      var fh = fw / sigAspect;
      return {
        pageIndex: fp.pageIndex,
        placement: {
          x: fp.width * 0.55, y: 120, width: fw, height: fh,
          anchorFound: false,
          anchorReason: 'Teks jangkar "M. Reza Putra" tidak ditemukan dalam tabel persetujuan.',
          ruleNote: 'Fallback Pengajuan Dana'
        }
      };
    }

    var cx = (nameLine.x + nameLine.right) / 2;
    var hLines = targetPage.vectors.hLines;
    var vLines = targetPage.vectors.vLines;

    // Filter vertical lines overlapping the signature space above nameLine
    var sigZoneMidY = nameLine.top + 36;
    var leftCandidates = vLines.filter(function (v) {
      return v.x < cx - 10 && v.x > cx - 220 && v.y1 <= sigZoneMidY + 25 && v.y2 >= nameLine.bottom - 20;
    }).sort(function (a, b) { return b.x - a.x; });

    var rightCandidates = vLines.filter(function (v) {
      return v.x > cx + 10 && v.x < cx + 220 && v.y1 <= sigZoneMidY + 25 && v.y2 >= nameLine.bottom - 20;
    }).sort(function (a, b) { return a.x - b.x; });

    var leftX = leftCandidates.length ? leftCandidates[0].x : null;
    var rightX = rightCandidates.length ? rightCandidates[0].x : null;

    var rawAboveH = hLines.filter(function (h) {
      return h.y >= nameLine.top - 4 && h.y <= nameLine.top + 170 && h.x1 <= cx + 10 && h.x2 >= cx - 10;
    }).sort(function (a, b) { return a.y - b.y; });

    var aboveHLines = [];
    for (var ah = 0; ah < rawAboveH.length; ah++) {
      if (!aboveHLines.length || (rawAboveH[ah].y - aboveHLines[aboveHLines.length - 1].y) > 5) {
        aboveHLines.push(rawAboveH[ah]);
      }
    }

    // If vector lines weren't detected cleanly, run raster pixel-edge fallback
    if (leftX === null || rightX === null || aboveHLines.length < 1) {
      var pix = await detectBoxFromRenderedPixels(pdfDoc, targetPage, nameLine);
      if (pix) {
        if (leftX === null) leftX = pix.leftX;
        if (rightX === null) rightX = pix.rightX;
        if (aboveHLines.length < 1 && pix.hLinesY.length) {
          aboveHLines = pix.hLinesY.sort(function (a, b) { return a - b; }).map(function (y) {
            return { y: y, x1: leftX, x2: rightX };
          });
        }
      }
    }

    var boxBottomY = nameLine.top + 2;
    var boxTopY = nameLine.top + 78;

    if (aboveHLines.length >= 2) {
      // Check if lowest horizontal line sits just above nameLine (separate name row vs signature cell)
      if (aboveHLines[0].y <= nameLine.top + 16) {
        boxBottomY = aboveHLines[0].y;
        boxTopY = aboveHLines[1].y;
      } else {
        boxTopY = aboveHLines[0].y;
      }
    } else if (aboveHLines.length === 1) {
      if (aboveHLines[0].y > nameLine.top + 22) {
        boxTopY = aboveHLines[0].y;
      }
    }

    // Ensure boxTopY stays below "Disetujui," label if that label shares the same cell
    if (disetujuiLine && disetujuiLine.x < (rightX || cx + 90) && disetujuiLine.right > (leftX || cx - 90)) {
      if (disetujuiLine.bottom > boxBottomY + 18 && disetujuiLine.bottom < boxTopY) {
        boxTopY = disetujuiLine.bottom - 2;
      }
    }

    var boxDetected = leftX !== null && rightX !== null && (rightX - leftX) >= 35 && (boxTopY - boxBottomY) >= 18;
    var box = {
      x: leftX !== null ? leftX : Math.max(18, nameLine.x - 16),
      y: boxBottomY,
      width: (leftX !== null && rightX !== null) ? (rightX - leftX) : Math.max(110, (nameLine.right - nameLine.x) + 32),
      height: Math.max(24, boxTopY - boxBottomY)
    };

    var fitted = fitSignatureInBox(box, sigAspect, 0.11); // 11% safe margin on all 4 sides

    return {
      pageIndex: targetPage.pageIndex,
      box: box,
      placement: {
        x: fitted.x,
        y: fitted.y,
        width: fitted.width,
        height: fitted.height,
        anchorFound: true,
        boxDetected: boxDetected,
        anchorReason: boxDetected ? '' : 'Sebagian garis kotak tidak terdeteksi; estimasi area persetujuan dipakai.',
        ruleNote: 'Pengajuan Dana Auto-Fit Box (' + Math.round(box.width) + 'x' + Math.round(box.height) + ' pt, margin 11%)'
      }
    };
  }

  function computeDokumenLainPlacement(pages, sigAspect) {
    var targetPage = null;
    var nameLine = null;
    for (var i = 0; i < pages.length; i++) {
      var found = findNameLineOnPage(pages[i]);
      if (found) {
        targetPage = pages[i];
        nameLine = found;
        break;
      }
    }

    if (!targetPage || !nameLine) {
      var pg = pages[0];
      var fw = 120;
      var fh = fw / sigAspect;
      return {
        pageIndex: 0,
        placement: {
          x: pg.width - fw - 54,
          y: 120,
          width: fw,
          height: fh,
          anchorFound: false,
          anchorReason: 'Nama "M. Reza Putra" / "Muhammad Reza Putra" tidak ditemukan. Gunakan kontrol geser X/Y.',
          ruleNote: 'Fallback Dokumen Lain — gunakan kontrol geser X/Y'
        }
      };
    }

    // Find closest obstruction above nameLine (text or horizontal line) within 110pt
    var ceilingY = nameLine.top + 82;
    for (var j = 0; j < targetPage.lines.length; j++) {
      var ln = targetPage.lines[j];
      if (ln === nameLine) continue;
      if (ln.bottom > nameLine.top + 6 && ln.bottom < ceilingY) {
        var overlapX = !(ln.right < nameLine.x - 30 || ln.x > nameLine.right + 40);
        if (overlapX) ceilingY = Math.min(ceilingY, ln.bottom - 3);
      }
    }

    var rawSpace = Math.max(20, ceilingY - (nameLine.top + 4));
    var sigH = Math.min(62, Math.max(22, rawSpace * 0.85));
    var sigW = sigH * sigAspect;
    var maxW = Math.max(150, (nameLine.right - nameLine.x) * 1.35);
    if (sigW > maxW) {
      sigW = maxW;
      sigH = sigW / sigAspect;
    }

    var cx = (nameLine.x + nameLine.right) / 2;
    var x = Math.max(18, Math.min(targetPage.width - sigW - 18, cx - sigW / 2));
    var y = nameLine.top + 4 + Math.max(0, (rawSpace - sigH) / 2);

    return {
      pageIndex: targetPage.pageIndex,
      placement: {
        x: x,
        y: y,
        width: sigW,
        height: sigH,
        anchorFound: true,
        ruleNote: 'Dokumen Lain: di atas "' + nameLine.text + '" (Hal. ' + targetPage.pageNumber + ')'
      }
    };
  }

  async function computeAdaptivePlacement(docData, category, sigAspect) {
    var ratio = sigAspect || 2.5;
    var res;
    if (category === 'Renewal Notice') {
      res = computeRenewalNoticePlacement(docData.pages, ratio);
    } else if (category === 'Claim Payment') {
      res = computeClaimPaymentPlacement(docData.pages, ratio);
    } else if (category === 'Pengajuan Dana') {
      res = await computePengajuanDanaPlacement(docData.pdfDoc, docData.pages, ratio);
    } else {
      res = computeDokumenLainPlacement(docData.pages, ratio);
    }

    var pageData = docData.pages[res.pageIndex] || docData.pages[0];
    var qa = evaluatePlacementQA(pageData, res.placement, category, { box: res.box });
    res.qa = qa;
    return res;
  }

  global.MAGPdfAnalyzer = {
    CATEGORIES: CATEGORIES,
    extractPdfDocumentData: extractPdfDocumentData,
    classifyDocument: classifyDocument,
    computeAdaptivePlacement: computeAdaptivePlacement,
    evaluatePlacementQA: evaluatePlacementQA
  };
})(window);
