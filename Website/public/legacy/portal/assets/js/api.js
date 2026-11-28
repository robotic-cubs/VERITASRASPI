/* VERITAS portal: shared client code (API calls, session, small helpers). Loaded after ../assets/js/veritas-config.js (project-level assets folder). */
const PORTAL_API = window.VERITAS_API_URL || ""; // set in ../assets/js/veritas-config.js
const PORTAL_ENTRY_URL = new URL(
  "../../../../portal.html",
  (document.currentScript && document.currentScript.src) || window.location.href,
).href;
const WEBSITE_ROOT_URL = new URL('.', PORTAL_ENTRY_URL).href;
const LOGIN_URL = new URL('login.html', WEBSITE_ROOT_URL).href;
const INDEX_URL = new URL('index.html', WEBSITE_ROOT_URL).href;
const V = (() => {
  const KEY = "veritas.portal.token";
  const store = {
    get: () => {
      try {
        return sessionStorage.getItem(KEY) || "";
      } catch (e) {
        return "";
      }
    },
    set: (t) => {
      try {
        sessionStorage.setItem(KEY, t);
      } catch (e) {}
    },
    clear: () => {
      try {
        Object.keys(sessionStorage).filter((k) => k.indexOf("veritas.memo.") === 0).forEach((k) => sessionStorage.removeItem(k));
        sessionStorage.removeItem(KEY);
      } catch (e) {}
    },
  };
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const money = (n, cur) =>
    n == null
      ? "Pending assessment"
      : new Intl.NumberFormat("en-PH", { style: "currency", currency: cur || "PHP" }).format(n);
  const dt = (iso, o) => {
    const d = new Date(iso);
    return isNaN(d) ? "-" : d.toLocaleString("en-PH", o || { dateStyle: "medium", timeStyle: "short" });
  };
  const date = (iso) => dt(iso, { dateStyle: "medium" }),
    time = (iso) => dt(iso, { timeStyle: "short" });
  const plate = (p, big) => `<span class="plate${big ? " lg" : ""}">${esc(p || "UNREAD")}</span>`;
  const BADGE = {
    Unpaid: "bad",
    "Pending Payment": "warn",
    Paid: "ok",
    Disputed: "info",
    Waived: "mute",
    Verified: "ok",
    Pending: "warn",
    Rejected: "bad",
    "Under Review": "warn",
    Failed: "bad",
    Cancelled: "mute",
    Expired: "mute",
    Open: "info",
    Upheld: "bad",
    Active: "ok",
    "Pending Verification": "warn",
  };
  const CLS = { ok: "g", warn: "o", bad: "r", mute: "n", info: "g" }; // admin.html badge colours: b-g green, b-o amber, b-r red, b-n neutral
  const badge = (s) => `<span class="b b-${CLS[BADGE[s] || "mute"]}">${esc(s)}</span>`;
  const METHOD = { gcash: "GCash", maya: "Maya", online_banking: "Online banking" };

    /* Speed: identical read-only calls made by several scripts on one page are sent once, and the answers that change rarely are
     remembered for a short time (sessionStorage, cleared on sign-out): "me" 30 s, "config" 5 min, "faq" 10 min. Any account change
     (login, profile, password, logout...) forgets them at once, so nothing the person just changed ever looks stale. */
    const TTL = { me: 30000, config: 300000, faq: 600000, dashboard: 12000, vehicles: 12000, violations: 12000, payments: 12000 };
  const WRITES = /^(login|signup|verify|resend|forgot|reset|profile|contact|password|logout|account|admin\/claim|vehicles\/(add|update|remove)|disputes\/create|payments\/(create|submit_ref|cancel|verify))/;
  const inflight = {};
  const mkey = (p) => "veritas.memo." + p;
  function forget() {
    Object.keys(inflight).forEach((k) => delete inflight[k]);
    Object.keys(TTL).forEach((p) => {
      try {
        sessionStorage.removeItem(mkey(p));
      } catch (e) {}
    });
  }
  function cached(path) {
    if (!TTL[path]) return null;
    try {
      const entry = JSON.parse(sessionStorage.getItem(mkey(path)) || "null");
      return entry && entry.tok === store.get() ? JSON.parse(entry.j) : null;
    } catch (e) {
      return null;
    }
  }
  function api(path, body, opts) {
    if (WRITES.test(path)) {
      const r = apiNet(path, body, opts);
      const done = () => forget();
      r.then(done, done);
      forget();
      return r;
    }
    if (!TTL[path] || (opts && opts.fresh)) return apiNet(path, body, opts);
    const tok = store.get();
    try {
      const c = JSON.parse(sessionStorage.getItem(mkey(path)) || "null");
      if (c && c.tok === tok && Date.now() - c.t < TTL[path]) return Promise.resolve(JSON.parse(c.j));
    } catch (e) {}
    const k = path + "|" + tok;
    if (inflight[k]) return inflight[k].then((j) => JSON.parse(j));
    const p = apiNet(path, body, opts).then((j) => {
      const s = JSON.stringify(j);
      try {
        sessionStorage.setItem(mkey(path), JSON.stringify({ tok, t: Date.now(), j: s }));
      } catch (e) {}
      return s;
    });
    inflight[k] = p;
    const clear = () => delete inflight[k];
    p.then(clear, clear);
    return p.then((s) => JSON.parse(s));
  }
  async function apiNet(path, body, opts) {
    const c = new AbortController(),
      to = setTimeout(() => c.abort(), 45000);
    try {
      const useSupabase = window.VERITAS_SUPABASE_API_ENABLED === true;
      let endpoint = PORTAL_API;
      let headers = { "Content-Type": "text/plain;charset=utf-8" };
      let payload = { ...(body || {}), path: "portal/" + path, token: store.get() };
      if (useSupabase) {
        const url = String(window.VERITAS_SUPABASE_URL || '').replace(/\/+$/, '');
        const key = String(window.VERITAS_SUPABASE_PUBLISHABLE_KEY || '');
        let session = null;
        try { session = JSON.parse(sessionStorage.getItem('veritas.supabase.session') || localStorage.getItem('veritas.supabase.session') || 'null'); } catch {}
        if (!url || !key) throw new Error('Supabase API is not configured.');
        endpoint = `${url}/functions/v1/veritas-api`;
        headers = { "Content-Type": "text/plain;charset=utf-8", apikey: key, Authorization: `Bearer ${session?.access_token || key}` };
        payload = { ...(body || {}), path: "portal/" + path };
      }
      const r = await fetch(endpoint, {
        method: "POST",
        signal: c.signal,
        headers,
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (j && j.error) {
        const e = new Error(j.error);
        e.status = j.status;
        e.code = j.code;
        e.field = j.field;
        if (j.code === "auth" && !(opts && opts.noRedirect)) {
          if (useSupabase) {
            try { sessionStorage.removeItem('veritas.supabase.session'); } catch {}
            try { localStorage.removeItem('veritas.supabase.session'); } catch {}
          } else store.clear();
          const login = new URL(LOGIN_URL);
          login.searchParams.set("expired", "1");
          const page = new URLSearchParams(location.search).get("page");
          const current = page === "app" ? "app.html" : location.pathname.split("/").pop();
          login.searchParams.set("next", current + location.hash);
          location.href = login.href;
        }
        throw e;
      }
      return j;
    } catch (e) {
      if (e.name === "AbortError") throw new Error("The system took too long to answer. Please try again.");
      if (e instanceof TypeError)
        throw new Error("Cannot reach the system. Check your connection and try again.");
      throw e;
    } finally {
      clearTimeout(to);
    }
  }
  /* Sign out for real: the server revokes THIS token first (route "logout"), then every trace of the session in the browser is removed.
     If the network is down the browser is still cleared, and the token expires on its own after the session length. */
  async function logout(dest) {
    if (store.get()) {
      try {
        await Promise.race([api("logout", {}, { noRedirect: true }), new Promise((r) => setTimeout(r, 6000))]);
      } catch (e) {}
    }
    store.clear();
    try {
      ["veritas.chat.sid", "veritas.chat.log"].forEach((k) => sessionStorage.removeItem(k));
      if (window.VERITAS_SUPABASE_API_ENABLED === true) {
        sessionStorage.removeItem("veritas.supabase.session");
        localStorage.removeItem("veritas.supabase.session");
      }
    } catch (e) {}
    if (dest) location.replace(dest);
    else {
      const index = new URL(INDEX_URL);
      index.searchParams.set("out", "1");
      location.replace(index.href);
    }
  }
  /* Back/forward cache can show an authenticated page after logout. When a page is restored from it, re-check for a session. */
  function guard() {
    addEventListener("pageshow", (e) => {
      if (e.persisted && !store.get()) location.replace(LOGIN_URL);
    });
  }
  function toast(t, bad) {
    let e = document.getElementById("toast");
    if (!e) {
      e = document.createElement("div");
      e.id = "toast";
      e.className = "toast";
      e.setAttribute("role", "status");
      document.body.appendChild(e);
    }
    e.textContent = t;
    e.className = "toast show" + (bad ? " bad" : "");
    clearTimeout(e._t);
    e._t = setTimeout(() => e.classList.remove("show"), 3200);
  }
  function say(el, text, ok) {
    el.textContent = text || "";
    el.className = "msg" + (text ? " show" : "") + (ok ? " ok" : "");
  }
  async function busy(btn, label, fn) {
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = label;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }
  const qs = (k) => new URLSearchParams(location.search).get(k);
  const safeNext = (n) => (/^[a-z0-9\-]+\.html(#[\w\/\-]*)?$/i.test(n || "") ? n : "app.html");
  // Where a signed-in person belongs. The role comes from the server (login / me), never from anything the browser stored.
  const home = (u) => (u && (u.role === "admin" || u.role === "super_admin") ? "../admin.html" : "app.html");
  return {
    api,
    cached,
    logout,
    guard,
    store,
    esc,
    money,
    dt,
    date,
    time,
    plate,
    badge,
    toast,
    say,
    busy,
    qs,
    safeNext,
    home,
    METHOD,
  };
})();
// React workflows use the same client and session implementation as the preserved page scripts.
window.V = V;
