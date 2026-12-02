/* MAG PDF Signer V3 — Offline-First Service Worker + Mobile Share Target Handler */
'use strict';

var CACHE_NAME = 'mag-pdf-signer-v3-cache-1';
var CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/db.js',
  './js/crypto-vault.js',
  './js/signature-processor.js',
  './js/pdf-analyzer.js',
  './js/pdf-signer.js',
  './js/fs-sync.js',
  './js/app.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/pdf-lib.min.js',
  './vendor/jszip.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon.svg'
];

importScripts('./js/db.js');

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; })
            .map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  var url = new URL(req.url);

  // Intercept Web Share Target POST (Android / HarmonyOS email PDF attachments)
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async function () {
      try {
        var formData = await req.formData();
        var rawFiles = formData.getAll('pdfs');
        var validPdfs = [];
        for (var i = 0; i < rawFiles.length; i++) {
          var f = rawFiles[i];
          if (f && typeof f.arrayBuffer === 'function') {
            validPdfs.push(f);
          }
        }
        if (validPdfs.length > 0 && self.MAGDB) {
          await self.MAGDB.saveSharedFiles(validPdfs);
        }
      } catch (err) {
        // Ignore malformed share payloads and still open the app cleanly
      }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  // Never transmit anything externally: only serve same-origin cached/local assets
  if (url.origin !== self.location.origin) {
    event.respondWith(new Response('Blocked external network request (Zero Data Transmission policy).', {
      status: 403,
      statusText: 'Forbidden'
    }));
    return;
  }

  if (req.method !== 'GET') return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (networkRes) {
        if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
          var clone = networkRes.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(req, clone);
          });
        }
        return networkRes;
      }).catch(function () {
        if (req.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503 });
      });
    })
  );
});
