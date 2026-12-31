import { RONA_BRIDGE_VERSION, RONA_SDK_VERSION } from './ronaSdkTypes';

/**
 * Builds the self-contained `window.rona` client runtime injected into sandboxed
 * mini-app & module iframes (`srcDoc`). Zero third-party dependencies.
 */
export function buildRonaBootstrapScript(options: {
  extensionId: string;
  bundledPaths?: string[];
  initialTheme?: 'light' | 'dark';
  initialPalette?: 'arona' | 'plana';
  initialGlassMode?: 'crystal' | 'balanced' | 'solid';
  initialLiquidGlass?: 'on' | 'off';
  allowAllOrigins?: boolean;
  allowedOrigins?: string[];
}): string {
  const extensionIdJson = JSON.stringify(options.extensionId);
  const sdkVersionJson = JSON.stringify(RONA_SDK_VERSION);
  const bridgeVersionJson = JSON.stringify(RONA_BRIDGE_VERSION);
  const bundledPathsJson = JSON.stringify(options.bundledPaths || []);
  const initialThemeJson = JSON.stringify(options.initialTheme || 'dark');
  const initialPaletteJson = JSON.stringify(options.initialPalette || 'arona');
  const initialGlassModeJson = JSON.stringify(options.initialGlassMode || 'crystal');
  const initialLiquidGlassJson = JSON.stringify(options.initialLiquidGlass || 'on');
  const allowAllOriginsJson = JSON.stringify(options.allowAllOrigins ?? true);
  const allowedOriginsJson = JSON.stringify(
    (options.allowedOrigins || []).map((o) => String(o || '').trim().toLowerCase()).filter(Boolean)
  );

  return `(function () {
  if (window.__ronaBootstrapped) return;
  window.__ronaBootstrapped = true;

  var EXT_ID = ${extensionIdJson};
  var SDK_VERSION = ${sdkVersionJson};
  var BRIDGE_VERSION = ${bridgeVersionJson};
  var INITIAL_THEME = ${initialThemeJson};
  var INITIAL_PALETTE = ${initialPaletteJson};
  var INITIAL_GLASS_MODE = ${initialGlassModeJson};
  var INITIAL_LIQUID_GLASS = ${initialLiquidGlassJson};
  var ALLOW_ALL_ORIGINS = ${allowAllOriginsJson};
  var ALLOWED_ORIGINS = new Set(${allowedOriginsJson});
  var BUNDLED_PATHS = new Set(${bundledPathsJson}.map(function (p) {
    return String(p || '').replace(/^\\.?\\/+/, '').replace(/\\\\/g, '/').toLowerCase();
  }));

  try {
    if (INITIAL_THEME === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    document.documentElement.dataset.palette = INITIAL_PALETTE;
    document.documentElement.dataset.glassMode = INITIAL_GLASS_MODE;
    document.documentElement.dataset.liquidGlass = INITIAL_LIQUID_GLASS;
  } catch (_) {}

  var seq = 0;
  var pendingRpc = new Map();
  var activeStreams = new Map();
  var activeProgressHandlers = new Map();
  var pendingAssets = new Map();
  var busListeners = new Map();
  var themeListeners = new Set();
  var ipcHandlers = new Map();
  var providerHandlers = new Map();
  var backHandlers = [];

  var previewObjectUrlByReq = new Map();
  var generatedBlobCache = new Map();
  var MAX_CACHED_GENERATED_BLOBS = 20;
  var RECENT_PROTECTED_GENERATED_BLOBS = 6;

  function nextId(prefix) {
    return prefix + '-' + Date.now() + '-' + (++seq);
  }

  function postToHost(msg, transfer) {
    if (transfer && transfer.length > 0) {
      window.parent.postMessage(msg, '*', transfer);
    } else {
      window.parent.postMessage(msg, '*');
    }
  }

  function arrayBufferToBase64(buf) {
    var bytes = new Uint8Array(buf);
    var chunks = [];
    var step = 0x2000;
    for (var i = 0; i < bytes.length; i += step) {
      var slice = bytes.subarray(i, Math.min(i + step, bytes.length));
      var part = '';
      for (var j = 0; j < slice.length; j++) {
        part += String.fromCharCode(slice[j]);
      }
      chunks.push(part);
    }
    return btoa(chunks.join(''));
  }

  function base64ToArrayBuffer(b64) {
    try {
      var bin = atob(b64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes.buffer;
    } catch (_) {
      return null;
    }
  }

  function collectActiveDomBlobUrls() {
    var active = new Set();
    try {
      if (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
        var nodes = document.querySelectorAll('img[src^="blob:"], video[src^="blob:"], source[src^="blob:"]');
        for (var i = 0; i < nodes.length; i++) {
          var el = nodes[i];
          if (!el) continue;
          var attrSrc = typeof el.getAttribute === 'function' ? el.getAttribute('src') : '';
          if (typeof attrSrc === 'string' && attrSrc.indexOf('blob:') === 0) active.add(attrSrc);
          if (typeof el.src === 'string' && el.src.indexOf('blob:') === 0) active.add(el.src);
          if (typeof el.currentSrc === 'string' && el.currentSrc.indexOf('blob:') === 0) active.add(el.currentSrc);
        }
      }
    } catch (_) {}
    return active;
  }

  function registerGeneratedObjectUrl(buf, mime) {
    var blob = new Blob([buf], { type: mime || 'image/png' });
    var url = URL.createObjectURL(blob);
    generatedBlobCache.set(url, blob);
    if (generatedBlobCache.size > MAX_CACHED_GENERATED_BLOBS) {
      var activeDomUrls = collectActiveDomBlobUrls();
      var keys = Array.from(generatedBlobCache.keys());
      for (var i = 0; i < keys.length && generatedBlobCache.size > MAX_CACHED_GENERATED_BLOBS; i++) {
        var candidate = keys[i];
        if (candidate === url || activeDomUrls.has(candidate)) continue;
        generatedBlobCache.delete(candidate);
        try { URL.revokeObjectURL(candidate); } catch (_) {}
      }
    }
    return url;
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(typeof reader.result === 'string' ? reader.result : ''); };
      reader.onerror = function () { reject(reader.error || new Error('Blob read failed')); };
      reader.readAsDataURL(blob);
    });
  }

  function resolveBridgeMediaUrlToDataUrl(url) {
    if (typeof url !== 'string' || !url.startsWith('blob:')) return Promise.resolve(url);
    var cached = generatedBlobCache.get(url);
    if (cached) return blobToDataUrl(cached);
    return fetch(url).then(function (r) { return r.blob(); }).then(blobToDataUrl).catch(function () { return url; });
  }

  function hydrateRpcResult(res) {
    if (!res || typeof res !== 'object') return res;
    if (res.__ronaDataBuffer instanceof ArrayBuffer) {
      var copy = Object.assign({}, res);
      copy.dataUrl = registerGeneratedObjectUrl(res.__ronaDataBuffer, res.__ronaDataMime || 'image/png');
      delete copy.__ronaDataBuffer;
      delete copy.__ronaDataMime;
      return copy;
    }
    if (res.__ronaAudioBuffer instanceof ArrayBuffer) {
      var audioCopy = Object.assign({}, res);
      var audioMime = res.__ronaAudioMime || res.mimeType || 'audio/wav';
      var audioField = res.__ronaAudioField || 'audioBase64';
      var rawBuf = res.__ronaAudioBuffer;
      var audioObjUrl = registerGeneratedObjectUrl(rawBuf, audioMime);
      delete audioCopy.__ronaAudioBuffer;
      delete audioCopy.__ronaAudioMime;
      delete audioCopy.__ronaAudioField;
      audioCopy.audioBlobUrl = audioObjUrl;
      if (audioField === 'audioDataUrl') {
        audioCopy.audioDataUrl = audioObjUrl;
      } else {
        var cachedAudioB64 = null;
        Object.defineProperty(audioCopy, audioField, {
          enumerable: true,
          configurable: true,
          get: function () {
            if (cachedAudioB64 === null) {
              cachedAudioB64 = rawBuf ? arrayBufferToBase64(rawBuf) : '';
              rawBuf = null;
            }
            return cachedAudioB64;
          },
          set: function (nextVal) {
            cachedAudioB64 = typeof nextVal === 'string' ? nextVal : '';
            rawBuf = null;
          }
        });
      }
      return audioCopy;
    }
    if (res.__ronaBlobBuffer instanceof ArrayBuffer) {
      var blobBuf = res.__ronaBlobBuffer;
      var cachedBlobB64 = null;
      var blobOut = {
        mimeType: res.mimeType || 'application/octet-stream',
        dataBuffer: blobBuf,
        byteLength: blobBuf.byteLength
      };
      Object.defineProperty(blobOut, 'dataBase64', {
        enumerable: true,
        configurable: true,
        get: function () {
          if (cachedBlobB64 === null) {
            cachedBlobB64 = arrayBufferToBase64(blobBuf);
          }
          return cachedBlobB64;
        },
        set: function (nextVal) {
          cachedBlobB64 = typeof nextVal === 'string' ? nextVal : '';
        }
      });
      return blobOut;
    }
    return res;
  }

  function isPreviewRequestActive(requestId) {
    return pendingRpc.has(requestId) || activeStreams.has(requestId) || activeProgressHandlers.has(requestId);
  }

  function hydrateProgressChunk(requestId, chunk) {
    if (!chunk || typeof chunk !== 'object') return chunk;
    var copy = null;
    if (chunk.__ronaPreviewBuffer instanceof ArrayBuffer) {
      var prevUrl = previewObjectUrlByReq.get(requestId);
      if (prevUrl) {
        previewObjectUrlByReq.delete(requestId);
        try { URL.revokeObjectURL(prevUrl); } catch (_) {}
      }
      copy = Object.assign({}, chunk);
      if (isPreviewRequestActive(requestId)) {
        var nextUrl = URL.createObjectURL(new Blob([chunk.__ronaPreviewBuffer], { type: chunk.__ronaPreviewMime || 'image/jpeg' }));
        previewObjectUrlByReq.set(requestId, nextUrl);
        copy.previewDataUrl = nextUrl;
      }
      delete copy.__ronaPreviewBuffer;
      delete copy.__ronaPreviewMime;
    }
    var srcCompleted = (copy || chunk).completedImage;
    if (srcCompleted && typeof srcCompleted === 'object' && srcCompleted.__ronaCompletedBuffer instanceof ArrayBuffer) {
      if (!copy) copy = Object.assign({}, chunk);
      var completedCopy = Object.assign({}, srcCompleted);
      completedCopy.dataUrl = registerGeneratedObjectUrl(
        srcCompleted.__ronaCompletedBuffer,
        srcCompleted.__ronaCompletedMime || 'image/png'
      );
      delete completedCopy.__ronaCompletedBuffer;
      delete completedCopy.__ronaCompletedMime;
      copy.completedImage = completedCopy;
    }
    return copy || chunk;
  }

  function cleanupPreviewObjectUrl(requestId) {
    var prevUrl = previewObjectUrlByReq.get(requestId);
    if (prevUrl) {
      previewObjectUrlByReq.delete(requestId);
      try { URL.revokeObjectURL(prevUrl); } catch (_) {}
    }
  }

  function cleanupAllPreviewObjectUrls(prefix) {
    previewObjectUrlByReq.forEach(function (url, reqId) {
      if (!prefix || String(reqId).indexOf(prefix) === 0) {
        previewObjectUrlByReq.delete(reqId);
        try { URL.revokeObjectURL(url); } catch (_) {}
      }
    });
  }

  function cleanupStalePreviewObjectUrls() {
    previewObjectUrlByReq.forEach(function (url, reqId) {
      if (!isPreviewRequestActive(reqId)) {
        previewObjectUrlByReq.delete(reqId);
        try { URL.revokeObjectURL(url); } catch (_) {}
      }
    });
  }

  function cleanupGeneratedBlobCache(forceAll) {
    if (forceAll === true) {
      generatedBlobCache.forEach(function (_blob, url) {
        try { URL.revokeObjectURL(url); } catch (_) {}
      });
      generatedBlobCache.clear();
      return;
    }
    var activeDomUrls = collectActiveDomBlobUrls();
    var allUrls = Array.from(generatedBlobCache.keys());
    var keepStart = Math.max(0, allUrls.length - RECENT_PROTECTED_GENERATED_BLOBS);
    var protectedUrls = new Set(activeDomUrls);
    for (var i = keepStart; i < allUrls.length; i++) {
      protectedUrls.add(allUrls[i]);
    }
    for (var j = 0; j < allUrls.length; j++) {
      var candidate = allUrls[j];
      if (protectedUrls.has(candidate)) continue;
      generatedBlobCache.delete(candidate);
      try { URL.revokeObjectURL(candidate); } catch (_) {}
    }
  }

  function handleMemoryCleanupSignal() {
    cleanupStalePreviewObjectUrls();
    cleanupGeneratedBlobCache(false);
  }

  try {
    window.addEventListener('kora:memory-cleanup', handleMemoryCleanupSignal);
    window.addEventListener('pagehide', function () {
      cleanupAllPreviewObjectUrls();
      cleanupGeneratedBlobCache(true);
    });
  } catch (_) {}

  var LONG_VOICE_RPC_METHODS = new Set([
    'voice.designVoice',
    'voice.synthesizeCustomVoice',
    'voice.speak',
    'voice.previewSpeak',
    'voice.importVoice',
    'voice.pullElevenLabs',
    'voice.exportVoiceToDownloads',
    'voice.installModel',
    'voice.downloadAndroidQwen3Model'
  ]);

  var LONG_HOST_RPC_METHODS = new Set([
    'llm.chat',
    'llm.vision',
    'models.convertSdModel',
    'models.downloadUpscaler',
    'models.pickSdFile',
    'modelHub.startDownload',
    'modelHub.importExternalModelFile',
    'modelHub.verifyModelIntegrity',
    'aicore.downloadFeature',
    'aicore.runPlayground',
    'videos.installModelBundle',
    'games.importZip',
    'games.installPcRuntime',
    'games.pickFolder',
    'games.scanDevice',
    'fs.pickAndPreviewMojibake',
    'fs.repairMojibakeFolder',
    'media.importZip',
    'media.pickFiles',
    'media.extractNestedZip',
    'gallery.pick',
    'groupChat.runTurn',
    'memoryDocs.consolidateNow',
    'memoryDocs.importDocument',
    'workshop.consultCopilot',
    'workshop.runCopilot',
    'workshop.importCharacterFile',
    'audio.listen',
    'audio.speak',
    'deviceSync.runManualSync',
    'deviceSync.triggerPcRemoteUpdate'
  ]);

  function resolveRpcTimeoutMs(method, params, opts) {
    var explicit = typeof opts === 'number'
      ? opts
      : (opts && typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 0);
    if (explicit > 0 && isFinite(explicit)) return Math.max(1000, explicit);
    if (
      params &&
      typeof params === 'object' &&
      typeof params.timeoutMs === 'number' &&
      isFinite(params.timeoutMs) &&
      params.timeoutMs > 0
    ) {
      return Math.max(5000, params.timeoutMs + 5000);
    }
    if (LONG_VOICE_RPC_METHODS.has(method)) return 240000;
    if (LONG_HOST_RPC_METHODS.has(method)) return 300000;
    return 30000;
  }

  function sendRpc(method, params, signal, opts) {
    if (signal && signal.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }
    var requestId = nextId('rpc');
    var timeoutMs = resolveRpcTimeoutMs(method, params, opts);
    var transfer = opts && typeof opts === 'object' && Array.isArray(opts.transfer) ? opts.transfer : null;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = null;
      var cleanup = function () {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (signal) signal.removeEventListener('abort', onAbort);
        pendingRpc.delete(requestId);
        activeProgressHandlers.delete(requestId);
        cleanupPreviewObjectUrl(requestId);
      };
      var onAbort = function () {
        if (settled) return;
        settled = true;
        cleanup();
        postToHost({ __ronaAbort: true, requestId: requestId });
        reject(new DOMException('Aborted', 'AbortError'));
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        cleanup();
        postToHost({ __ronaAbort: true, requestId: requestId });
        reject(new Error('요청 시간이 초과되었습니다: ' + method));
      }, timeoutMs);
      pendingRpc.set(requestId, {
        resolve: function (val) {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(val);
        },
        reject: function (err) {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      });
      postToHost({
        __ronaRpc: true,
        requestId: requestId,
        method: method,
        params: params === undefined ? null : params
      }, transfer);
    });
  }

  function sendVoiceRpc(method, payload) {
    var clean = Object.assign({}, payload || {});
    var sig = clean.signal;
    var timeoutMs = typeof clean.timeoutMs === 'number' ? clean.timeoutMs : undefined;
    delete clean.signal;
    var transfer = null;
    if (clean.wavBuffer instanceof ArrayBuffer) {
      transfer = [clean.wavBuffer];
    } else if (typeof clean.wavBase64 === 'string' && clean.wavBase64.length > 65536) {
      var rawWavB64 = clean.wavBase64.startsWith('data:') && clean.wavBase64.indexOf(',') !== -1
        ? clean.wavBase64.slice(clean.wavBase64.indexOf(',') + 1)
        : clean.wavBase64;
      var wavBuf = base64ToArrayBuffer(rawWavB64);
      if (wavBuf) {
        delete clean.wavBase64;
        clean.wavBuffer = wavBuf;
        transfer = [wavBuf];
      }
    }
    return sendRpc(method, clean, sig, { timeoutMs: timeoutMs, transfer: transfer });
  }

  function createLlmStream(req) {
    var requestId = nextId('stream');
    var queue = [];
    var waiters = [];
    var finished = false;
    var aborted = false;
    var resolveResult;
    var rejectResult;
    var resultPromise = new Promise(function (res, rej) {
      resolveResult = res;
      rejectResult = rej;
    });

    function pushItem(item) {
      if (waiters.length > 0) {
        waiters.shift()(item);
      } else {
        queue.push(item);
      }
    }

    function abort() {
      if (finished || aborted) return;
      aborted = true;
      finished = true;
      cleanupPreviewObjectUrl(requestId);
      postToHost({ __ronaAbort: true, requestId: requestId });
      var err = new DOMException('Aborted', 'AbortError');
      pushItem({ error: err, done: true });
      rejectResult(err);
      activeStreams.delete(requestId);
    }

    if (req && req.signal) {
      if (req.signal.aborted) {
        queueMicrotask(abort);
      } else {
        req.signal.addEventListener('abort', abort, { once: true });
      }
    }

    activeStreams.set(requestId, {
      onChunk: function (chunk) {
        if (finished) return;
        pushItem({ value: chunk, done: false });
      },
      onEnd: function (ok, result, errorMsg) {
        if (finished) return;
        finished = true;
        activeStreams.delete(requestId);
        cleanupPreviewObjectUrl(requestId);
        if (ok) {
          pushItem({ done: true });
          resolveResult(result);
        } else {
          var err = new Error(errorMsg || 'Stream failed');
          pushItem({ error: err, done: true });
          rejectResult(err);
        }
      }
    });

    var cleanParams = req ? Object.assign({}, req) : {};
    delete cleanParams.signal;
    postToHost({
      __ronaRpc: true,
      requestId: requestId,
      method: 'llm.stream',
      params: cleanParams,
      stream: true
    });

    var handle = {
      requestId: requestId,
      abort: abort,
      result: resultPromise
    };
    handle[Symbol.asyncIterator] = function () {
      return {
        next: function () {
          if (queue.length > 0) {
            var item = queue.shift();
            if (item.error) return Promise.reject(item.error);
            if (item.done) return Promise.resolve({ value: undefined, done: true });
            return Promise.resolve({ value: item.value, done: false });
          }
          if (finished) return Promise.resolve({ value: undefined, done: true });
          return new Promise(function (resolve, reject) {
            waiters.push(function (item) {
              if (item.error) reject(item.error);
              else if (item.done) resolve({ value: undefined, done: true });
              else resolve({ value: item.value, done: false });
            });
          });
        },
        return: function () {
          abort();
          return Promise.resolve({ value: undefined, done: true });
        }
      };
    };
    return handle;
  }

  // Intercept fetch() for bundled relative assets and external network origin policy
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
      if (rawUrl && !/^(https?:|data:|blob:|about:)/i.test(rawUrl)) {
        if (BUNDLED_PATHS.size > 0) {
          var clean = rawUrl.split(/[?#]/)[0].replace(/^\\.?\\/+/, '').replace(/\\\\/g, '/');
          if (BUNDLED_PATHS.has(clean.toLowerCase())) {
            var reqId = nextId('asset');
            return new Promise(function (resolve, reject) {
              pendingAssets.set(reqId, { resolve: resolve, reject: reject });
              postToHost({ __ronaAssetReq: true, requestId: reqId, path: clean });
            });
          }
        }
      } else if (!ALLOW_ALL_ORIGINS && /^https?:\\/\\//i.test(rawUrl)) {
        try {
          var parsedUrl = new URL(rawUrl);
          var reqOrigin = parsedUrl.origin.toLowerCase();
          var isLoopback =
            parsedUrl.hostname === 'localhost' ||
            parsedUrl.hostname === '127.0.0.1' ||
            parsedUrl.hostname === '::1';
          if (!isLoopback && !ALLOWED_ORIGINS.has(reqOrigin)) {
            return Promise.reject(
              new Error('네트워크 권한에서 허용되지 않은 주소입니다: ' + parsedUrl.origin)
            );
          }
        } catch (_) {}
      }
      return origFetch(input, init);
    };
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var d = event && event.data;
    if (!d || typeof d !== 'object') return;

    if (d.__ronaRpcRes === true && d.requestId) {
      var p = pendingRpc.get(d.requestId);
      if (!p) return;
      pendingRpc.delete(d.requestId);
      cleanupPreviewObjectUrl(d.requestId);
      if (d.ok) p.resolve(hydrateRpcResult(d.result));
      else p.reject(new Error(d.error || 'RONA RPC failed'));
      return;
    }

    if (d.__ronaStreamChunk === true && d.requestId) {
      var hydratedChunk = hydrateProgressChunk(d.requestId, d.chunk);
      var st = activeStreams.get(d.requestId);
      if (st) st.onChunk(hydratedChunk);
      var prog = activeProgressHandlers.get(d.requestId);
      if (prog) {
        try { prog(hydratedChunk); } catch (_) {}
      }
      return;
    }

    if (d.__ronaStreamEnd === true && d.requestId) {
      var stEnd = activeStreams.get(d.requestId);
      if (stEnd) stEnd.onEnd(Boolean(d.ok), d.result, d.error);
      return;
    }

    if (d.__ronaEvent === true) {
      if (d.kind === 'theme') {
        try {
          if (d.payload === 'dark') document.documentElement.classList.add('dark');
          else if (d.payload === 'light') document.documentElement.classList.remove('dark');
          if (d.palette === 'arona' || d.palette === 'plana') {
            document.documentElement.dataset.palette = d.palette;
          }
          if (d.glassMode === 'crystal' || d.glassMode === 'balanced' || d.glassMode === 'solid') {
            document.documentElement.dataset.glassMode = d.glassMode;
          }
          if (d.liquidGlass === 'on' || d.liquidGlass === 'off') {
            document.documentElement.dataset.liquidGlass = d.liquidGlass;
          }
        } catch (_) {}
        themeListeners.forEach(function (fn) {
          try { fn(d.payload, d.palette); } catch (_) {}
        });
      } else if (d.kind === 'network_policy' && d.payload && typeof d.payload === 'object') {
        ALLOW_ALL_ORIGINS = Boolean(d.payload.allowAllOrigins);
        if (Array.isArray(d.payload.allowedOrigins)) {
          ALLOWED_ORIGINS = new Set(
            d.payload.allowedOrigins.map(function (o) { return String(o || '').trim().toLowerCase(); }).filter(Boolean)
          );
        }
      } else if (d.kind === 'memory_cleanup') {
        handleMemoryCleanupSignal();
      } else if (d.kind === 'bus' && d.topic) {
        var env = { topic: d.topic, senderId: d.senderId || 'host', payload: d.payload };
        var exact = busListeners.get(d.topic);
        if (exact) exact.forEach(function (fn) { try { fn(env); } catch (_) {} });
        var wild = busListeners.get('*');
        if (wild) wild.forEach(function (fn) { try { fn(env); } catch (_) {} });
      }
      return;
    }

    if (d.__ronaBackReq === true && d.requestId) {
      var backReqId = d.requestId;
      var snapshot = backHandlers.slice().reverse();
      var idx = 0;
      var tryNext = function () {
        if (idx >= snapshot.length) {
          postToHost({ __ronaBackRes: true, requestId: backReqId, handled: false });
          return;
        }
        var entry = snapshot[idx++];
        Promise.resolve()
          .then(function () { return entry.fn(); })
          .then(function (handled) {
            if (handled === true) {
              postToHost({ __ronaBackRes: true, requestId: backReqId, handled: true });
            } else {
              tryNext();
            }
          })
          .catch(function () {
            tryNext();
          });
      };
      tryNext();
      return;
    }

    if (d.__ronaIpcDeliver === true && d.callId) {
      var handler = d.mode === 'provider'
        ? providerHandlers.get(d.target)
        : ipcHandlers.get(d.target);
      if (!handler) {
        postToHost({
          __ronaIpcReply: true,
          callId: d.callId,
          ok: false,
          error: 'No handler registered for "' + d.target + '" in ' + EXT_ID
        });
        return;
      }
      Promise.resolve()
        .then(function () {
          return d.mode === 'provider'
            ? handler(d.params, { senderId: d.senderId, providerId: d.target })
            : handler(d.params, { senderId: d.senderId, method: d.target });
        })
        .then(function (res) {
          postToHost({ __ronaIpcReply: true, callId: d.callId, ok: true, result: res });
        })
        .catch(function (err) {
          postToHost({
            __ronaIpcReply: true,
            callId: d.callId,
            ok: false,
            error: err && err.message ? err.message : String(err)
          });
        });
      return;
    }

    if (d.__ronaAssetRes === true && d.requestId) {
      var ap = pendingAssets.get(d.requestId);
      if (!ap) return;
      pendingAssets.delete(d.requestId);
      var hasBuf = d.buffer instanceof ArrayBuffer;
      if (!d.ok || (!d.base64 && !hasBuf)) {
        ap.reject(new Error(d.error || 'Asset not found'));
        return;
      }
      try {
        var bytes;
        if (hasBuf) {
          bytes = new Uint8Array(d.buffer);
        } else {
          var bin = atob(d.base64);
          bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        }
        ap.resolve(new Response(bytes, { status: 200, headers: { 'Content-Type': d.mime || 'application/octet-stream' } }));
      } catch (e) {
        ap.reject(e);
      }
    }
  });

  window.addEventListener('error', function (ev) {
    postToHost({
      __ronaModuleRuntimeError: true,
      message: (ev && ev.message) ? String(ev.message) : 'Module runtime error'
    });
  });

  var rona = {
    version: SDK_VERSION,
    bridgeVersion: BRIDGE_VERSION,
    extensionId: EXT_ID,
    info: {
      get: function () { return sendRpc('info.get'); }
    },
    llm: {
      chat: function (req) {
        var clean = Object.assign({}, req || {});
        var sig = clean.signal;
        delete clean.signal;
        return sendRpc('llm.chat', clean, sig);
      },
      stream: createLlmStream,
      vision: function (req) {
        var clean = Object.assign({}, req || {});
        var sig = clean.signal;
        delete clean.signal;
        return sendRpc('llm.vision', clean, sig);
      },
      abort: function (requestId) {
        postToHost({ __ronaAbort: true, requestId: requestId });
        return sendRpc('llm.abort', { requestId: requestId || null });
      },
      getStatus: function () {
        return sendRpc('llm.getStatus');
      }
    },
    net: {
      fetch: function (req) {
        var clean = Object.assign({}, req || {});
        var sig = clean.signal;
        delete clean.signal;
        return sendRpc('net.fetch', clean, sig);
      }
    },
    images: {
      generate: function (req) {
        var clean = Object.assign({}, req || {});
        var sig = clean.signal;
        var onProgress = typeof clean.onProgress === 'function' ? clean.onProgress : null;
        delete clean.signal;
        delete clean.onProgress;
        if (sig && sig.aborted) {
          return Promise.reject(new DOMException('Aborted', 'AbortError'));
        }
        var requestId = nextId('img');
        if (onProgress) {
          activeProgressHandlers.set(requestId, onProgress);
        }
        return new Promise(function (resolve, reject) {
          var settled = false;
          var cleanupRequest = function () {
            if (sig) sig.removeEventListener('abort', onAbort);
            pendingRpc.delete(requestId);
            activeProgressHandlers.delete(requestId);
            cleanupPreviewObjectUrl(requestId);
          };
          var onAbort = function () {
            if (settled) return;
            settled = true;
            cleanupRequest();
            postToHost({ __ronaAbort: true, requestId: requestId });
            reject(new DOMException('Aborted', 'AbortError'));
          };
          if (sig) sig.addEventListener('abort', onAbort, { once: true });
          pendingRpc.set(requestId, {
            resolve: function (val) {
              if (settled) return;
              settled = true;
              cleanupRequest();
              resolve(val);
            },
            reject: function (err) {
              if (settled) return;
              settled = true;
              cleanupRequest();
              reject(err);
            }
          });
          var dispatchGenerate = function () {
            if (settled || (sig && sig.aborted)) return;
            postToHost({
              __ronaRpc: true,
              requestId: requestId,
              method: 'images.generate',
              params: clean
            });
          };
          if (typeof clean.initImageDataUrl === 'string' && clean.initImageDataUrl.startsWith('blob:')) {
            resolveBridgeMediaUrlToDataUrl(clean.initImageDataUrl)
              .then(function (resolvedUrl) {
                clean.initImageDataUrl = resolvedUrl;
                dispatchGenerate();
              })
              .catch(function (err) {
                var pending = pendingRpc.get(requestId);
                if (pending) {
                  pending.reject(err instanceof Error ? err : new Error(String(err || '참조 이미지를 읽지 못했습니다.')));
                } else {
                  cleanupRequest();
                }
              });
          } else {
            dispatchGenerate();
          }
        });
      },
      cancel: function () {
        cleanupAllPreviewObjectUrls('img-');
        return sendRpc('images.cancel');
      },
      getGenerationState: function () { return sendRpc('images.getGenerationState'); },
      listBackends: function () { return sendRpc('images.listBackends'); },
      getStudioState: function (opts) { return sendRpc('images.getStudioState', opts || {}); },
      updateStudioState: function (patch) { return sendRpc('images.updateStudioState', patch || {}); },
      searchTags: function (query, limit) { return sendRpc('images.searchTags', { query: query || '', limit: limit || 24 }); },
      testBackend: function (backend) { return sendRpc('images.testBackend', { backend: backend || null }); }
    },
    videos: {
      getCapabilities: function () { return sendRpc('videos.getCapabilities'); },
      generate: function (req) {
        var clean = Object.assign({}, req || {});
        var sig = clean.signal;
        var onProgress = typeof clean.onProgress === 'function' ? clean.onProgress : null;
        delete clean.signal;
        delete clean.onProgress;
        if (sig && sig.aborted) {
          return Promise.reject(new DOMException('Aborted', 'AbortError'));
        }
        var requestId = nextId('vid');
        if (onProgress) {
          activeProgressHandlers.set(requestId, onProgress);
        }
        return new Promise(function (resolve, reject) {
          var settled = false;
          var cleanupRequest = function () {
            if (sig) sig.removeEventListener('abort', onAbort);
            pendingRpc.delete(requestId);
            activeProgressHandlers.delete(requestId);
            cleanupPreviewObjectUrl(requestId);
          };
          var onAbort = function () {
            if (settled) return;
            settled = true;
            cleanupRequest();
            postToHost({ __ronaAbort: true, requestId: requestId });
            reject(new DOMException('Aborted', 'AbortError'));
          };
          if (sig) sig.addEventListener('abort', onAbort, { once: true });
          pendingRpc.set(requestId, {
            resolve: function (val) {
              if (settled) return;
              settled = true;
              cleanupRequest();
              resolve(val);
            },
            reject: function (err) {
              if (settled) return;
              settled = true;
              cleanupRequest();
              reject(err);
            }
          });
          var dispatchVideoGenerate = function () {
            if (settled || (sig && sig.aborted)) return;
            postToHost({
              __ronaRpc: true,
              requestId: requestId,
              method: 'videos.generate',
              params: clean
            });
          };
          if (typeof clean.initImageDataUrl === 'string' && clean.initImageDataUrl.startsWith('blob:')) {
            resolveBridgeMediaUrlToDataUrl(clean.initImageDataUrl)
              .then(function (resolvedUrl) {
                clean.initImageDataUrl = resolvedUrl;
                dispatchVideoGenerate();
              })
              .catch(function (err) {
                var pending = pendingRpc.get(requestId);
                if (pending) {
                  pending.reject(err instanceof Error ? err : new Error(String(err || '참조 이미지를 읽지 못했습니다.')));
                } else {
                  cleanupRequest();
                }
              });
          } else {
            dispatchVideoGenerate();
          }
        });
      },
      cancel: function () {
        cleanupAllPreviewObjectUrls('vid-');
        return sendRpc('videos.cancel');
      },
      installModelBundle: function (req) { return sendRpc('videos.installModelBundle', req || {}); }
    },
    gallery: {
      list: function (opts) { return sendRpc('gallery.list', opts || {}); },
      save: function (input) {
        var clean = Object.assign({}, input || {});
        if (typeof clean.dataUrl === 'string' && clean.dataUrl.startsWith('blob:')) {
          return resolveBridgeMediaUrlToDataUrl(clean.dataUrl).then(function (resolvedUrl) {
            clean.dataUrl = resolvedUrl;
            return sendRpc('gallery.save', clean);
          });
        }
        return sendRpc('gallery.save', clean);
      },
      pick: function (opts) { return sendRpc('gallery.pick', opts || {}); },
      open: function () { return sendRpc('gallery.open'); },
      search: function (opts) { return sendRpc('gallery.search', opts || {}); },
      getEmbeddingStatus: function () { return sendRpc('gallery.getEmbeddingStatus'); },
      listImages: function (params) { return sendRpc('gallery.listImages', params || {}); },
      getImage: function (id) { return sendRpc('gallery.getImage', { id: id }); },
      deleteImages: function (ids) { return sendRpc('gallery.deleteImages', { ids: Array.isArray(ids) ? ids : [] }); },
      toggleFavorite: function (id) { return sendRpc('gallery.toggleFavorite', { id: id }); },
      exportImage: function (id) { return sendRpc('gallery.exportImage', { id: id }); },
      sendToStudio: function (params) { return sendRpc('gallery.sendToStudio', params || {}); }
    },
    tags: {
      getStatus: function () { return sendRpc('tags.getStatus'); },
      search: function (params) { return sendRpc('tags.search', params || { query: '' }); },
      importCsv: function (params) { return sendRpc('tags.importCsv', params || { csvText: '' }); },
      clearDictionary: function () { return sendRpc('tags.clearDictionary'); },
      listCustomTags: function () { return sendRpc('tags.listCustomTags'); },
      upsertCustomTag: function (entry) { return sendRpc('tags.upsertCustomTag', entry || {}); },
      deleteCustomTag: function (tag) { return sendRpc('tags.deleteCustomTag', typeof tag === 'string' ? { tag: tag } : (tag || { tag: '' })); }
    },
    workshop: {
      listCharacters: function () { return sendRpc('workshop.listCharacters'); },
      getCharacter: function (id) { return sendRpc('workshop.getCharacter', { id: id }); },
      saveCharacter: function (character) { return sendRpc('workshop.saveCharacter', { character: character || {} }); },
      deleteCharacter: function (id) { return sendRpc('workshop.deleteCharacter', { id: id }); },
      importCharacterFile: function (params) { return sendRpc('workshop.importCharacterFile', params || {}); },
      exportCharacterCard: function (params) { return sendRpc('workshop.exportCharacterCard', params || {}); },
      listWorldviews: function () { return sendRpc('workshop.listWorldviews'); },
      saveWorldview: function (worldview) { return sendRpc('workshop.saveWorldview', { worldview: worldview || {} }); },
      consultCopilot: function (params) { return sendRpc('workshop.consultCopilot', params || {}); },
      abortCopilot: function () { return sendRpc('workshop.abortCopilot'); },
      runCopilot: function (params) { return sendRpc('workshop.runCopilot', params || {}); },
      listPresets: function () { return sendRpc('workshop.listPresets'); }
    },
    modelHub: {
      getState: function () { return sendRpc('modelHub.getState'); },
      searchHuggingFace: function (params) { return sendRpc('modelHub.searchHuggingFace', params || {}); },
      fetchRepoFiles: function (params) { return sendRpc('modelHub.fetchRepoFiles', params || {}); },
      startDownload: function (params) { return sendRpc('modelHub.startDownload', params || {}); },
      pauseDownload: function (id) { return sendRpc('modelHub.pauseDownload', { id: id }); },
      resumeDownload: function (id) { return sendRpc('modelHub.resumeDownload', { id: id }); },
      cancelDownload: function (id) { return sendRpc('modelHub.cancelDownload', { id: id }); },
      deleteLocalModel: function (id) { return sendRpc('modelHub.deleteLocalModel', { id: id }); },
      installVoiceModel: function (payload) { return sendRpc('modelHub.installVoiceModel', payload || {}); },
      deleteVoiceModel: function (payload) { return sendRpc('modelHub.deleteVoiceModel', payload || {}); },
      importExternalModelFile: function (params) { return sendRpc('modelHub.importExternalModelFile', params || {}); },
      saveHfToken: function (token) { return sendRpc('modelHub.saveHfToken', { token: String(token == null ? '' : token) }); },
      verifyModelIntegrity: function (id) { return sendRpc('modelHub.verifyModelIntegrity', { id: id }); }
    },
    memories: {
      list: function (opts) { return sendRpc('memories.list', opts || {}); },
      search: function (query, opts) { return sendRpc('memories.search', Object.assign({ query: query }, opts || {})); },
      add: function (input) { return sendRpc('memories.add', input || {}); },
      remove: function (id) { return sendRpc('memories.remove', { id: id }); }
    },
    characters: {
      list: function () { return sendRpc('characters.list'); },
      get: function (id) { return sendRpc('characters.get', { id: id }); },
      getActiveChat: function () { return sendRpc('characters.getActiveChat'); }
    },
    models: {
      list: function () { return sendRpc('models.list'); },
      getStatus: function () { return sendRpc('models.getStatus'); },
      listSdVault: function () { return sendRpc('models.listSdVault'); },
      pickSdFile: function (opts) { return sendRpc('models.pickSdFile', opts || {}); },
      selectSdModel: function (modelId, currentWorkState) {
        return sendRpc('models.selectSdModel', {
          modelId: modelId,
          currentWorkState: currentWorkState || undefined
        });
      },
      saveSdModel: function (model) { return sendRpc('models.saveSdModel', { model: model || {} }); },
      deleteSdModel: function (modelId, deleteVaultFile) {
        return sendRpc('models.deleteSdModel', { modelId: modelId, deleteVaultFile: Boolean(deleteVaultFile) });
      },
      openSdModelConfig: function (opts) { return sendRpc('models.openSdModelConfig', opts || {}); },
      saveLoraMeta: function (key, meta) { return sendRpc('models.saveLoraMeta', { key: key, meta: meta || {} }); },
      convertSdModel: function (opts) { return sendRpc('models.convertSdModel', opts || {}); },
      getSdConvertStatus: function (opts) { return sendRpc('models.getSdConvertStatus', opts || {}); },
      cancelSdConvert: function (opts) { return sendRpc('models.cancelSdConvert', opts || {}); },
      stopSdEngine: function () { return sendRpc('models.stopSdEngine'); },
      getSdLogs: function (opts) { return sendRpc('models.getSdLogs', opts || {}); },
      readLastSdLog: function () { return sendRpc('models.readLastSdLog'); },
      openModelHub: function (ctx) { return sendRpc('models.openModelHub', ctx || {}); },
      downloadUpscaler: function (opts) { return sendRpc('models.downloadUpscaler', opts || {}); },
      listServerModels: function (opts) { return sendRpc('models.listServerModels', opts || {}); },
      getServerStatus: function () { return sendRpc('models.getServerStatus'); },
      unloadServerEngine: function () { return sendRpc('models.unloadServerEngine'); },
      restartLocalServer: function () { return sendRpc('models.restartLocalServer'); }
    },
    fs: {
      pickAndPreviewMojibake: function (opts) { return sendRpc('fs.pickAndPreviewMojibake', opts || {}); },
      repairMojibakeFolder: function (opts) { return sendRpc('fs.repairMojibakeFolder', opts || {}); },
      requestStoragePermission: function () { return sendRpc('fs.requestStoragePermission'); },
      hasStoragePermission: function () { return sendRpc('fs.hasStoragePermission'); }
    },
    encoding: {
      getConfig: function () { return sendRpc('encoding.getConfig'); },
      saveConfig: function (config) { return sendRpc('encoding.saveConfig', { config: config }); },
      repairText: function (opts) { return sendRpc('encoding.repairText', opts || {}); },
      listGames: function () { return sendRpc('encoding.listGames'); }
    },
    games: {
      list: function () { return sendRpc('games.list'); },
      saveLibrary: function (games) { return sendRpc('games.saveLibrary', { games: games || [] }); },
      getPrefs: function () { return sendRpc('games.getPrefs'); },
      savePrefs: function (patch) { return sendRpc('games.savePrefs', { patch: patch || {} }); },
      pickFolder: function () { return sendRpc('games.pickFolder'); },
      importZip: function (opts) { return sendRpc('games.importZip', opts || {}); },
      scanDevice: function () { return sendRpc('games.scanDevice'); },
      registerPath: function (path) { return sendRpc('games.registerPath', { path: path }); },
      remove: function (id) { return sendRpc('games.remove', { id: id }); },
      getPcRuntimeStatus: function () { return sendRpc('games.getPcRuntimeStatus'); },
      installPcRuntime: function () { return sendRpc('games.installPcRuntime'); },
      openPcRuntimeApp: function (opts) { return sendRpc('games.openPcRuntimeApp', opts || {}); },
      uninstallPcRuntime: function (packageName) { return sendRpc('games.uninstallPcRuntime', { packageName: packageName }); },
      startPcImeOverlay: function (opts) { return sendRpc('games.startPcImeOverlay', opts || {}); },
      requestPcImeOverlayPermission: function () { return sendRpc('games.requestPcImeOverlayPermission'); },
      launchPcGame: function (opts) { return sendRpc('games.launchPcGame', opts || {}); },
      updatePcGameConfig: function (opts) { return sendRpc('games.updatePcGameConfig', opts || {}); },
      readPcGameLaunchLog: function (opts) { return sendRpc('games.readPcGameLaunchLog', opts || {}); },
      startSession: function (opts) { return sendRpc('games.startSession', opts || {}); },
      stopSession: function () { return sendRpc('games.stopSession'); },
      setSessionLayout: function (opts) { return sendRpc('games.setSessionLayout', opts || {}); },
      sendSessionCommand: function (payload) { return sendRpc('games.sendSessionCommand', { payload: payload || {} }); },
      translateDialogue: function (opts) { return sendRpc('games.translateDialogue', opts || {}); },
      translateScreen: function (opts) { return sendRpc('games.translateScreen', opts || {}); }
    },
    media: {
      listVault: function () { return sendRpc('media.listVault'); },
      importZip: function (opts) {
        var clean = Object.assign({}, opts || {});
        var sig = clean.signal;
        delete clean.signal;
        return sendRpc('media.importZip', clean, sig);
      },
      pickFiles: function (opts) { return sendRpc('media.pickFiles', opts || {}); },
      deleteItem: function (id) { return sendRpc('media.deleteItem', { id: id }); },
      deleteSourceZip: function (opts) { return sendRpc('media.deleteSourceZip', opts || {}); },
      getStreamUrl: function (opts) { return sendRpc('media.getStreamUrl', opts || {}); },
      openPlayer: function (opts) { return sendRpc('media.openPlayer', opts || {}); },
      openExternalPlayer: function (opts) { return sendRpc('media.openExternalPlayer', opts || {}); },
      getPlaybackState: function () { return sendRpc('media.getPlaybackState'); },
      controlPlayback: function (opts) { return sendRpc('media.controlPlayback', opts || {}); },
      getPlaylists: function () { return sendRpc('media.getPlaylists'); },
      savePlaylists: function (playlists) { return sendRpc('media.savePlaylists', { playlists: playlists || [] }); },
      getSettings: function () { return sendRpc('media.getSettings'); },
      saveSettings: function (patch) { return sendRpc('media.saveSettings', { patch: patch || {} }); },
      getSubtitleStatus: function () { return sendRpc('media.getSubtitleStatus'); },
      downloadAsrModel: function (opts) {
        var clean = Object.assign({}, opts || {});
        var sig = clean.signal;
        var onProgress = typeof clean.onProgress === 'function' ? clean.onProgress : null;
        delete clean.signal;
        delete clean.onProgress;
        if (sig && sig.aborted) {
          return Promise.reject(new DOMException('Aborted', 'AbortError'));
        }
        var requestId = nextId('asr');
        if (onProgress) {
          activeProgressHandlers.set(requestId, onProgress);
        }
        return new Promise(function (resolve, reject) {
          var onAbort = function () {
            pendingRpc.delete(requestId);
            activeProgressHandlers.delete(requestId);
            postToHost({ __ronaAbort: true, requestId: requestId });
            reject(new DOMException('Aborted', 'AbortError'));
          };
          if (sig) sig.addEventListener('abort', onAbort, { once: true });
          pendingRpc.set(requestId, {
            resolve: function (val) {
              if (sig) sig.removeEventListener('abort', onAbort);
              activeProgressHandlers.delete(requestId);
              resolve(val);
            },
            reject: function (err) {
              if (sig) sig.removeEventListener('abort', onAbort);
              activeProgressHandlers.delete(requestId);
              reject(err);
            }
          });
          postToHost({
            __ronaRpc: true,
            requestId: requestId,
            method: 'media.downloadAsrModel',
            params: clean
          });
        });
      },
      clearSubtitleCache: function (opts) { return sendRpc('media.clearSubtitleCache', opts || {}); },
      startSubtitleBatchTranslate: function (opts) { return sendRpc('media.startSubtitleBatchTranslate', opts || {}); },
      getSubtitleBatchStatus: function () { return sendRpc('media.getSubtitleBatchStatus'); },
      cancelSubtitleBatchTranslate: function () { return sendRpc('media.cancelSubtitleBatchTranslate'); },
      readTextFile: function (opts) { return sendRpc('media.readTextFile', opts || {}); },
      getPdfInfo: function (opts) { return sendRpc('media.getPdfInfo', opts || {}); },
      renderPdfPage: function (opts) { return sendRpc('media.renderPdfPage', opts || {}); },
      extractNestedZip: function (opts) { return sendRpc('media.extractNestedZip', opts || {}); },
      searchScenes: function (opts) { return sendRpc('media.searchScenes', opts || {}); },
      getEmbeddingStatus: function () { return sendRpc('media.getEmbeddingStatus'); }
    },
    audio: {
      speak: function (text, opts) { return sendRpc('audio.speak', Object.assign({ text: text }, opts || {})); },
      stopSpeaking: function () { return sendRpc('audio.stopSpeaking'); },
      listVoices: function (locale) { return sendRpc('audio.listVoices', { locale: locale || null }); },
      listen: function (opts) {
        var clean = Object.assign({}, opts || {});
        var sig = clean.signal;
        delete clean.signal;
        return sendRpc('audio.listen', clean, sig);
      }
    },
    voice: {
      getStatus: function () { return sendRpc('voice.getStatus'); },
      getCatalog: function () { return sendRpc('voice.getCatalog'); },
      installModel: function (payload) { return sendVoiceRpc('voice.installModel', payload); },
      deleteModel: function (payload) { return sendRpc('voice.deleteModel', payload || {}); },
      cancelInstall: function (payload) { return sendRpc('voice.cancelInstall', payload || {}); },
      listVoiceBank: function () { return sendRpc('voice.listVoiceBank'); },
      importVoice: function (payload) { return sendVoiceRpc('voice.importVoice', payload); },
      deleteVoice: function (voiceId) {
        var params = typeof voiceId === 'string' ? { voiceId: voiceId } : (voiceId || {});
        return sendRpc('voice.deleteVoice', params);
      },
      renameVoice: function (payload) { return sendRpc('voice.renameVoice', payload || {}); },
      listElevenLabsVoices: function (params) { return sendRpc('voice.listElevenLabsVoices', params || {}); },
      listElevenLabsModels: function (params) { return sendRpc('voice.listElevenLabsModels', params || {}); },
      pullElevenLabs: function (payload) { return sendVoiceRpc('voice.pullElevenLabs', payload); },
      exportVoiceToDownloads: function (params) { return sendVoiceRpc('voice.exportVoiceToDownloads', params); },
      openVoicesFolder: function () { return sendRpc('voice.openVoicesFolder'); },
      getRouting: function () { return sendRpc('voice.getRouting'); },
      updateRouting: function (patch) { return sendRpc('voice.updateRouting', patch || {}); },
      getAndroidQwen3Status: function () { return sendRpc('voice.getAndroidQwen3Status'); },
      downloadAndroidQwen3Model: function (payload) { return sendVoiceRpc('voice.downloadAndroidQwen3Model', payload); },
      deleteAndroidQwen3Model: function (payload) { return sendRpc('voice.deleteAndroidQwen3Model', payload || {}); },
      designVoice: function (payload) { return sendVoiceRpc('voice.designVoice', payload); },
      synthesizeCustomVoice: function (payload) { return sendVoiceRpc('voice.synthesizeCustomVoice', payload); },
      previewSpeak: function (payload) { return sendVoiceRpc('voice.previewSpeak', payload); },
      speak: function (payload) { return sendVoiceRpc('voice.speak', payload); },
      stopSpeak: function () { return sendRpc('voice.stopSpeak'); },
      listCharacters: function () { return sendRpc('voice.listCharacters'); },
      updateCharacterVoice: function (characterId, voiceProfile) {
        return sendRpc('voice.updateCharacterVoice', {
          characterId: characterId,
          voiceProfile: voiceProfile === undefined ? null : voiceProfile
        });
      }
    },
    aicore: {
      getState: function () { return sendRpc('aicore.getState'); },
      checkCapabilities: function () { return sendRpc('aicore.checkCapabilities'); },
      downloadFeature: function (feature) {
        var params = typeof feature === 'string' ? { feature: feature } : (feature || {});
        return sendRpc('aicore.downloadFeature', params);
      },
      cancelDownload: function (feature) { return sendRpc('aicore.cancelDownload', { feature: feature }); },
      releaseFeature: function (feature) { return sendRpc('aicore.releaseFeature', { feature: feature }); },
      updateSettings: function (patch) { return sendRpc('aicore.updateSettings', patch || {}); },
      runPlayground: function (payload) { return sendRpc('aicore.runPlayground', payload || {}); }
    },
    agents: {
      getState: function () { return sendRpc('agents.getState'); },
      saveAgent: function (agent) { return sendRpc('agents.saveAgent', { agent: agent || {} }); },
      deleteAgent: function (agentId) { return sendRpc('agents.deleteAgent', { agentId: agentId }); },
      setActiveAgents: function (ids) { return sendRpc('agents.setActiveAgents', ids || {}); },
      saveSkill: function (skill) { return sendRpc('agents.saveSkill', { skill: skill || {} }); },
      deleteSkill: function (skillId) { return sendRpc('agents.deleteSkill', { skillId: skillId }); },
      updateRouting: function (patch) { return sendRpc('agents.updateRouting', patch || {}); }
    },
    webui: {
      getState: function () { return sendRpc('webui.getState'); },
      saveState: function (patch) { return sendRpc('webui.saveState', patch || {}); },
      openNativeBrowser: function (payload) { return sendRpc('webui.openNativeBrowser', payload || {}); },
      drainCapturedImages: function () { return sendRpc('webui.drainCapturedImages'); },
      importCapturedToGallery: function (payload) { return sendRpc('webui.importCapturedToGallery', payload || {}); }
    },
    groupChat: {
      getState: function () { return sendRpc('groupChat.getState'); },
      listSessions: function () { return sendRpc('groupChat.listSessions'); },
      saveSession: function (session) { return sendRpc('groupChat.saveSession', { session: session }); },
      deleteSession: function (id) { return sendRpc('groupChat.deleteSession', { id: id }); },
      listWorldviews: function () { return sendRpc('groupChat.listWorldviews'); },
      saveWorldview: function (wv) { return sendRpc('groupChat.saveWorldview', { worldview: wv, wv: wv }); },
      deleteWorldview: function (id) { return sendRpc('groupChat.deleteWorldview', { id: id }); },
      runTurn: function (params) { return sendRpc('groupChat.runTurn', params || {}); },
      stopTurn: function () { return sendRpc('groupChat.stopTurn'); },
      speakMessage: function (params) { return sendRpc('groupChat.speakMessage', params || {}); }
    },
    memoryDocs: {
      getMemoryState: function () { return sendRpc('memoryDocs.getMemoryState'); },
      upsertMemories: function (nodes) { return sendRpc('memoryDocs.upsertMemories', { nodes: nodes || [] }); },
      deleteMemories: function (ids) { return sendRpc('memoryDocs.deleteMemories', { ids: Array.isArray(ids) ? ids : [] }); },
      updateMemorySettings: function (patch) { return sendRpc('memoryDocs.updateMemorySettings', patch || {}); },
      consolidateNow: function (params) { return sendRpc('memoryDocs.consolidateNow', params || {}); },
      listDocuments: function () { return sendRpc('memoryDocs.listDocuments'); },
      importDocument: function (params) { return sendRpc('memoryDocs.importDocument', params || {}); },
      deleteDocument: function (docId) { return sendRpc('memoryDocs.deleteDocument', { docId: docId }); },
      searchKnowledge: function (params) { return sendRpc('memoryDocs.searchKnowledge', params || {}); }
    },
    presets: {
      listPresets: function () { return sendRpc('presets.listPresets'); },
      getActivePresetId: function () { return sendRpc('presets.getActivePresetId'); },
      setActivePresetId: function (id) { return sendRpc('presets.setActivePresetId', { id: id == null ? null : id }); },
      savePreset: function (preset) { return sendRpc('presets.savePreset', { preset: preset || {} }); },
      deletePreset: function (id) { return sendRpc('presets.deletePreset', { id: id }); },
      importPresetJson: function (jsonText) {
        return sendRpc('presets.importPresetJson', typeof jsonText === 'string' ? { jsonText: jsonText } : (jsonText || {}));
      },
      exportPresetJson: function (id) { return sendRpc('presets.exportPresetJson', { id: id }); },
      importPresetFile: function (params) { return sendRpc('presets.importPresetFile', params || {}); },
      exportPresetRisup: function (id) { return sendRpc('presets.exportPresetRisup', { id: id }); }
    },
    deviceSync: {
      getState: function () { return sendRpc('deviceSync.getState'); },
      updatePcServerConfig: function (patch) { return sendRpc('deviceSync.updatePcServerConfig', patch || {}); },
      testPcConnection: function () { return sendRpc('deviceSync.testPcConnection'); },
      getPcAdminSnapshot: function () { return sendRpc('deviceSync.getPcAdminSnapshot'); },
      triggerPcRuntimeAction: function (params) { return sendRpc('deviceSync.triggerPcRuntimeAction', params || {}); },
      triggerPcRemoteUpdate: function (params) { return sendRpc('deviceSync.triggerPcRemoteUpdate', params || {}); },
      getMobileNodeState: function () { return sendRpc('deviceSync.getMobileNodeState'); },
      updateMobileNodeConfig: function (patch) { return sendRpc('deviceSync.updateMobileNodeConfig', patch || {}); },
      getSyncStatus: function () { return sendRpc('deviceSync.getSyncStatus'); },
      runManualSync: function (params) { return sendRpc('deviceSync.runManualSync', params || {}); }
    },
    storage: {
      get: function (key, opts) { return sendRpc('storage.get', { key: key, scope: (opts && opts.scope) || 'app' }); },
      set: function (key, value, opts) { return sendRpc('storage.set', { key: key, value: value, scope: (opts && opts.scope) || 'app' }); },
      remove: function (key, opts) { return sendRpc('storage.remove', { key: key, scope: (opts && opts.scope) || 'app' }); },
      keys: function (opts) { return sendRpc('storage.keys', { scope: (opts && opts.scope) || 'app' }); },
      queryPrefix: function (prefix, opts) {
        var clean = opts || {};
        return sendRpc('storage.queryPrefix', {
          prefix: String(prefix == null ? '' : prefix),
          limit: typeof clean.limit === 'number' ? clean.limit : undefined,
          offset: typeof clean.offset === 'number' ? clean.offset : undefined,
          scope: clean.scope || 'app'
        });
      },
      getBlob: function (key, opts) { return sendRpc('storage.getBlob', { key: key, scope: (opts && opts.scope) || 'app' }); },
      setBlob: function (key, data, mimeType, opts) {
        var scope = (opts && opts.scope) || 'app';
        var resolvedMime = mimeType || ((typeof Blob !== 'undefined' && data instanceof Blob && data.type) || 'application/octet-stream');
        var sendBuffer = function (buf) {
          return sendRpc(
            'storage.setBlob',
            {
              key: key,
              dataBuffer: buf,
              mimeType: resolvedMime,
              scope: scope
            },
            null,
            { transfer: [buf] }
          );
        };
        if (data instanceof ArrayBuffer) {
          var cloned = data.slice(0);
          return sendBuffer(cloned);
        }
        if (ArrayBuffer.isView(data)) {
          var viewCopy = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
          return sendBuffer(viewCopy.buffer);
        }
        if (typeof Blob !== 'undefined' && data instanceof Blob) {
          return data.arrayBuffer().then(function (ab) { return sendBuffer(ab); });
        }
        var cleanBase64 =
          typeof data === 'string' && data.startsWith('data:') && data.indexOf(',') !== -1
            ? data.slice(data.indexOf(',') + 1)
            : data;
        if (typeof cleanBase64 === 'string' && cleanBase64.length > 0) {
          var buf = base64ToArrayBuffer(cleanBase64);
          if (buf) {
            return sendBuffer(buf);
          }
        }
        return sendRpc('storage.setBlob', {
          key: key,
          dataBase64: typeof data === 'string' ? data : '',
          mimeType: resolvedMime,
          scope: scope
        });
      }
    },
    ui: {
      toast: function (message, opts) { return sendRpc('ui.toast', Object.assign({ message: message }, opts || {})); },
      onThemeChange: function (handler) {
        if (typeof handler !== 'function') return function () {};
        themeListeners.add(handler);
        return function () { themeListeners.delete(handler); };
      },
      navigate: function (target) { return sendRpc('ui.navigate', { target: target }); },
      openMiniApp: function (extensionId, launchPayload) {
        return sendRpc('ui.openMiniApp', { extensionId: extensionId, launchPayload: launchPayload });
      },
      useBuiltinFallback: function () {
        return sendRpc('ui.useBuiltinFallback');
      }
    },
    navigation: {
      registerBackHandler: function (handler) {
        if (typeof handler !== 'function') return function () {};
        var entry = { fn: handler };
        backHandlers.push(entry);
        return function () {
          var pos = backHandlers.indexOf(entry);
          if (pos !== -1) backHandlers.splice(pos, 1);
        };
      }
    },
    bus: {
      emit: function (topic, payload) { return sendRpc('bus.emit', { topic: topic, payload: payload }); },
      on: function (topic, handler) {
        if (typeof handler !== 'function') return function () {};
        var key = String(topic || '*');
        if (!busListeners.has(key)) busListeners.set(key, new Set());
        busListeners.get(key).add(handler);
        return function () {
          var set = busListeners.get(key);
          if (set) {
            set.delete(handler);
            if (set.size === 0) busListeners.delete(key);
          }
        };
      }
    },
    ipc: {
      handle: function (method, handler) {
        if (typeof handler !== 'function') return function () {};
        ipcHandlers.set(method, handler);
        return function () {
          if (ipcHandlers.get(method) === handler) ipcHandlers.delete(method);
        };
      },
      call: function (targetExtensionId, method, params, opts) {
        var clean = opts || {};
        return sendRpc('ipc.call', {
          targetExtensionId: targetExtensionId,
          method: method,
          params: params === undefined ? null : params,
          timeoutMs: clean.timeoutMs || 15000
        }, clean.signal);
      }
    },
    registry: {
      registerProvider: function (service, handler) {
        if (service && service.id && typeof handler === 'function') {
          providerHandlers.set(service.id, handler);
        }
        return sendRpc('registry.registerProvider', service).then(function () {
          return function () {
            if (service && service.id) {
              if (providerHandlers.get(service.id) === handler) providerHandlers.delete(service.id);
              void sendRpc('registry.unregisterProvider', { id: service.id }).catch(function () {});
            }
          };
        });
      },
      listProviders: function (capability) {
        return sendRpc('registry.listProviders', { capability: capability || null });
      },
      invokeProvider: function (providerId, params, opts) {
        var clean = opts || {};
        return sendRpc('registry.invokeProvider', {
          providerId: providerId,
          params: params === undefined ? null : params,
          timeoutMs: clean.timeoutMs || 15000
        }, clean.signal);
      }
    }
  };

  Object.freeze(rona);
  window.rona = rona;
  window.RonaSDK = { version: SDK_VERSION, bridgeVersion: BRIDGE_VERSION };
})();`;
}
