// Meadow barcode scanner. Reads the barcode on food packaging with the phone's camera.
// Chrome and Android have a built-in barcode reader; iPhone Safari doesn't, so there Meadow
// loads ZXing (zxing.min.js, an open-source reader) the first time you scan.
window.MeadowScan = (function () {
  'use strict';
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
  let detect = null, native = false, stream = null, timer = null, live = false;

  function loadZXing() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = '/zxing.min.js'; s.onload = () => ok(window.ZXing); s.onerror = () => no(new Error('Could not load the barcode reader'));
      document.head.appendChild(s);
    });
  }
  // EAN-13 / EAN-8 / UPC-A have a check digit; a misread almost never passes it
  function validCode(c) {
    if (!/^\d+$/.test(c)) return c.length >= 4;
    if (![8, 12, 13, 14].includes(c.length)) return c.length >= 6;
    const d = c.split('').map(Number), check = d.pop();
    const sum = d.reverse().reduce((a, n, i) => a + n * (i % 2 ? 1 : 3), 0);
    return (10 - (sum % 10)) % 10 === check;
  }
  // UPC-A is EAN-13 with a leading 0; keep one form so the same product always matches
  const normal = c => (c.length === 12 && /^\d+$/.test(c) ? '0' + c : c);

  async function makeDetector() {
    if (detect) return detect;
    if ('BarcodeDetector' in window) {
      try {
        const have = await window.BarcodeDetector.getSupportedFormats();
        const want = FORMATS.filter(f => have.includes(f));
        if (want.length) {
          const d = new window.BarcodeDetector({ formats: want });
          native = true;
          return (detect = async src => { const r = await d.detect(src); return r.length ? r[0].rawValue : null; });
        }
      } catch {}
    }
    const Z = await loadZXing();
    const reader = new Z.MultiFormatReader(), hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    reader.setHints(hints);
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const read = (w, h) => {
      const px = cx.getImageData(0, 0, w, h).data, lum = new Uint8ClampedArray(w * h);
      for (let i = 0, j = 0; i < lum.length; i++, j += 4) lum[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
      try { return reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum, w, h)))).getText(); } catch { return null; }
    };
    return (detect = async (src, full) => {
      const sw0 = src.videoWidth || src.naturalWidth || src.width, sh0 = src.videoHeight || src.naturalHeight || src.height;
      if (!sw0 || !sh0) return null;
      // live camera: read the middle band, where the guide box is. Photos: read the whole picture.
      const sw = full ? sw0 : sw0 * 0.86, sh = full ? sh0 : sh0 * 0.5, sx = (sw0 - sw) / 2, sy = (sh0 - sh) / 2;
      const scale = Math.min(1, 1100 / Math.max(sw, sh)), w = Math.round(sw * scale), h = Math.round(sh * scale);
      cv.width = w; cv.height = h; cx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
      let r = read(w, h);
      if (!r && !full) { // barcodes held sideways
        cv.width = h; cv.height = w; cx.save(); cx.translate(h, 0); cx.rotate(Math.PI / 2); cx.drawImage(src, sx, sy, sw, sh, 0, 0, w, h); cx.restore(); r = read(h, w);
      }
      return r;
    });
  }

  // start(video, onCode, onError): shows the camera in <video> and calls onCode(code) once
  async function start(video, onCode, onError) {
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return onError('no-camera');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (e) { return onError(e && e.name === 'NotAllowedError' ? 'denied' : 'no-camera'); }
    live = true;
    video.setAttribute('playsinline', ''); video.muted = true; video.srcObject = stream;
    try { await video.play(); } catch {}
    let d;
    try { d = await makeDetector(); } catch { stop(); return onError('no-reader'); }
    let last = null;
    const tick = async () => {
      if (!live) return;
      let code = null;
      try { if (video.readyState >= 2) code = await d(video); } catch {}
      if (code && validCode(code)) {
        // the built-in reader is very reliable; ZXing must see the same code twice in a row
        if (native || code === last) { stop(); try { navigator.vibrate && navigator.vibrate(60); } catch {} return onCode(normal(code)); }
        last = code;
      }
      if (live) timer = setTimeout(tick, 140);
    };
    tick();
  }
  function stop() {
    live = false; clearTimeout(timer);
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }
  // read a barcode from a photo (for when the live camera isn't allowed)
  async function fromFile(file) {
    const d = await makeDetector();
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const code = await d(img, true);
      return code && validCode(code) ? normal(code) : null;
    } finally { URL.revokeObjectURL(url); }
  }
  return { start, stop, fromFile, validCode, normal };
})();
