/* MAG PDF Signer V3 — Auto Background Removal & Ink Sharpening (100% Local RAM) */
(function (global) {
  'use strict';

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Gagal membaca file gambar tanda tangan.'));
      };
      img.src = url;
    });
  }

  /**
   * Removes white/light paper background into 100% transparent RGBA,
   * sharpens & deepens pen ink strokes, removes speckles, and auto-crops.
   */
  async function processSignatureImage(fileOrImg, options) {
    var opts = options || {};
    var sensitivity = typeof opts.sensitivity === 'number' ? opts.sensitivity : 34; // 10..80
    var inkBoost = typeof opts.inkBoost === 'number' ? opts.inkBoost : 1.35;       // 1.0..2.0

    var img = (fileOrImg instanceof HTMLImageElement)
      ? fileOrImg
      : await loadImageFromFile(fileOrImg);

    var maxDim = 1200;
    var scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    var w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    var h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);

    var imgData = ctx.getImageData(0, 0, w, h);
    var data = imgData.data;

    // 1. Estimate paper background luminance from border strips
    var borderSum = 0;
    var borderCount = 0;
    var borderBand = Math.max(2, Math.min(8, Math.floor(Math.min(w, h) * 0.05)));
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (x < borderBand || x >= w - borderBand || y < borderBand || y >= h - borderBand) {
          var idx = (y * w + x) * 4;
          if (data[idx + 3] > 200) {
            var lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
            if (lum > 140) {
              borderSum += lum;
              borderCount++;
            }
          }
        }
      }
    }
    var bgLuma = borderCount > 10 ? (borderSum / borderCount) : 245;
    bgLuma = Math.max(185, Math.min(255, bgLuma));

    // Adaptive cutoffs relative to estimated paper white
    var cutHigh = Math.max(150, bgLuma - Math.max(10, sensitivity * 0.45));
    var cutLow = Math.max(85, cutHigh - Math.max(28, sensitivity * 1.15));

    var transparentCount = 0;
    var inkCount = 0;

    // 2. Remove background & sharpen ink
    for (var i = 0; i < data.length; i += 4) {
      var r = data[i];
      var g = data[i + 1];
      var b = data[i + 2];
      var a = data[i + 3];

      if (a < 10) {
        data[i + 3] = 0;
        transparentCount++;
        continue;
      }

      var luma = 0.299 * r + 0.587 * g + 0.114 * b;
      var maxC = Math.max(r, g, b);
      var minC = Math.min(r, g, b);
      var sat = maxC - minC;

      // Preserve saturated blue/dark ink slightly better than neutral gray paper shadows
      var effectiveLuma = luma - (sat * 0.28);

      if (effectiveLuma >= cutHigh) {
        data[i + 3] = 0;
        transparentCount++;
      } else {
        var newAlpha;
        if (effectiveLuma <= cutLow) {
          newAlpha = 255;
        } else {
          var t = (cutHigh - effectiveLuma) / Math.max(1, cutHigh - cutLow);
          // Sharpen alpha transition ramp
          t = Math.pow(Math.min(1, Math.max(0, t)), 0.85);
          newAlpha = Math.round(t * 255);
        }

        // Unpremultiply / darken ink & increase contrast while keeping blue/black ink hue
        var darkFactor = Math.max(0.15, 1 / inkBoost);
        var nr = Math.round(Math.pow(r / 255, inkBoost) * 255 * darkFactor);
        var ng = Math.round(Math.pow(g / 255, inkBoost) * 255 * darkFactor);
        var nb = Math.round(Math.pow(b / 255, inkBoost) * 255 * darkFactor);

        // Keep dark navy/blue pen ink rich, clamp near-black cleanly
        data[i] = Math.min(255, Math.max(0, nr));
        data[i + 1] = Math.min(255, Math.max(0, ng));
        data[i + 2] = Math.min(255, Math.max(0, nb));
        data[i + 3] = Math.round((newAlpha * a) / 255);
        if (data[i + 3] > 20) inkCount++;
        else transparentCount++;
      }
    }

    // 3. Despeckle isolated 1px dust noise & find tight bounding box
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var py = 1; py < h - 1; py++) {
      for (var px = 1; px < w - 1; px++) {
        var pIdx = (py * w + px) * 4;
        if (data[pIdx + 3] > 18) {
          var neighbors =
            (data[((py - 1) * w + px) * 4 + 3] > 18 ? 1 : 0) +
            (data[((py + 1) * w + px) * 4 + 3] > 18 ? 1 : 0) +
            (data[(py * w + px - 1) * 4 + 3] > 18 ? 1 : 0) +
            (data[(py * w + px + 1) * 4 + 3] > 18 ? 1 : 0);
          if (neighbors === 0 && data[pIdx + 3] < 180) {
            data[pIdx + 3] = 0;
            continue;
          }
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);

    if (maxX < minX || maxY < minY) {
      throw new Error('Tidak ditemukan goresan tinta tanda tangan. Coba turunkan sensitivitas atau gunakan gambar yang lebih jelas.');
    }

    // 4. Auto-crop to tight bounding box + 4px transparent margin
    var pad = 4;
    var cropX = Math.max(0, minX - pad);
    var cropY = Math.max(0, minY - pad);
    var cropW = Math.min(w - cropX, (maxX - minX + 1) + pad * 2);
    var cropH = Math.min(h - cropY, (maxY - minY + 1) + pad * 2);

    var outCanvas = document.createElement('canvas');
    outCanvas.width = cropW;
    outCanvas.height = cropH;
    var outCtx = outCanvas.getContext('2d');
    outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

    var blob = await new Promise(function (resolve) {
      outCanvas.toBlob(resolve, 'image/png');
    });
    var buf = await blob.arrayBuffer();
    var pngBytes = new Uint8Array(buf);
    var dataUrl = outCanvas.toDataURL('image/png');

    // Dispose temp canvas memory immediately
    canvas.width = 0; canvas.height = 0;
    outCanvas.width = 0; outCanvas.height = 0;

    return {
      pngBytes: pngBytes,
      dataUrl: dataUrl,
      width: cropW,
      height: cropH,
      aspectRatio: cropW / cropH,
      stats: {
        originalWidth: w,
        originalHeight: h,
        bgLuma: Math.round(bgLuma),
        inkPixels: inkCount,
        transparentRatio: Math.round((transparentCount / (w * h)) * 100)
      }
    };
  }

  global.MAGSignatureProcessor = {
    processSignatureImage: processSignatureImage
  };
})(window);
