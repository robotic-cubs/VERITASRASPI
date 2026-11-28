
// Google Apps Script deployment used by account login, portal records, and admin review.
window.VERITAS_API_URL = "https://script.google.com/macros/s/AKfycbzbr05pOPVRG36n5lCZ0BdMJFsy7NdHGvP04FY0MCkIvLT8-grnL4lCKuU4AjNRuJDI/exec";

/* Follow the machine serving the site; the Raspberry Pi hosts the website and FastAPI. */
(() => {
  if (!window.VERITAS_AI_URL) {
    const host = window.location.hostname || '127.0.0.1';
    const loopback = host === 'localhost' || host === '127.0.0.1';
    window.VERITAS_AI_URL = `http://${loopback ? '127.0.0.1' : host}:8000`;
  }
  if (!window.VERITAS_CAMERA_STREAM_URL) {
    const stream = new URL(window.VERITAS_AI_URL);
    stream.port = '8001';
    stream.pathname = '/video_feed';
    stream.search = '';
    stream.hash = '';
    window.VERITAS_CAMERA_STREAM_URL = stream.href;
  }
})();
/* Set to true only if you turned on PROTECT_AI_READS in veritas-backend/.env. */
window.VERITAS_AI_PROTECTED = false;
