/* VERITAS shared settings. Change the Apps Script web-app URL HERE ONLY.
   It must end in /exec. After you redeploy the Apps Script as a new deployment, paste the new URL below.
   Loaded by admin.html, 3-REGISTER.html and every page in portal/. */
window.VERITAS_API_URL = "https://script.google.com/macros/s/AKfycbzbr05pOPVRG36n5lCZ0BdMJFsy7NdHGvP04FY0MCkIvLT8-grnL4lCKuU4AjNRuJDI/exec";

/* Supabase remains dormant. Portal authentication, data, SMS/email verification,
   and admin dashboard requests use the existing Apps Script deployment below. */
window.VERITAS_SUPABASE_URL = "";
window.VERITAS_SUPABASE_PUBLISHABLE_KEY = "";
window.VERITAS_SUPABASE_AUTH_ENABLED = false;
window.VERITAS_SUPABASE_API_ENABLED = false;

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
