/* VERITAS shared settings. Change the Apps Script web-app URL HERE ONLY.
   It must end in /exec. After you redeploy the Apps Script as a new deployment, paste the new URL below.
   Loaded by admin.html, 3-REGISTER.html and every page in portal/. */
window.VERITAS_API_URL = "https://script.google.com/macros/s/AKfycbzbr05pOPVRG36n5lCZ0BdMJFsy7NdHGvP04FY0MCkIvLT8-grnL4lCKuU4AjNRuJDI/exec";

/* Supabase project connection. The publishable key is intended for browser clients;
   table access is controlled by the RLS policies in the Supabase migrations. */
window.VERITAS_SUPABASE_URL = "https://fvyaxrgafxbzngvqfpse.supabase.co";
window.VERITAS_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_6hlNqoBdcIhDVNomGdLN3g_Jze7-yH8";
/* Keep legacy portal API enabled until its workflows are migrated and parity checked. */
window.VERITAS_SUPABASE_AUTH_ENABLED = false;
/* Keep off until the Edge Function has parity for every site route. */
window.VERITAS_SUPABASE_API_ENABLED = false;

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
