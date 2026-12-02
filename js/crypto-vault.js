/* MAG PDF Signer V3 — AES-GCM Signature Vault, SHA-256 Digest & WIB Time Utilities */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'mag_sig_vault_v3';
  var PBKDF2_ITERATIONS = 120000;

  function ensureWebCrypto() {
    if (!global.crypto || !global.crypto.subtle) {
      throw new Error(
        'Web Crypto API (AES-GCM) memerlukan konteks aman (HTTPS atau localhost). ' +
        'Buka aplikasi melalui https:// atau http://localhost.'
      );
    }
    return global.crypto;
  }

  function bytesToBase64(bytes) {
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function validatePin(pin) {
    if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      throw new Error('PIN harus terdiri dari tepat 6 digit angka.');
    }
  }

  async function deriveAesKey(pin, saltBytes, usages) {
    var cryptoObj = ensureWebCrypto();
    var enc = new TextEncoder();
    var keyMaterial = await cryptoObj.subtle.importKey(
      'raw',
      enc.encode(pin),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return cryptoObj.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  }

  function hasStoredSignature() {
    try {
      return Boolean(global.localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      return false;
    }
  }

  function getStoredMetadata() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      return {
        version: parsed.version,
        alg: parsed.alg,
        updatedAt: parsed.updatedAt,
        meta: parsed.meta || null
      };
    } catch (e) {
      return null;
    }
  }

  async function saveEncryptedSignature(pin, pngBytes, meta) {
    validatePin(pin);
    var cryptoObj = ensureWebCrypto();
    if (!(pngBytes instanceof Uint8Array) || pngBytes.length === 0) {
      throw new Error('Data gambar tanda tangan tidak valid.');
    }

    var salt = cryptoObj.getRandomValues(new Uint8Array(16));
    var iv = cryptoObj.getRandomValues(new Uint8Array(12));
    var key = await deriveAesKey(pin, salt, ['encrypt']);

    var payloadObj = {
      pngBase64: bytesToBase64(pngBytes),
      width: meta && meta.width ? meta.width : 0,
      height: meta && meta.height ? meta.height : 0,
      aspectRatio: meta && meta.aspectRatio ? meta.aspectRatio : 2.5,
      savedAtWib: formatWibTimestamp(new Date())
    };
    var plaintext = new TextEncoder().encode(JSON.stringify(payloadObj));
    var cipherBuf = await cryptoObj.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      plaintext
    );

    var record = {
      version: 3,
      alg: 'AES-GCM-256',
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
      updatedAt: formatWibTimestamp(new Date()),
      meta: {
        width: payloadObj.width,
        height: payloadObj.height,
        aspectRatio: payloadObj.aspectRatio
      }
    };

    global.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    return record;
  }

  async function unlockEncryptedSignature(pin) {
    validatePin(pin);
    var cryptoObj = ensureWebCrypto();
    var raw = global.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      throw new Error('Belum ada tanda tangan tersimpan di brankas lokal.');
    }

    var record = JSON.parse(raw);
    var salt = base64ToBytes(record.salt);
    var iv = base64ToBytes(record.iv);
    var ciphertext = base64ToBytes(record.ciphertext);

    var key = await deriveAesKey(pin, salt, ['decrypt']);
    var plainBuf;
    try {
      plainBuf = await cryptoObj.subtle.decrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        ciphertext
      );
    } catch (err) {
      throw new Error('PIN 6 digit salah atau data brankas tidak cocok.');
    }

    var jsonStr = new TextDecoder().decode(plainBuf);
    var parsed = JSON.parse(jsonStr);
    var pngBytes = base64ToBytes(parsed.pngBase64);
    var dataUrl = 'data:image/png;base64,' + parsed.pngBase64;

    return {
      pngBytes: pngBytes,
      dataUrl: dataUrl,
      width: parsed.width,
      height: parsed.height,
      aspectRatio: parsed.aspectRatio || (parsed.width && parsed.height ? parsed.width / parsed.height : 2.5),
      savedAtWib: parsed.savedAtWib || record.updatedAt
    };
  }

  function clearStoredSignature() {
    global.localStorage.removeItem(STORAGE_KEY);
  }

  async function computeSha256Hex(arrayBufferOrUint8) {
    var cryptoObj = ensureWebCrypto();
    var buf = arrayBufferOrUint8 instanceof Uint8Array
      ? arrayBufferOrUint8.buffer.slice(arrayBufferOrUint8.byteOffset, arrayBufferOrUint8.byteOffset + arrayBufferOrUint8.byteLength)
      : arrayBufferOrUint8;
    var hashBuf = await cryptoObj.subtle.digest('SHA-256', buf);
    var hashArr = new Uint8Array(hashBuf);
    var hex = '';
    for (var i = 0; i < hashArr.length; i++) {
      var h = hashArr[i].toString(16);
      hex += h.length === 1 ? '0' + h : h;
    }
    return hex;
  }

  function getWibParts(dateInput) {
    var d = dateInput ? new Date(dateInput) : new Date();
    // Shift UTC time by +7 hours explicitly so WIB is always accurate regardless of browser TZ
    var wibMs = d.getTime() + (7 * 60 * 60 * 1000);
    var w = new Date(wibMs);
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return {
      year: w.getUTCFullYear(),
      month: pad(w.getUTCMonth() + 1),
      day: pad(w.getUTCDate()),
      hour: pad(w.getUTCHours()),
      minute: pad(w.getUTCMinutes()),
      second: pad(w.getUTCSeconds())
    };
  }

  function formatWibDate(dateInput) {
    var p = getWibParts(dateInput);
    return p.year + '-' + p.month + '-' + p.day;
  }

  function formatWibTimestamp(dateInput) {
    var p = getWibParts(dateInput);
    return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second + ' WIB';
  }

  global.MAGVault = {
    hasStoredSignature: hasStoredSignature,
    getStoredMetadata: getStoredMetadata,
    saveEncryptedSignature: saveEncryptedSignature,
    unlockEncryptedSignature: unlockEncryptedSignature,
    clearStoredSignature: clearStoredSignature,
    computeSha256Hex: computeSha256Hex,
    formatWibDate: formatWibDate,
    formatWibTimestamp: formatWibTimestamp
  };
})(window);
