// Google Apps Script deployment used by account login, portal records, and admin review.
window.VERITAS_API_URL = "https://script.google.com/macros/s/AKfycbzbr05pOPVRG36n5lCZ0BdMJFsy7NdHGvP04FY0MCkIvLT8-grnL4lCKuU4AjNRuJDI/exec";

/* AI service (FastAPI, veritas-backend). Live engine health and AI events on the admin pages come from here.
   Same PC: leave as is. If the backend runs on another machine, put that address here. */
// The Raspberry Pi hosts both the website and FastAPI. When a browser opens
// the site through the Pi's LAN address, use that same host for the AI API;
// local development on this computer keeps using loopback. HTTPS hosting
// should set VERITAS_AI_URL explicitly to an HTTPS FastAPI URL.
(() => {
  if (window.VERITAS_AI_URL) return;
  const host = window.location.hostname || '127.0.0.1';
  const loopback = host === 'localhost' || host === '127.0.0.1';
  window.VERITAS_AI_URL = `http://${loopback ? '127.0.0.1' : host}:8000`;
})();
// Camera feed is served by FastAPI itself; the FOOT and TOPDOWN URLs are assigned separately by the dashboard.
(() => {
  if (window.VERITAS_CAMERA_STREAM_URL) return;
  try {
    const stream = new URL(window.VERITAS_AI_URL);
    stream.port = '8000';
    stream.pathname = '/api/cameras/FOOT/stream';
    stream.search = '';
    stream.hash = '';
    window.VERITAS_CAMERA_STREAM_URL = stream.href;
  } catch {
    window.VERITAS_CAMERA_STREAM_URL = 'http://127.0.0.1:8000/api/cameras/FOOT/stream';
  }
})();
/* Set to true only if you turned on PROTECT_AI_READS in veritas-backend/.env. */
window.VERITAS_AI_PROTECTED = false;
