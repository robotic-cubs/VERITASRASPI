
/* ==========================================================
   1. CONFIGURATION: edit these values to match your setup
   ========================================================== */
const API_BASE = window.VERITAS_API_URL || ""; /* set in veritas-config.js */
/* No sign-in screen here: administrators sign in on the public portal (portal/admin-login.html), which stores a short-lived session token.
   This page only reads that token. Every request is checked by the backend, so a missing or invalid token gets no data. */
const SESSION_KEY = "veritas.portal.token";
const SUPABASE_SESSION_KEY = "veritas.supabase.session";
const useSupabaseAdminData = () => window.VERITAS_SUPABASE_API_ENABLED === true;
let ADMIN_TOKEN = "";
try {
  ADMIN_TOKEN = sessionStorage.getItem(SESSION_KEY) || "";
  if (!ADMIN_TOKEN && useSupabaseAdminData()) {
    const supabaseSession = JSON.parse(sessionStorage.getItem(SUPABASE_SESSION_KEY) || localStorage.getItem(SUPABASE_SESSION_KEY) || "null");
    ADMIN_TOKEN = supabaseSession && supabaseSession.access_token || "";
  }
} catch (e) {}
function authLost(why, detail) {
  if (useSupabaseAdminData()) {
    document.documentElement.style.visibility = "";
    const message = detail || "No Supabase access token was available to the admin dashboard.";
    const main = document.querySelector("#main");
    if (main && !document.querySelector("#supabase-admin-auth-error")) main.insertAdjacentHTML("afterbegin", `<div id="supabase-admin-auth-error" class="panel" role="alert"><h2>Administrator session could not be verified</h2><p class="mut">${message}</p><a href="/portal.html?page=admin-login&force=1">Return to administrator login</a></div>`);
    return;
  }
  try {
    sessionStorage.removeItem(SESSION_KEY);
    if (useSupabaseAdminData()) sessionStorage.removeItem(SUPABASE_SESSION_KEY);
  } catch (e) {}
  ADMIN_TOKEN = "";
  location.replace("portal/admin-login.html?" + (why || "to=admin"));
}
const AUTH_MSG = /sign-in required|log in again|Admin token required|Administrator access required/i;
document.documentElement.style.visibility = "hidden"; /* hidden until the server confirms the administrator session */
if (!ADMIN_TOKEN) authLost("to=admin");
const CAMERA_API_BASE = String(window.VERITAS_AI_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const STREAM_URL = window.VERITAS_CAMERA_STREAM_URL || `${CAMERA_API_BASE}/api/cameras/FOOT/stream`;
/* Camera IDs match the FOOT/TOPDOWN frames relayed through FastAPI from the broker. */
const CAMERAS = [
  { slot: 1, id: "FOOT", name: "Camera 1", hw: "FOOT · XJS USB camera", stream: `${CAMERA_API_BASE}/api/cameras/FOOT/stream` },
  { slot: 2, id: "TOPDOWN", name: "Camera 2", hw: "PC camera · USB overview", stream: `${CAMERA_API_BASE}/api/cameras/TOPDOWN/stream` },
];

/* ==========================================================
   2. APP STATE: data loaded from the backend and the current page settings
   ========================================================== */
let DB = { vehicles: [], detections: [], violations: [], cameras: [], feed: {} },
  SHOWN = "",
  CSIG = "",
  liveBusy = false,
  MODE = "connecting",
  ERR = "",
  SYNC = 0,
  AUD = null,
  AUDM = {},
  REV = {},
  streamOK = {},
  streamEls = {},
  vF = "pending",
  selV = null,
  q = "",
  vq = "",
  dF = "all",
  camSel = "",
  ADMIN = "Admin";
try {
  ADMIN = localStorage.getItem("veritas_reviewer") || "Admin";
} catch (e) {}
const READY = (useSupabaseAdminData() && !!window.VERITAS_SUPABASE_URL && !!window.VERITAS_SUPABASE_PUBLISHABLE_KEY) || /^https:\/\/script\.google\.com\//.test(API_BASE);

/* ==========================================================
   3. SMALL HELPERS: escaping, formatting, dates, badges, tables, backend call
   ========================================================== */
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
const norm = (p) =>
    String(p || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, ""),
  st = (s) => String(s || "").toLowerCase();
async function call(path, body, ms) {
  const c = new AbortController(),
    to = setTimeout(() => c.abort(), ms || 20000);
  try {
    if (useSupabaseAdminData()) {
      const supabasePaths = {
        all: "portal/admin/dashboard",
        live: "portal/admin/dashboard",
        audit: "portal/admin/audit",
        "feed/clear": "portal/admin/feed/clear",
        "vehicles/delete": "portal/admin/vehicles/delete",
      "detections/delete": "portal/admin/detections/delete",
        "violations/approve": "portal/violations/approve",
        "violations/reject": "portal/violations/reject",
        "violations/plate-match": "portal/violations/plate-match",
      };
      const supabasePath = supabasePaths[path];
      if (!supabasePath) throw Object.assign(new Error(`The administrator action “${path}” is not migrated to Supabase yet.`), { code: "not_migrated", status: 501 });
      const url = String(window.VERITAS_SUPABASE_URL || "").replace(/\/+$/, "");
      const key = String(window.VERITAS_SUPABASE_PUBLISHABLE_KEY || "");
      let session = null;
      try { session = JSON.parse(sessionStorage.getItem(SUPABASE_SESSION_KEY) || localStorage.getItem(SUPABASE_SESSION_KEY) || "null"); } catch (e) {}
      const token = session?.access_token || ADMIN_TOKEN;
      const r = await fetch(`${url}/functions/v1/veritas-api`, {
        method: "POST", signal: c.signal,
        headers: { "Content-Type": "text/plain;charset=utf-8", apikey: key, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...(body || {}), path: supabasePath }),
      });
      const j = await r.json();
      if (!r.ok || (j && j.error)) {
        const e = new Error(j?.error || `Supabase request failed (${r.status}).`);
        e.status = j?.status || r.status; e.code = j?.code || ""; e.field = j?.field || "";
        if (e.code === "auth" || e.status === 401) authLost("expired=1&to=admin", `${supabasePath} returned HTTP ${r.status}: ${j?.error || "Unauthorized"}${j?.code ? ` (${j.code})` : ""}`);
        throw e;
      }
      return j;
    }
    const r =
      body === undefined
        ? await fetch(API_BASE + "?path=" + encodeURIComponent(path) + (ADMIN_TOKEN ? "&token=" + encodeURIComponent(ADMIN_TOKEN) : ""), { signal: c.signal })
        : await fetch(API_BASE, {
            method: "POST",
            signal: c.signal,
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ ...body, path, token: ADMIN_TOKEN }),
          });
    const j = await r.json();
    if (j && j.error) {
      if ((j.status === 401 || j.status === 403) && AUTH_MSG.test(j.error)) authLost("expired=1&to=admin");
      const e = new Error(j.error);
      e.status = j.status;
      throw e;
    }
    return j;
  } finally {
    clearTimeout(to);
  }
}
const plate = (p) => `<span class="plate">${esc(p || "UNREAD")}</span>`,
  pct = (n) => (n === "" || n == null ? "–" : Math.round(n * 100) + "%");
const conf = (n) => `<span class="bar"><i style="width:${Math.round((n || 0) * 100)}%"></i></span>${pct(n)}`;
const when = (i) => {
  const d = new Date(i);
  return isNaN(d)
    ? esc(i || "–")
    : d.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
};
const vt = (v) => when(v.date + "T" + v.time + "Z"),
  vms = (v) => new Date(v.date + "T" + v.time + "Z").getTime();
const ago = (i) => {
  const s = (Date.now() - new Date(i)) / 1e3;
  return isNaN(s)
    ? "never"
    : s < 60
      ? Math.round(s) + "s ago"
      : s < 3600
        ? Math.round(s / 60) + "m ago"
        : s < 86400
          ? Math.round(s / 3600) + "h ago"
          : Math.round(s / 86400) + "d ago";
};
const B = (t, c) => `<span class="b b-${c}">${esc(t)}</span>`;
const rv = (s) =>
  ({ pending: B("Pending review", "o"), confirmed: B("Confirmed", "r"), rejected: B("Rejected", "n") })[
    st(s)
  ] || B(s || "–", "n");
const toast = (t) => {
  const e = $("#toast");
  e.textContent = t;
  e.classList.add("show");
  setTimeout(() => e.classList.remove("show"), 2600);
};
const T = (w, t) =>
  `<abbr title="${esc(t)}" style="text-decoration:underline dotted;cursor:help">${w}</abbr>`;
const vmap = () => {
  const m = {};
  DB.vehicles.forEach((v) => (m[norm(v.plate_number)] = v));
  return m;
};
const regOf = (p) => {
  const k = norm(p);
  return !k ? "unread" : vmap()[k] ? "registered" : "unregistered";
};
const regB = (p) =>
  ({
    registered: B("Registered", "g"),
    unregistered: B("Unregistered", "r"),
    unread: B("Plate unread", "n"),
  })[regOf(p)];
const cnt = (s) => DB.violations.filter((v) => st(v.review_status) === s).length;
const ixOf = (l) => {
  const m = /intersection\s*([abc])\b/i.exec(l || "");
  return m ? m[1].toUpperCase() : "";
};
const camOn = (c) => st(c.status) === "connected";
const table = (h, rows, empty) =>
  rows
    ? `<div class="tw"><table><tr>${h.map((x) => `<th>${x}</th>`).join("")}</tr>${rows}</table></div>`
    : `<div class="mut" style="padding:8px 0">${empty}</div>`;
const guide = () => "";
const na = (t, why, need) =>
  `<div class="panel"><h2>${t} ${B("NOT CONNECTED", "n")}</h2><div class="mut">${why}</div><div style="margin-top:8px"><b>Backend still needed:</b> <span class="mut">${need}</span></div></div>`;

/* ==========================================================
   4. AI SERVICE (FastAPI): engine health and combined events
   ========================================================== */
/* AI integration layer: engine health + combined events from the FastAPI AI service. Real data only; nothing is simulated. ===== */
const AI_URL = String(window.VERITAS_AI_URL || "http://127.0.0.1:8000").replace(/\/+$/, ""),
  AI_PROT = window.VERITAS_AI_PROTECTED === true;
const AIX = { reach: "unknown", err: "", engines: [], events: [], counts: null, state: null, at: 0 },
  AIL = { leanbot: "Leanbot AI", pedestrian: "Pedestrian AI" };
const AIS = {
  ok: ["ONLINE", "g"],
  degraded: ["DEGRADED", "o"],
  error: ["ERROR", "r"],
  stopped: ["STOPPED", "n"],
  offline: ["OFFLINE", "r"],
  never_connected: ["NOT CONNECTED", "n"],
};
const AIEV = {
  DETECTED: "g",
  POTENTIAL_VIOLATION: "o",
  UNVERIFIED: "n",
  AWAITING_REVIEW: "o",
  CONFIRMED: "r",
  REJECTED: "n",
};
const AIHOW = {
  leanbot: "Double-click Start Camera Services.bat. The unified AI pipeline (model best.pt) reports here as soon as it is running.",
  pedestrian:
    "Double-click Start Camera Services.bat. Pedestrians are detected by the same unified AI pipeline (model best.pt) as the Leanbots.",
};
const AIOFFMSG = {
  leanbot:
    "The VERITAS AI camera system is not currently running. Start Start Camera Services.bat to initialize the unified AI detection system.",
  pedestrian:
    "The unified VERITAS AI camera system is not currently running. Start Start Camera Services.bat to initialize pedestrian and Leanbot detection.",
  all: "The unified VERITAS AI camera system is not currently running. Start Start Camera Services.bat to initialize pedestrian and Leanbot detection.",
};
/* One check for both sections: the backend must answer AND the unified pipeline must have reported in the last few seconds. */
const aiUp = () => AIX.reach === "online" && !!AIX.state && AIX.state.online === true;
const aiEng = (k) => AIX.engines.find((e) => e.engine === k),
  aiTxt = (s) => esc(String(s).replace(/_/g, " ").toLowerCase());
async function aiGet(p) {
  const c = new AbortController(),
    t = setTimeout(() => c.abort(), 4000);
  try {
    const r = await fetch(AI_URL + p, {
      signal: c.signal,
      headers: AI_PROT && ADMIN_TOKEN ? { "X-Admin-Token": ADMIN_TOKEN } : {},
    });
    if (!r.ok) {
      const e = new Error("HTTP " + r.status);
      e.status = r.status;
      throw e;
    }
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}
let aiBusy = false,
  aiT = 0;
async function aiLoad() {
  if (aiBusy) return;
  aiBusy = true;
  try {
    const [h, e, st] = await Promise.all([
      aiGet("/api/system/health"),
      aiGet("/api/events?limit=100"),
      aiGet("/api/ai/state").catch(() => null),
    ]);
    AIX.reach = "online";
    AIX.err = "";
    AIX.state = st;
    AIX.engines = h.engines || [];
    AIX.counts = h.event_counts || null;
    if (AIX.counts) AIX.counts.pedestrian_topdown_total = Number(h.pedestrian_topdown_events) || 0;
    AIX.events = Array.isArray(e) ? e : [];
    AIX.at = Date.now();
  } catch (x) {
    AIX.reach = "offline";
    AIX.state = null;
    AIX.err =
      x && x.status === 401
        ? "The AI service asked for the admin token."
        : x && x.status
          ? "The AI service answered with an error (" + x.status + ")."
          : "The AI service at " + AI_URL + " is not reachable.";
  } finally {
    aiBusy = false;
  }
  aiPaint();
}
function aiSoon() {
  clearTimeout(aiT);
  aiT = setTimeout(aiLoad, 400);
}
function aiStream() {
  if (!window.EventSource || AIX.es) return;
  try {
    const es = (AIX.es = new EventSource(
      AI_URL + "/api/stream" + (AI_PROT && ADMIN_TOKEN ? "?token=" + encodeURIComponent(ADMIN_TOKEN) : ""),
    ));
    ["event", "engine"].forEach((k) => es.addEventListener(k, aiSoon));
  } catch (e) {}
}
function aiPaint(fast) {
  pedIngest();
  document.querySelectorAll("[data-ai]").forEach((el) => {
    if (fast && !/^(live|engine|engines|pedsum|pedlive)/.test(el.dataset.ai)) return; /* live blocks only: tables the person may be reading stay put */
    el.innerHTML = aiBlock(el.dataset.ai);
  });
  if (!fast && (location.hash || "").slice(1) === "health" && !$("#dlg").open) render();
  pedPaint();
  publishAdminOverview();
}
function publishAdminOverview() {
  if ((!window.__VERITAS_REACT_ADMIN_OVERVIEW__ && !window.__VERITAS_REACT_ADMIN_LIVE__ && !window.__VERITAS_REACT_ADMIN_VMON__ && !window.__VERITAS_REACT_ADMIN_VIOLATIONS__ && !window.__VERITAS_REACT_ADMIN_REPORTS__ && !window.__VERITAS_REACT_ADMIN_VEHICLES__ && !window.__VERITAS_REACT_ADMIN_PEDS__ && !window.__VERITAS_REACT_ADMIN_SIGNALS__ && !window.__VERITAS_REACT_ADMIN_HEALTH__ && !window.__VERITAS_REACT_ADMIN_SETTINGS__) || !window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__) return;
  window.dispatchEvent(new CustomEvent('veritas-admin-overview-update', { detail: window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__() }));
}
let aiSBusy = false;
async function aiStateLoad() {
  if (aiSBusy || AIX.reach === "unknown") return;
  aiSBusy = true;
  try {
    const st = await aiGet("/api/ai/state"),
      was = AIX.reach;
    AIX.state = st;
    AIX.at = Date.now();
    if (was !== "online") {
      aiSBusy = false;
      return aiLoad();
    }
    aiPaint(true);
  } catch (x) {
    if (AIX.reach === "online") {
      AIX.reach = "offline";
      AIX.state = null;
      AIX.err = "The AI service at " + AI_URL + " is not reachable.";
      aiPaint(true);
    }
  } finally {
    aiSBusy = false;
  }
}
const aiWhy = () =>
  AIX.reach !== "online"
    ? esc(AIX.err)
    : AIX.state && AIX.state.never_connected
      ? "The backend is running, but the AI camera pipeline has not connected yet."
      : "The backend is running, but the AI camera pipeline has stopped reporting.";
const aiOff = (k) =>
  `<div class="mut" style="padding:8px 0">${AIX.reach === "unknown" ? "Contacting the AI service…" : esc(AIOFFMSG[k || "all"])}</div>` +
  (AIX.reach === "unknown" ? "" : `<div class="mut" style="font-size:12px">${aiWhy()}</div>`);
function aiEngineCard(k) {
  const lab = AIL[k];
  if (!aiUp())
    return `<div class="panel"><h2>${AIX.reach === "unknown" ? lab + " " + B("CHECKING", "n") : B(lab.toUpperCase() + ": AI SERVICE OFFLINE", "r")}</h2>${aiOff(k)}</div>`;
  const e = aiEng(k) || { status: "never_connected" },
    [t, c] = AIS[e.status] || [String(e.status).toUpperCase(), "n"],
    i = (e.instances || [])[0] || {},
    kv = (a, b) => `<div><small>${a}</small><span>${b}</span></div>`;
  return (
    `<div class="panel"><h2>${lab} ${B(t, c)}</h2>` +
    (e.status === "never_connected"
      ? `<div class="mut">No heartbeat has been received yet. ${AIHOW[k]}</div>`
      : `<div class="kv" style="grid-template-columns:1fr 1fr">${kv("Last heartbeat", ago(e.last_seen))}${kv("Model", esc(i.model || "not reported"))}${kv("Frame rate", i.fps == null ? "not reported" : esc(i.fps) + " fps")}${kv("Last frame", i.last_frame_at ? ago(i.last_frame_at) : "not reported")}${kv("Cameras", esc((i.camera_ids || []).join(", ") || "none reported"))}</div>` +
        (i.error ? `<div class="mut" style="margin-top:8px">${esc(i.error)}</div>` : "")) +
    `</div>`
  );
}
/* Live view of ONE category from the unified pipeline (same model, same frames, same process). Real values only. */
function aiLive(k) {
  if (!aiUp()) return "";
  const s = AIX.state,
    m = s[k] || { supported: false, count: 0, detections: [] },
    lab = k === "leanbot" ? "Leanbot" : "Pedestrian",
    kv = (a, b) => `<div><small>${a}</small><span>${b}</span></div>`,
    card = (t, v, n) => `<div class="card n"><small>${t}</small><strong>${v}</strong><em>${n}</em></div>`,
    status = `<div class="kv" style="grid-template-columns:1fr 1fr 1fr">${kv("Model", s.model_loaded ? B("LOADED", "g") : B("NOT LOADED", "r"))}${kv("Camera", s.camera_connected ? B("CONNECTED", "g") : B("DISCONNECTED", "r"))}${kv("Inference", s.inference_running ? B("RUNNING", "g") : B("STOPPED", "r"))}</div>`,
    info = `<div class="mut" style="margin-top:8px">Model ${esc(s.model || "–")} · ${s.fps == null ? "" : esc(s.fps) + " AI runs/s · "}${s.inference_ms == null ? "" : esc(s.inference_ms) + " ms per run · "}classes in the model: ${esc((s.classes || []).join(", ") || "–")}</div>`;
  if (!m.supported)
    return `<div class="panel"><h2>${lab} detection ${B("NOT AVAILABLE", "n")}</h2>${status}<div class="mut" style="margin-top:8px">The loaded model has no ${lab} class, so ${lab} detection is not available. Nothing is simulated.</div>${info}</div>`;
  const detections = k === "pedestrian" ? (m.detections || []).filter((d) => String(d.camera_id).toUpperCase() === "TOPDOWN") : (m.detections || []);
  const count = k === "pedestrian" ? detections.length : m.count;
  const rows = detections
    .map(
      (d) =>
        `<tr><td>${esc(d.label)}</td><td>${Math.round(d.confidence * 100)}%</td><td>${d.track_id == null ? "–" : esc(d.track_id)}</td><td class="mut">${d.box.map((v) => Math.round(v)).join(", ")}</td><td>${camLabel(d.camera_id)}</td><td title="${esc(d.timestamp)}">${ago(d.timestamp)}</td></tr>`,
    )
    .join("");
  return `<div class="panel"><h2>${lab} detections right now ${B(count + " in view", count ? "g" : "n")}</h2>${status}<div class="cards" style="margin-top:10px">${card("In view now", count, k === "pedestrian" ? "TOPDOWN camera" : "this moment")}${card("Frame rate", s.fps == null ? "–" : s.fps, "AI runs per second")}</div>${table(["Label", "Confidence", "Track ID", T("Box (x1, y1, x2, y2)", "Pixels in the camera picture"), "Camera", "Seen"], rows, "No " + lab + " in view right now.")}${info}</div>`;
}
function aiPedSummary() {
  if (!aiUp())
    return `${AIX.reach === "unknown" ? B("CHECKING", "n") : B("AI SERVICE OFFLINE", "r")}<div class="mut" style="margin-top:6px">${AIX.reach === "unknown" ? "Contacting the AI service…" : esc(AIOFFMSG.pedestrian)}</div>`;
  const p = AIX.state.pedestrian,
    c = AIX.counts && AIX.counts.pedestrian_topdown_total,
    r = (l, n) => `<div class="srow"><span class="mut">${l}</span><b>${n}</b></div>`;
  if (!p.supported)
    return `${B("NOT AVAILABLE", "n")}<div class="mut" style="margin-top:6px">The loaded model has no Pedestrian class.</div>`;
  return `${r("TOPDOWN pedestrians in view now", p.count)}${r("TOPDOWN pedestrian events stored", c ?? "–")}${r("Crosswalk occupancy and signal", '<span class="mut">not available</span>')}`;
}
function aiDetail(e) {
  const p = e.payload || {};
  if (e.engine === "leanbot") return p.plate_number ? "Plate " + esc(p.plate_number) : "Plate not read";
  return (
    [
      e.zone_id && "Zone " + esc(e.zone_id),
      p.rule_id && "Rule " + esc(p.rule_id),
      e.track_id != null && "Track " + esc(e.track_id),
    ]
      .filter(Boolean)
      .join(" · ") || "–"
  );
}
function aiFeed(k) {
  if (!aiUp()) return aiOff(k === "all" ? "all" : k);
  const ev = AIX.events.filter((e) => (k === "all" || e.engine === k) && (e.engine !== "pedestrian" || String(e.camera_id).toUpperCase() === "TOPDOWN"));
  return table(
    ["Time", "Engine", "Event", "Status", "Camera", "Detail", "Conf."],
    ev
      .slice(0, 50)
      .map(
        (e) =>
          `<tr><td title="${esc(e.timestamp)}">${ago(e.timestamp)}</td><td>${esc(AIL[e.engine] || e.engine)}</td><td>${aiTxt(e.event_type)}</td><td>${B(String(e.status).replace(/_/g, " "), AIEV[e.status] || "n")}</td><td>${esc(e.camera_id)}</td><td class="mut">${aiDetail(e)}${(e.evidence_refs || []).length ? " · evidence " + e.evidence_refs.length : ""}</td><td>${e.confidence == null ? "–" : Math.round(e.confidence * 100) + "%"}</td></tr>`,
      )
      .join(""),
    "No events stored yet. Events appear here as soon as an engine sends them. Nothing is simulated.",
  );
}
function aiStats(k) {
  const on = aiUp(),
    c = on && AIX.counts && AIX.counts[k],
    S = (n) => (c && c.by_status && c.by_status[n]) || 0,
    last = AIX.events.find((e) => e.engine === k),
    card = (t, v, n) => `<div class="card n"><small>${t}</small><strong>${v}</strong><em>${n}</em></div>`;
  return `<div class="cards">${card("Events stored", c ? c.total : "–", on ? "all time" : "AI service offline")}${card("Potential violations", c ? S("POTENTIAL_VIOLATION") : "–", "flagged by the AI")}${card("Awaiting review", c ? S("AWAITING_REVIEW") : "–", "evidence ready")}${card("Latest event", last ? ago(last.timestamp) : "–", on ? (last ? aiTxt(last.event_type) : "none yet") : "AI service offline")}</div>`;
}
function aiBlock(s) {
  const [a, b] = s.split(":");
  return a === "engine"
    ? aiEngineCard(b)
    : a === "engines"
      ? aiEngineCard("leanbot") + aiEngineCard("pedestrian")
      : a === "feed"
        ? aiFeed(b)
        : a === "stats"
          ? aiStats(b)
          : a === "live"
            ? aiLive(b)
            : a === "pedsum"
              ? aiPedSummary()
              : a === "pedlive"
                ? pedLive(b)
                : "";
}
function aiHealthRows() {
  const uni = ["Unified AI pipeline (best.pt)", aiUp() ? "ONLINE" : "OFFLINE", aiUp() ? "Model " + (AIX.state.model_loaded ? "loaded" : "NOT loaded") + " · camera " + (AIX.state.camera_connected ? "connected" : "DISCONNECTED") + " · inference " + (AIX.state.inference_running ? "running" : "STOPPED") : esc(AIOFFMSG.all)];
  if (AIX.reach !== "online")
    return [uni,
      [
        "AI integration service (FastAPI)",
        AIX.reach === "unknown" ? "WARNING" : "OFFLINE",
        esc(AIX.err || "Contacting the service…"),
      ],
      ["Leanbot AI engine", "WARNING", "Unknown: the AI service is not reachable."],
      ["Pedestrian AI engine", "WARNING", "Unknown: the AI service is not reachable."],
    ];
  const M = {
    ok: "ONLINE",
    degraded: "WARNING",
    error: "ERROR",
    stopped: "WARNING",
    offline: "OFFLINE",
    never_connected: "NOT INTEGRATED",
  };
  return [
    [
      "AI integration service (FastAPI)",
      "ONLINE",
      "Reachable at " + esc(AI_URL) + ", checked " + ago(AIX.at),
    ],
    uni,
    ...["leanbot", "pedestrian"].map((k) => {
      const e = aiEng(k) || { status: "never_connected" },
        i = (e.instances || [])[0] || {};
      return [
        AIL[k] + " engine",
        M[e.status] || "WARNING",
        e.status === "never_connected"
          ? "No heartbeat received yet"
          : "Last heartbeat " +
            ago(e.last_seen) +
            (i.model ? " · model " + esc(i.model) : "") +
            (i.error ? " · " + esc(i.error) : ""),
      ];
    }),
  ];
}

/* ==========================================================
   5. VEHICLE / CAMERA HELPERS shared by several pages
   ========================================================== */
const statB = (d) =>
  d.status === "resolved" ? B("Resolved", "g") : d.status === "dismissed" ? B("Dismissed", "n") : '<span class="mut">Open</span>';
const detRow = (d) =>
  `<tr data-det="${esc(d.detection_id)}"${window.AGSEL && AGSEL.det === d.detection_id ? ' class="sel"' : ""}><td>${plate(d.plate_number)}</td><td>${regB(d.plate_number)}</td><td>${conf(d.leanbot_confidence)}</td><td>${conf(d.plate_confidence)}</td><td>${esc(d.track_id === "" || d.track_id == null ? "–" : d.track_id)}</td><td>${camLabel(d.camera_id)}</td><td>${when(d.timestamp)}</td><td>${statB(d)}</td></tr>`;
const detHead = [
  "Plate",
  "Registration",
  T("Vehicle conf.", "How sure the AI is that it saw a vehicle"),
  T("Plate conf.", "How sure the AI is about the plate box"),
  T("Track ID", "Number the AI gives one vehicle while following it"),
  "Camera",
  "Time",
  T("Status", "Open, resolved or dismissed: set by you or by VERITAS AI"),
];
const bars = (rows, empty) => {
  const mx = Math.max(1, ...rows.map((r) => r[1]));
  return rows.length
    ? rows
        .map(
          (r) =>
            `<div class="hb"><span>${esc(r[0])}</span><div class="bar"><i style="width:${(r[1] / mx) * 100}%;${r[2] ? "background:" + r[2] : ""}"></i></div><em>${r[1]}</em></div>`,
        )
        .join("")
    : `<div class="mut">${empty || "No data yet."}</div>`;
};
const cols = (rows, empty) => {
  const mx = Math.max(1, ...rows.map((r) => r[1]));
  return rows.length
    ? `<div class="cols">${rows.map((r) => `<div title="${esc(r[0])}: ${r[1]}">${r[1]}<i style="height:${(r[1] / mx) * 85}%"></i>${esc(r[0])}</div>`).join("")}</div>`
    : `<div class="mut">${empty || "No data yet."}</div>`;
};
const pad = (n) => String(n).padStart(2, "0"),
  ld = (t) => {
    const d = new Date(t);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  };
const camLabel = (id) => {
    const c = CAMERAS.find((x) => x.id === id);
    return esc(c ? c.name : id);
  };
const camInfo = (c) => {
  const hb = DB.cameras.find((x) => x.camera_id === c.id),
    sheetOn = !!hb && camOn(hb),
    url = c.stream || (sheetOn && hb && !/127\.0\.0\.1|localhost/.test(hb.stream_url || "") ? hb.stream_url : ""),
    relayOn = streamOK[c.slot] === true;
  const state = relayOn || sheetOn ? "Online" : streamOK[c.slot] === false ? "Offline" : "Connecting";
  const savedRecent = DB.detections.filter(
    (d) => d.camera_id === c.id && Date.now() - new Date(d.timestamp) < 3e5,
  ).length;
  const liveFresh = aiUp() && Date.now() - (AIX.at || 0) < 10_000;
  const liveRecent = liveFresh
    ? ["leanbot", "plate", "pedestrian"].reduce((total, engine) => total + (((AIX.state?.[engine]?.detections) || []).filter((d) => d.camera_id === c.id && (!d.timestamp || Date.now() - new Date(d.timestamp).getTime() < 15_000)).length), 0)
    : 0;
  const recent = savedRecent + liveRecent;
  return { hb, on: relayOn || sheetOn, url, state, recent, stream: !!url };
};
const sb = (x) => B(x, { Online: "g", Offline: "r", Error: "o" }[x]);
const camBox = (c) => {
  return `<div class="cam" id="cs${c.slot}"><div class="cam-wait">Connecting to ${c.name} through FastAPI…</div></div>`;
};
const camHead = (c) => {
  const i = camInfo(c);
  return `<div class="ch"><div><b>${c.name}</b> <span class="mut">${c.hw}</span></div><div><span data-camera-badge="${c.slot}">${B(i.state.toUpperCase(), i.state === "Online" ? "g" : i.state === "Offline" ? "r" : "n")}</span> ${!i.on ? B("Not detecting", "n") : i.recent ? B("AI detections in view", "g") : B("No recent detections", "n")}</div></div>`;
};
function updateCameraRelayState(slot, online) {
  document.querySelectorAll(`[data-camera-badge="${slot}"]`).forEach((node) => { node.innerHTML = B(online ? "ONLINE" : "OFFLINE", online ? "g" : "r"); });
  document.querySelectorAll(`[data-camera-dot="${slot}"]`).forEach((node) => { node.className = `dot ${online ? "g" : "r"}`; });
  const onlineCount = CAMERAS.filter((camera) => streamOK[camera.slot] === true).length;
  const overall = document.querySelector("[data-overall-camera-status] b");
  if (overall) overall.innerHTML = B(MODE !== "live" ? "WARNING" : onlineCount === CAMERAS.length ? "ONLINE" : onlineCount ? "PARTIAL" : "CAMERAS OFFLINE", MODE !== "live" || onlineCount < CAMERAS.length ? "o" : "g");
  const unit = document.querySelector("[data-camera-unit] b");
  if (unit) unit.innerHTML = B(onlineCount === CAMERAS.length ? "Online" : onlineCount ? "Partial" : "Offline", onlineCount === CAMERAS.length ? "g" : onlineCount ? "o" : "r");
}
function events() {
  const E = [],
    loc = (id) => ixOf((DB.cameras.find((c) => c.camera_id === id) || {}).location);
  DB.detections.forEach((d) => {
    const t = new Date(d.timestamp).getTime();
    if (t)
      E.push({
        t,
        k: "det",
        title: "Vehicle detected",
        plate: d.plate_number,
        ix: loc(d.camera_id),
        st: regOf(d.plate_number),
        go: regOf(d.plate_number) === "registered" ? "p:" + d.plate_number : "",
      });
  });
  DB.violations.forEach((v) => {
    const t = vms(v);
    if (t)
      E.push({
        t,
        k: "vio",
        title: "Violation recorded",
        vt: v.violation_type,
        plate: v.plate_number,
        ix: ixOf(v.location) || v.location || "",
        st: v.review_status,
        go: "v:" + v.violation_id,
      });
  });
  return E;
}
const split = () => {
  const o = { registered: 0, unregistered: 0, unread: 0 };
  DB.detections.forEach((d) => o[regOf(d.plate_number)]++);
  return o;
};

/* ==========================================================
   6. LIVE PAGE: latest detections feed
   ========================================================== */
/* Latest detections: one row per vehicle per camera (the backend updates rows instead of adding duplicates) ---------- */
const FEED_MAX = 50;
let FLOC = {};
try {
  FLOC = JSON.parse(localStorage.getItem("veritas_feed_local") || "{}") || {};
} catch (e) {}
const tms = (i) => {
  const t = new Date(i).getTime();
  return isNaN(t) ? 0 : t;
};
const camSig = () =>
  CAMERAS.map((c) => {
    const i = camInfo(c);
    return i.state + i.stream;
  }).join("|");
const feedCut = (id) => Math.max(tms((DB.feed || {})["cleared:" + id]), +FLOC[id] || 0);
const feedRows = (c) => {
  const cut = feedCut(c.id);
  return DB.detections
    .filter((d) => d.camera_id === c.id && tms(d.timestamp) > cut)
    .sort((a, b) => tms(b.timestamp) - tms(a.timestamp));
};
const fTime = (t) => {
  const d = new Date(t),
    T = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return ld(t) === ld(Date.now())
    ? T
    : d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + T;
};
const feedHead = [
  "Plate",
  "Registration",
  T("Vehicle", "Vehicle confidence: how sure the AI is that it saw a vehicle"),
  T("Plate", "Plate confidence: how sure the AI is about the plate"),
  T("Track", "Track ID the AI gives one vehicle while following it"),
  "Last detected",
];
const feedRow = (d) => {
  const t = tms(d.timestamp),
    s = (Date.now() - t) / 1e3,
    hits = Number(d.hits) || 1,
    un = !norm(d.plate_number),
    tk = d.track_id === "" || d.track_id == null ? '<span class="mut">–</span>' : esc(d.track_id);
  const stt =
    s < 10
      ? '<span class="dot g"></span>Tracking'
      : s < 60
        ? "Seen " + Math.round(s) + "s ago"
        : "Left view · " + ago(d.timestamp);
  return `<tr data-det="${esc(d.detection_id)}"${window.AGSEL && AGSEL.det === d.detection_id ? ' class="sel"' : ""}><td>${un ? '<span class="plate un">UNREAD</span>' : plate(d.plate_number)}</td><td>${regB(d.plate_number)}</td><td>${conf(d.leanbot_confidence)}</td><td>${conf(d.plate_confidence)}</td><td>${tk}</td><td class="ft">${fTime(t)}<small>${stt} · ${hits}×</small></td></tr>`;
};
const vehCol = (c) => {
  const all = feedRows(c),
    rows = all.slice(0, FEED_MAX),
    cleared = feedCut(c.id) > 0;
  const hd = `<div class="fch"><b>Vehicle / Leanbot detections</b>${B(all.length + (all.length === 1 ? " vehicle" : " vehicles"), all.length ? "g" : "n")}</div>`;
  if (!rows.length)
    return `<div class="fcol vcol">${hd}<div class="fempty"><b>${cleared ? "Feed cleared" : "No detections yet"}</b><span>${cleared ? "Waiting for new detections from " + c.name + ". History is kept." : "Vehicles detected by " + c.name + " will appear here."}</span></div></div>`;
  return `<div class="fcol vcol">${hd}<div class="fsc"><table><colgroup><col style="width:19%"><col style="width:19%"><col style="width:15%"><col style="width:15%"><col style="width:8%"><col style="width:24%"></colgroup><tr>${feedHead.map((x) => `<th>${x}</th>`).join("")}</tr>${rows.map(feedRow).join("")}</table></div>${all.length > FEED_MAX ? `<div class="mut fnote">Showing the ${FEED_MAX} most recently updated of ${all.length}.</div>` : ""}</div>`;
};

/* ---- Pedestrian feed: real pedestrian boxes from the unified AI (/api/ai/state) + PEDESTRIAN_DETECTED events (/api/events).
   One entry per camera + track ID: new boxes for the same track update that entry, they never add another. Nothing is simulated. ---- */
const PED = {},
  PEDUN = {},
  PEDEP = {},
  PEDWAS = {},
  PEDHIST = [],
  PED_WIN = 5 * 60e3,
  PED_KEEP = 10 * 60e3,
  PED_MAX = 50;
let PEDCUT = {};
try {
  PEDCUT = JSON.parse(localStorage.getItem("veritas_ped_cut") || "{}") || {};
} catch (e) {}
const pedCam = (id) => ((AIX.state && AIX.state.cameras) || []).find((x) => x.camera_id === id);
const pedOn = (id) => {
  const k = pedCam(id);
  return !!(aiUp() && k && k.online && k.camera_connected && k.inference_running);
};
function pedIngest() {
  const now = Date.now(),
    seen = new Set();
  CAMERAS.forEach((c) => {
    const on = pedOn(c.id);
    if (PEDWAS[c.id] && !on) PEDEP[c.id] = (PEDEP[c.id] || 0) + 1; /* AI stopped: track IDs restart when it comes back, so they must not match old entries */
    PEDWAS[c.id] = on;
    PEDUN[c.id] = 0;
  });
  const dets = aiUp() && AIX.state.pedestrian ? AIX.state.pedestrian.detections || [] : [];
  dets.forEach((d) => {
    if (String(d.camera_id).toUpperCase() !== "TOPDOWN" || !pedOn("TOPDOWN")) return;
    if (d.track_id == null) {
      PEDUN[d.camera_id]++; /* the tracker has not trusted this box yet: counted, not listed (it has no identity to deduplicate on) */
      return;
    }
    const k = d.camera_id + "|" + (PEDEP[d.camera_id] || 0) + "|" + d.track_id;
    seen.add(k);
    const e = PED[k] || (PED[k] = { key: k, camera_id: d.camera_id, track_id: d.track_id, first: now, peak: 0 });
    e.last = now;
    e.conf = d.confidence;
    e.peak = Math.max(e.peak, d.confidence);
    e.box = d.box;
    e.label = d.label;
  });
  Object.values(PED).forEach((e) => {
    e.live = seen.has(e.key);
  });
  /* tracks the 2-second polling missed (seen and gone between two reads) come back from the saved events, once each */
  (AIX.events || []).forEach((ev) => {
    if (ev.engine !== "pedestrian" || ev.track_id == null || String(ev.camera_id).toUpperCase() !== "TOPDOWN") return;
    const t = tms(ev.timestamp),
      k = "ev|" + ev.event_id;
    if (!t || t <= (+PEDCUT[ev.camera_id] || 0) || PED[k]) return;
    if (Object.values(PED).some((e) => e.camera_id === ev.camera_id && e.track_id === ev.track_id && t >= e.first - 15e3 && t <= e.last + 15e3)) return;
    const p = ev.payload || {};
    PED[k] = { key: k, camera_id: ev.camera_id, track_id: ev.track_id, first: t, last: t, conf: ev.confidence, peak: ev.confidence, box: p.bbox || null, label: p.label, live: false };
  });
  Object.keys(PED).forEach((k) => {
    if (now - PED[k].last > PED_KEEP) delete PED[k];
  });
  /* in-view count of Camera 2 over time, sampled from what this page actually received (null = AI not reporting) */
  const c2 = CAMERAS[1],
    lastS = PEDHIST[PEDHIST.length - 1];
  if (!lastS || now - lastS.t >= 1500) {
    PEDHIST.push({ t: now, n: pedOn(c2.id) ? Object.values(PED).filter((e) => e.camera_id === c2.id && e.live).length + (PEDUN[c2.id] || 0) : null });
    while (PEDHIST.length && now - PEDHIST[0].t > PED_WIN) PEDHIST.shift();
  }
}
function pedClear() {
  const now = Date.now();
  CAMERAS.forEach((c) => (PEDCUT[c.id] = now));
  Object.keys(PED).forEach((k) => delete PED[k]);
  try {
    localStorage.setItem("veritas_ped_cut", JSON.stringify(PEDCUT));
  } catch (e) {}
}
const pedStatus = (c) => {
  if (AIX.reach === "unknown") return { t: "CHECKING", c: "n", m: "Contacting the AI service…" };
  if (AIX.reach !== "online" || !AIX.state) return { t: "AI SERVICE OFFLINE", c: "r", m: AIOFFMSG.pedestrian };
  const k = pedCam(c.id);
  if (!k) return { t: "NOT CONNECTED", c: "n", m: c.name + " (" + c.id + ") has not reported to the unified AI pipeline." };
  if (!k.online) return { t: "AI OFFLINE", c: "r", m: "The AI program for " + c.name + " is not running. Start Start Camera Services.bat." };
  if (!k.camera_connected) return { t: "CAMERA DOWN", c: "o", m: c.name + " is not giving pictures to the AI." };
  if (!k.inference_running) return { t: "AI PAUSED", c: "o", m: "The AI program is running but not analysing " + c.name + "." };
  if (!AIX.state.pedestrian || !AIX.state.pedestrian.supported) return { t: "NO PEDESTRIAN CLASS", c: "o", m: "The loaded model has no Pedestrian class." };
  return { t: "LIVE", c: "g", m: "" };
};
const pedRows = (c) =>
  Object.values(PED)
    .filter((e) => e.camera_id === c.id && e.last >= (+PEDCUT[c.id] || 0))
    .sort((a, b) => b.last - a.last);
const pedRow = (e) => {
  const bx = Array.isArray(e.box) && e.box.length === 4 ? e.box.map(Math.round) : null,
    stt = e.live ? '<span class="dot g"></span>Tracking' : "Left view · " + ago(e.last);
  return `<tr><td>${esc(e.label || "Pedestrian")}<small class="mut" style="display:block">${T("P-" + String(e.track_id).padStart(3, "0"), "Track ID the AI gives one pedestrian while following it")}</small></td><td>${conf(e.conf)}</td><td class="pbox">${bx ? bx[0] + "," + bx[1] + "<br>" + (bx[2] - bx[0]) + "×" + (bx[3] - bx[1]) + " px" : "–"}</td><td class="ft">${fTime(e.last)}<small>${stt}</small></td></tr>`;
};
const pedCol = (c) => {
  const s = pedStatus(c),
    all = pedRows(c),
    rows = all.slice(0, PED_MAX),
    un = PEDUN[c.id] || 0,
    cleared = (+PEDCUT[c.id] || 0) > 0,
    nLive = all.filter((e) => e.live).length + un;
  const hd = `<div class="fch"><b>Pedestrian detections</b>${B(s.c === "g" ? nLive + " in view" : s.t, s.c === "g" && nLive ? "g" : s.c)}</div>`;
  const pend = un ? `<div class="mut fnote">${un} pedestrian${un === 1 ? "" : "s"} in view, waiting for a track ID.</div>` : "";
  if (!rows.length)
    return `<div class="fcol pcol">${hd}<div class="fempty">${
      s.c === "g"
        ? un
          ? `<b>Pedestrian${un === 1 ? "" : "s"} detected</b><span>Waiting for the tracker to give a track ID.</span>`
          : `<b>${cleared ? "Feed cleared" : "No pedestrians detected."}</b><span>${cleared ? "Waiting for new detections from " + c.name + ". History is kept." : "Pedestrians seen by " + c.name + " will appear here."}</span>`
        : `<b>${esc(s.t)}</b><span>${esc(s.m)}</span>`
    }</div></div>`;
  return `<div class="fcol pcol">${hd}${s.c === "g" ? "" : `<div class="mut fnote">${esc(s.m)}</div>`}<div class="fsc"><table><colgroup><col style="width:26%"><col style="width:24%"><col style="width:22%"><col style="width:28%"></colgroup><tr><th>Pedestrian</th><th>${T("Confidence", "How sure the AI is that it saw a pedestrian")}</th><th>${T("Box", "Bounding box in the camera picture: x,y of the top-left corner, then width × height in pixels")}</th><th>Last detected</th></tr>${rows.map(pedRow).join("")}</table></div>${pend}${all.length > PED_MAX ? `<div class="mut fnote">Showing the ${PED_MAX} most recently updated of ${all.length}.</div>` : ""}</div>`;
};
const combinedCol = () => {
  const vehicles = CAMERAS.flatMap(feedRows),
    pedestrians = CAMERAS.flatMap(pedRows),
    liveBoxes = ["leanbot", "plate"].flatMap((category) => ((AIX.state && AIX.state[category] && AIX.state[category].detections) || []).filter((d) => CAMERAS.some((c) => c.id === d.camera_id)).map((d) => ({ ...d, category }))),
    vehicleTracks = new Set(vehicles.map((d) => `${d.camera_id}|${d.track_id}`).filter((key) => !key.endsWith('|null'))),
    aiRows = liveBoxes.filter((d) => d.category !== "leanbot" || d.track_id == null || !vehicleTracks.has(`${d.camera_id}|${d.track_id}`)),
    rows = [
      ...vehicles.map((item) => ({ kind: "vehicle", item, camera_id: item.camera_id, at: tms(item.timestamp), key: "vehicle:" + item.camera_id + ":" + item.detection_id })),
      ...aiRows.map((item, index) => ({ kind: item.category, item, camera_id: item.camera_id, at: tms(item.timestamp), key: "ai:" + item.category + ":" + item.camera_id + ":" + (item.track_id == null ? index : item.track_id) })),
      ...pedestrians.map((item) => ({ kind: "pedestrian", item, camera_id: item.camera_id, at: item.last, key: "ped:" + item.key })),
    ].sort((a, b) => b.at - a.at).slice(0, FEED_MAX),
    livePedestrians = pedestrians.filter((item) => item.live).length + CAMERAS.reduce((sum, c) => sum + (PEDUN[c.id] || 0), 0),
    aiOnline = aiUp();
  const renderRow = (entry) => {
    if (entry.kind === "pedestrian") {
      const p = entry.item;
      return `<tr><td>${camLabel(entry.camera_id)}</td><td>Pedestrian</td><td>${esc(p.label || "Pedestrian")}</td><td>–</td><td>${conf(p.conf)}</td><td>${p.track_id == null ? "–" : esc("P-" + String(p.track_id).padStart(3, "0"))}</td><td>${fTime(p.last)}<small>${p.live ? "Tracking" : "Left view"}</small></td></tr>`;
    }
    if (entry.kind === "vehicle") {
      const d = entry.item, t = tms(d.timestamp);
      return `<tr data-det="${esc(d.detection_id)}"><td>${camLabel(entry.camera_id)}</td><td>Vehicle / Leanbot</td><td>${norm(d.plate_number) ? plate(d.plate_number) : '<span class="plate un">UNREAD</span>'}</td><td>${regB(d.plate_number)}</td><td>Vehicle ${conf(d.leanbot_confidence)} · Plate ${conf(d.plate_confidence)}</td><td>${d.track_id == null ? "–" : esc(d.track_id)}</td><td>${fTime(t)}<small>${Number(d.hits) || 1}×</small></td></tr>`;
    }
    const d = entry.item;
    return `<tr><td>${camLabel(entry.camera_id)}</td><td>${entry.kind === "plate" ? "Plate" : "Leanbot"}</td><td>${esc(d.label || entry.kind)}</td><td>–</td><td>${conf(d.confidence)}</td><td>${d.track_id == null ? "–" : esc(d.track_id)}</td><td>${fTime(d.timestamp)}</td></tr>`;
  };
  const count = `${vehicles.length} vehicles · ${livePedestrians} pedestrians`;
  return `<div class="fcol combined-col"><div class="fch"><b>Combined detections · all cameras</b>${B(count, rows.length ? "g" : aiOnline ? "n" : "r")}</div>${rows.length ? `<div class="fsc"><table><thead><tr><th>Camera</th><th>Class</th><th>Detection</th><th>Registration</th><th>Confidence</th><th>Track</th><th>Last detected</th></tr></thead><tbody>${rows.map(renderRow).join("")}</tbody></table></div>` : `<div class="fempty"><b>${aiOnline ? "No detections in view." : "AI SERVICE OFFLINE"}</b><span>${aiOnline ? "Vehicle and plate detections from both cameras; pedestrian detections from TOPDOWN only." : esc(AIOFFMSG.all)}</span></div>`}</div>`;
};
const feedBody = () => `<div class="fhd"><b>Shared detections</b><span class="mut">Camera 1 + Camera 2</span></div>${combinedCol()}`;/* Replaces one column in place and keeps its scroll position. */
function paintCol(c, sel, html) {
  const b = $("#feed" + c.slot),
    col = b && b.querySelector(sel);
  if (!col) return;
  const sc = col.querySelector(".fsc"),
    y = sc ? sc.scrollTop : 0;
  col.outerHTML = html;
  const n = b.querySelector(sel + " .fsc");
  if (n) n.scrollTop = y;
}
function pedPaint() {
  if (!$("#feedall")) return;
  paintCol({ slot: "all" }, ".combined-col", combinedCol());
}/* ---- Pedestrian Safety tab blocks. Every number comes from /api/ai/state, /api/events or the tracks above. ---- */
function pedSpark() {
  const now = Date.now(),
    H = PEDHIST.filter((x) => now - x.t <= PED_WIN);
  if (H.length < 2) return '<div class="mut" style="padding:16px 0">Collecting samples…</div>';
  const W = 300,
    Y = 70,
    mx = Math.max(2, ...H.map((x) => x.n || 0)),
    X = (t) => ((t - (now - PED_WIN)) / PED_WIN) * W,
    Yv = (n) => Y - 6 - (n / mx) * (Y - 14);
  let seg = [],
    segs = [];
  H.forEach((x) => {
    if (x.n == null) {
      if (seg.length) segs.push(seg);
      seg = [];
    } else seg.push(x);
  });
  if (seg.length) segs.push(seg);
  const gaps = H.filter((x) => x.n == null).length;
  const body = segs
    .map((g) => {
      const pts = [];
      g.forEach((x, i) => {
        if (i) pts.push(X(x.t).toFixed(1) + "," + Yv(g[i - 1].n).toFixed(1));
        pts.push(X(x.t).toFixed(1) + "," + Yv(x.n).toFixed(1));
      });
      const last = g[g.length - 1];
      pts.push(X(Math.min(now, last.t + 2500)).toFixed(1) + "," + Yv(last.n).toFixed(1));
      return `<polygon class="ar" points="${X(g[0].t).toFixed(1)},${Y - 6} ${pts.join(" ")} ${X(Math.min(now, last.t + 2500)).toFixed(1)},${Y - 6}"/><polyline class="ln" points="${pts.join(" ")}"/>`;
    })
    .join("");
  return `<svg class="spark" viewBox="0 0 ${W} ${Y}" preserveAspectRatio="none" role="img" aria-label="Pedestrians in view on Camera 2 over the last 5 minutes">${body}</svg><div class="axl"><span>5 min ago</span><span>peak ${Math.max(...H.map((x) => x.n || 0))} in view${gaps ? " · gaps = AI not reporting" : ""}</span><span>now</span></div>`;
}
function pedBars() {
  const evs = (AIX.events || []).filter((e) => e.engine === "pedestrian" && String(e.camera_id).toUpperCase() === "TOPDOWN"),
    total = Number(AIX.counts?.pedestrian_topdown_total) || 0,
    now = Date.now(),
    BK = 5 * 60e3,
    N = 12,
    t0 = now - N * BK;
  let skip = 0;
  if (total > evs.length && evs.length) {
    const old = Math.min(...evs.map((e) => tms(e.timestamp)));
    if (old > t0) skip = Math.min(N, Math.floor((old - t0) / BK)); /* the list holds only the newest 100 events: older buckets are unknown, not zero */
  }
  const cnt = Array(N).fill(0);
  evs.forEach((e) => {
    const t = tms(e.timestamp);
    if (t >= t0 && t <= now) cnt[Math.min(N - 1, Math.floor((t - t0) / BK))]++;
  });
  const mx = Math.max(3, ...cnt),
    bw = 300 / N;
  const bars = cnt
    .map((n, i) => {
      const h = i < skip ? 0 : (n / mx) * 58,
        x = i * bw + 3;
      return i < skip
        ? `<rect class="nd" x="${x}" y="64" width="${bw - 6}" height="2"><title>Older than the 100 newest events kept in view</title></rect>`
        : `<rect class="bk" x="${x}" y="${66 - h}" width="${bw - 6}" height="${Math.max(h, n ? 2 : 0)}" rx="2"><title>${n} new pedestrian track${n === 1 ? "" : "s"}, ${(N - i) * 5 - 5}–${(N - i) * 5} min ago</title></rect>${n ? "" : `<rect class="nd" x="${x}" y="64" width="${bw - 6}" height="2"/>`}`;
    })
    .join("");
  return `<svg class="spark" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label="New pedestrian tracks per 5 minutes over the last hour">${bars}</svg><div class="axl"><span>60 min ago</span><span>${evs.length ? "most per 5 min: " + Math.max(...cnt) : "no pedestrian events in this period"}</span><span>now</span></div>`;
}
function pedLive(k) {
  const c2 = CAMERAS.find((camera) => camera.id === "TOPDOWN"),
    up = aiUp(),
    card = (t, v, n, cl) => `<div class="card ${cl || (up ? "" : "n")}"><small>${t}</small><strong>${v}</strong><em>${n}</em></div>`,
    sum = (c) => {
      const t = Object.values(PED).filter((e) => e.camera_id === c.id && e.live).length;
      return { t, n: t + (PEDUN[c.id] || 0) };
    };
  if (k === "top") {
    const topdownTracks = Object.values(PED).filter((e) => e.camera_id === "TOPDOWN"),
      live = topdownTracks.filter((e) => e.live),
      a2 = sum(c2),
      avg = live.length ? Math.round((live.reduce((x, e) => x + e.conf, 0) / live.length) * 100) + "%" : "–",
      tot = AIX.reach === "online" && AIX.counts ? AIX.counts.pedestrian_topdown_total : "–",
      lab = up ? B("UNIFIED AI ONLINE", "g") : AIX.reach === "unknown" ? B("CHECKING", "n") : B(AIX.reach === "online" ? "UNIFIED AI OFFLINE" : "AI SERVICE OFFLINE", "r"),
      det = up
        ? `<span class="mut">Model ${esc(AIX.state.model || "–")}${AIX.state.fps == null ? "" : " · " + esc(AIX.state.fps) + " AI runs/s"}${AIX.state.inference_ms == null ? "" : " · " + esc(AIX.state.inference_ms) + " ms per run"}</span>`
        : `<span class="mut">${esc(AIX.reach === "unknown" ? "Contacting the AI service…" : AIOFFMSG.pedestrian)}</span>`;
    return `<div class="pstrip">${lab}${det}</div><div class="cards">${card("In view now", up ? a2.n : "–", up ? "TOPDOWN camera" : "AI not reporting")}${card("Active tracks", up ? live.length : "–", "TOPDOWN pedestrians with a track ID")}${card("Tracks, last 10 min", topdownTracks.length, "seen by this dashboard on TOPDOWN")}${card("Average confidence", up ? avg : "–", "TOPDOWN tracks now")}${card("Events stored", tot, "TOPDOWN pedestrian events")}</div>`;
  }
  if (k === "badge") {
    const i = camInfo(c2),
      live = i.stream && streamOK[c2.slot] === true;
    return live ? `<span class="b b-g"><span class="dot g"></span>LIVE</span>` : B(i.state === "Online" ? "CONNECTING" : i.state === "Error" ? "NO SIGNAL" : "OFFLINE", i.state === "Online" ? "n" : i.state === "Error" ? "o" : "r");
  }
  if (k === "camst") {
    const i = camInfo(c2),
      s = pedStatus(c2);
    return `${sb(i.state)} ${B(/^AI/.test(s.t) ? s.t : "AI: " + s.t, s.c)}`;
  }
  if (k === "chart")
    return `<div class="pch"><h3>Pedestrians in view · TOPDOWN · last 5 minutes</h3>${pedSpark()}<div class="mut fnote">Counted from the TOPDOWN AI data this page received since it was opened.</div></div><div class="pch"><h3>New TOPDOWN pedestrian tracks · last hour</h3>${pedBars()}<div class="mut fnote">From saved pedestrian events whose source camera is TOPDOWN.</div></div>`;
  if (k === "tracks") {
    const all = Object.values(PED)
        .filter((e) => e.camera_id === "TOPDOWN" && e.last >= (+PEDCUT[e.camera_id] || 0))
        .sort((a, b) => b.last - a.last),
      rows = all.slice(0, 12)
        .map(
          (e) =>
            `<tr><td>${T("P-" + String(e.track_id).padStart(3, "0"), "Track ID the AI gives one pedestrian while following it")}</td><td>${camLabel(e.camera_id)}</td><td>${conf(e.conf)}</td><td class="pbox">${Array.isArray(e.box) && e.box.length === 4 ? e.box.map(Math.round).join(", ") : "–"}</td><td>${e.live ? '<span class="dot g"></span>Tracking' : "Left view"}</td><td class="mut">${Math.max(0, Math.round((e.last - e.first) / 1e3))} s</td><td class="mut">${ago(e.last)}</td></tr>`,
        )
        .join(""),
      hd = `<h2>Live pedestrian monitoring · ${c2.name}</h2>`,
      empty = up ? "No pedestrians detected." : esc(AIX.reach === "unknown" ? "Contacting the AI service…" : AIOFFMSG.pedestrian);
    return `<div class="panel">${hd}${table(["Track", "Camera", "Confidence", T("Box (x1, y1, x2, y2)", "Pixels in the camera picture"), "Status", T("Tracked for", "Time between first and last sighting"), "Last seen"], rows, empty)}${all.length > 12 ? `<div class="mut fnote">Showing the 12 most recent of ${all.length}. Full list: Live AI Monitoring.</div>` : ""}</div>`;
  }
  if (k === "safety") {
    const n = sum(c2).n,
      tile = (t, b, cl, why, need) => `<div class="tile ${cl}"><div class="th"><b>${t}</b>${b}</div><div class="mut">${why}</div>${need ? `<div class="need"><b>Needed:</b> <span class="mut">${need}</span></div>` : ""}</div>`;
    return `<div class="panel"><h2>Crosswalk &amp; pedestrian safety</h2><div class="tiles">${tile("Pedestrian activity", up ? B(n ? n + " IN VIEW" : "NONE IN VIEW", n ? "g" : "n") : B("AI OFFLINE", "r"), up ? "g" : "n", up ? "Measured by the unified AI model on the live camera pictures." : "No live data while the AI is not reporting.")}${tile("Crosswalk status", B("NOT CONNECTED", "n"), "n", "The model finds pedestrians but cannot tell whether one is on the crosswalk.", "a calibrated crosswalk zone for the camera")}${tile("Traffic signal state", B("NOT CONNECTED", "n"), "n", "No signal controller reports the phase, so no colour is shown rather than guessing. Violations are not confirmed while the signal state is unverified.", "a signal-controller feed (Raspberry Pi)")}${tile("Crossing extension", B("NOT ACTIVE", "n"), "n", "Planned rule: normal crossing 15 s; if a pedestrian is still detected, extend by 10 s until clear, within a safety limit. Nothing has been extended.", "crosswalk zone + signal controller")}</div></div>`;
  }
  if (k === "events") {
    const ev = AIX.reach === "online" ? (AIX.events || []).filter((e) => e.engine === "pedestrian" && String(e.camera_id).toUpperCase() === "TOPDOWN").slice(0, 8) : [];
    return `<div class="panel"><h2>Recent pedestrian events</h2>${ev.length ? `<ul class="tl">${ev.map((e) => `<li><span class="tt" title="${esc(e.timestamp)}">${ago(e.timestamp)}</span><span><span class="dot g"></span>${(t => t.charAt(0).toUpperCase() + t.slice(1))(aiTxt(e.event_type))} · ${camLabel(e.camera_id)}${e.track_id != null ? " · P-" + String(e.track_id).padStart(3, "0") : ""}</span><span class="mut" style="margin-left:auto">${e.confidence == null ? "–" : Math.round(e.confidence * 100) + "%"}</span></li>`).join("")}</ul>` : `<div class="mut" style="padding:8px 0">${AIX.reach === "online" ? "No pedestrian events stored yet." : AIX.reach === "unknown" ? "Contacting the AI service…" : "The AI service is not reachable, so saved events cannot be read."}</div>`}<div class="mut fnote">Only pedestrian detections are recorded. Crossing, crosswalk and signal events are not generated yet.</div></div>`;
  }
  return "";
}
/* Refreshes only the two lists and the status text. The video and the rest of the page are not re-rendered. */
function liveUpdate() {
  if (camSig() !== CSIG) {
    render();
    return;
  }
  if ($("#feedall")) paintCol({ slot: "all" }, ".combined-col", combinedCol());
  CAMERAS.forEach((c) => {
    const h = $("#chd" + c.slot);
    if (h) h.innerHTML = camHead(c);
    const i = camInfo(c),
      hb = $("#hb" + c.slot);
    if (hb) hb.textContent = i.hb ? ago(i.hb.last_seen) : "never";
    const ldt = $("#ld" + c.slot);
    if (ldt) {
      const d = DB.detections.find((x) => x.camera_id === c.id);
      ldt.textContent = d ? ago(d.timestamp) : "never";
    }
  });
}async function liveRefresh() {
  if (liveBusy || loading || !READY) return;
  liveBusy = true;
  try {
    const a = await call("live");
    DB.detections = a.detections || [];
    DB.vehicles = a.vehicles || DB.vehicles;
    DB.cameras = a.cameras || DB.cameras;
    DB.feed = a.feed || {};
    MODE = "live";
    SYNC = Date.now();
    publishAdminOverview();
    if ($("#feedgrid") && !$("#dlg").open) liveUpdate();
  } catch (e) {
    if (e.status === 404) load();
  }
  liveBusy = false;
}
function clearFeed() {
  const d = $("#dlg");
  d.onclose = null;
  d.innerHTML = `<h2>Clear Latest Detections?</h2><p class="mut">This empties the vehicle and pedestrian lists for <b>Camera 1</b> and <b>Camera 2</b> on this page. A vehicle or pedestrian that is detected again afterwards will appear again.</p><p class="mut"><b>Not deleted:</b> detection history, saved pedestrian events, violation records, the registered vehicles list, camera logs, and the data behind Reports.</p><div class="tools" style="margin-top:12px"><button class="pri" id="fyes">Clear latest detections</button><button id="fno">Cancel</button></div>`;
  $("#fno").onclick = () => d.close();
  $("#fyes").onclick = async () => {
    d.close();
    await doClear();
  };
  d.showModal();
}
async function doClear() {
  pedClear(); /* pedestrian list: cleared here (and remembered in this browser); pedestrian events stay saved in the backend */
  try {
    if (MODE !== "live") throw new Error("offline");
    const r = await call("feed/clear", { camera_id: "all", reviewer: ADMIN });
    DB.feed = DB.feed || {};
    Object.keys(r.cleared || {}).forEach((c) => (DB.feed["cleared:" + c] = r.cleared[c]));
    toast("Latest detections cleared. History was kept.");
    liveUpdate();
    publishAdminOverview();
    return { ok: true, scope: "backend" };
  } catch (e) {
    if (e.status === 401) {
      toast("Admin token rejected. Nothing was cleared.");
      return { ok: false, error: "Administrator session rejected. Nothing was cleared." };
    }
    CAMERAS.forEach((c) => {
      const t = Math.max(
        0,
        ...DB.detections.filter((x) => x.camera_id === c.id).map((x) => tms(x.timestamp)),
      );
      if (t) FLOC[c.id] = t;
    });
    try {
      localStorage.setItem("veritas_feed_local", JSON.stringify(FLOC));
    } catch (_) {}
    toast("Cleared on this browser only; the backend did not confirm. History was kept.");
    liveUpdate();
    publishAdminOverview();
    return { ok: true, scope: "browser" };
  }
}

/* ==========================================================
   7. DATA LOADING & CAMERA STREAM CHECKS
   ========================================================== */
/* Camera streams. probe() asks the bridge's tiny /health page (NOT the endless video stream) for every camera IN PARALLEL, so a dead camera
   can never delay another one. /health also carries a boot id: if a bridge restarted, its video element is rebuilt instead of staying frozen. */
const streamBoot = {};
const healthUrl = (u) => (/\/api\/cameras\/(FOOT|TOPDOWN)\/stream(\?.*)?$/i.test(u) ? u.replace(/\/stream(\?.*)?$/, "/health") : /\/video_feed(\?.*)?$/.test(u) ? u.replace(/\/video_feed(\?.*)?$/, "/health") : u);
const killStream = (el) => {
  if (!el) return;
  el.onload = el.onerror = null;
  el.src = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  el.removeAttribute("src");
}; /* really closes the video connection */
async function probeOne(c) {
  const u = camInfo(c).url;
  if (!u) {
    delete streamOK[c.slot];
    return;
  }
  const k = new AbortController(),
    t = setTimeout(() => k.abort(), 3000),
    hu = healthUrl(u);
  try {
    if (hu === u) {
      await fetch(u, { mode: "no-cors", signal: k.signal, cache: "no-store" });
      k.abort();
      streamOK[c.slot] = true;
    } else {
      let h = null;
      const r = await fetch(hu, { signal: k.signal, cache: "no-store" });
      h = r.ok ? await r.json() : null;
      streamOK[c.slot] = h?.online === true;
      updateCameraRelayState(c.slot, streamOK[c.slot]);
      if (h && h.boot) {
        const el = streamEls[c.slot];
        if (el && el.dataset.boot && el.dataset.boot !== String(h.boot)) {
          killStream(el);
          delete streamEls[c.slot];
        }
        streamBoot[c.slot] = String(h.boot);
      }
    }
  } catch (e) {
    streamOK[c.slot] = false;
    updateCameraRelayState(c.slot, false);
  }
  clearTimeout(t);
}
const probe = () => Promise.all(CAMERAS.map(probeOne));
let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  try {
    if (!READY) throw new Error("No Apps Script URL set");
    const a = await call("all");
    DB = {
      vehicles: a.vehicles || [],
      detections: a.detections || [],
      violations: a.violations || [],
      cameras: a.cameras || [],
      feed: a.feed || {},
    };
    MODE = "live";
    ERR = "";
    SYNC = Date.now();
    if (AUD !== false) {
      try {
        const l = await call("audit");
        AUD = true;
        AUDM = {};
        (l || []).forEach((x) => (AUDM[x.record_id] = x.timestamp));
      } catch (e) {
        AUD = false;
      }
    }
  } catch (e) {
    MODE = READY ? "offline" : "nourl";
    ERR = e.message || "Request failed";
  }
  await probe();
  const c = $("#conn");
  c.querySelector(".dot").className = "dot " + (MODE === "live" ? "g" : "r");
  c.querySelector("span:last-child").textContent =
    MODE === "live"
      ? (useSupabaseAdminData() ? "Supabase connected · synced " : "Google Sheet connected · synced ") + ago(SYNC)
      : MODE === "nourl"
        ? "No Apps Script URL set"
        : "Sheet unreachable";
  loading = false;
  publishAdminOverview();
  if (!$("#dlg").open) {
    if ((location.hash || "").slice(1) === "live" && $("#feedgrid") && MODE === SHOWN) liveUpdate();
    else render();
  }
}

/* Camera calibration writes the runtime .npy files through Calibrate.bat. */
const CAMERA_LABELS = { FOOT: 'Camera 1', TOPDOWN: 'Camera 2' };
/* ==========================================================
   9. PAGES: each function in V returns the HTML of one page
   ========================================================== */
/* ==========================================================
   VEHICLE VERIFICATION: owner claims waiting for administrator approval.
   Uses the Driver Portal admin routes (portal/admin/vehicles, portal/admin/vehicles/decide). The server checks the
   administrator role on every call; this page only shows what the server returns and never decides anything itself.
   Sign-in comes from portal/admin-login.html (session token kept in sessionStorage, same site). No token is stored in this file.
   ========================================================== */
const PV_TOKEN_KEY = "veritas.portal.token";
let PV = { st: "idle", rows: [], f: "Pending", sel: "", err: "", t: 0, busy: "", loading: false };
const pvTok = () => {
  try {
    return sessionStorage.getItem(PV_TOKEN_KEY) || "";
  } catch (e) {
    return "";
  }
};
async function pvCall(path, body) {
  const tok = pvTok();
  if (!tok) {
    const e = new Error("Administrator sign-in required.");
    e.code = "auth";
    throw e;
  }
  const c = new AbortController(),
    to = setTimeout(() => c.abort(), 30000);
  try {
    const r = await fetch(API_BASE, {
      method: "POST",
      signal: c.signal,
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...(body || {}), path: "portal/" + path, token: tok }),
    });
    const j = await r.json();
    if (j && j.error) {
      const e = new Error(j.error);
      e.status = j.status;
      e.code = j.code;
      throw e;
    }
    return j;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("The system took too long to answer.");
    if (e instanceof TypeError) throw new Error("Cannot reach the backend. Check the connection.");
    throw e;
  } finally {
    clearTimeout(to);
  }
}
async function pvLoad() {
  if (PV.loading) return;
  PV.loading = true;
  const f = PV.f;
  try {
    const r = await pvCall("admin/vehicles", { status: f });
    if (f !== PV.f) return;
    PV.rows = r.vehicles || [];
    PV.st = "ok";
    PV.err = "";
  } catch (e) {
    if (f !== PV.f) return;
    PV.st = e.code === "auth" || e.code === "forbidden" ? e.code : "err";
    PV.err = e.message || "Request failed";
    PV.rows = [];
    if (e.code === "auth" || e.code === "forbidden") authLost("expired=1&to=admin");
  } finally {
    PV.loading = false;
    PV.t = Date.now();
    if ((location.hash || "").slice(1) === "vehicles" && !$("#dlg").open && !document.activeElement?.closest?.("textarea,input,select")) render();
  }
}
function pvAsk(o) {
  return new Promise((res) => {
    const d = $("#dlg");
    d.innerHTML = `<h2>${o.title}</h2><p class="mut">${o.body}</p><label>Remarks${o.need ? " (required)" : " (optional)"}</label><textarea id="dm" maxlength="300"></textarea><div class="tools" style="margin-top:12px"><button class="${o.cls}" id="dy">${o.ok}</button><button id="dn">Cancel</button></div>`;
    d.onclose = () => res(null);
    $("#dn").onclick = () => d.close();
    $("#dy").onclick = () => {
      const m = $("#dm").value.trim();
      if (o.need && !m) {
        toast("A reason is required.");
        return;
      }
      d.onclose = null;
      d.close();
      res({ remarks: m });
    };
    d.showModal();
  });
}
async function pvDecide(id, ap) {
  const l = PV.rows.find((x) => x.link_id === id);
  if (!l || PV.busy) return;
  if (l.verification_status !== "Pending") {
    toast("This registration is no longer pending.");
    pvLoad();
    return;
  }
  const o = l.owner || {},
    who = esc(o.name || "the applicant");
  const r = await pvAsk({
    title: (ap ? "Approve" : "Reject") + " vehicle " + esc(l.plate_number) + "?",
    body: ap
      ? "This verifies " +
        who +
        " as the owner of " +
        esc(l.plate_number) +
        ". Violations for this plate will then be shown to their account." +
        (l.competing_claims
          ? " " + l.competing_claims + " other pending claim(s) for this plate will be rejected automatically."
          : "")
      : "This rejects the registration of " +
        esc(l.plate_number) +
        " by " +
        who +
        ". The applicant will see your reason and can register again. A reason is required.",
    ok: ap ? "Approve vehicle" : "Reject vehicle",
    cls: ap ? "pri" : "dng",
    need: !ap,
  });
  if (!r) return;
  PV.busy = id;
  render();
  try {
    await pvCall("admin/vehicles/decide", { link_id: id, decision: ap ? "verify" : "reject", remarks: r.remarks });
    toast(ap ? "Vehicle " + l.plate_number + " approved." : "Vehicle " + l.plate_number + " rejected.");
    if (PV.sel === id) PV.sel = "";
  } catch (e) {
    if (e.code === "auth" || e.code === "forbidden") {
      authLost("expired=1&to=admin");
      return;
    } else toast((e.status === 409 ? "Not changed: " : "Could not save: ") + e.message);
  }
  PV.busy = "";
  PV.loading = false;
  await pvLoad(); /* always re-read from the backend so the list shows the stored status */
  render();
}

/* ==========================================================
   ADMIN MANAGEMENT: create administrators, activate / deactivate them. Every rule is enforced by the backend
   (portal/admin/admins*); the roles are super_admin (roboticcubs@gmail.com only) and admin.
   ========================================================== */
let ME = null,
  AM = { st: "idle", rows: [], err: "", t: 0, busy: false, loading: false, d: { email: "", first_name: "", last_name: "", password: "" } };
function amInit() {
  const a = document.querySelector('aside a[href="#admins"]');
  if (a) a.style.display = ME && ME.can_manage ? "" : "none";
  if (ME && ME.must_change_pw && !$("#pwbar")) {
    const d = document.createElement("div");
    d.id = "pwbar";
    d.setAttribute("style", "position:fixed;left:0;right:0;top:0;z-index:60;background:#f5a524;color:#1a1200;padding:6px 12px;text-align:center;font-size:13px");
    d.innerHTML = 'You are still using an initial password. <a href="portal/app.html#/profile" style="color:inherit;font-weight:600;text-decoration:underline">Change it now</a> <button type="button" id="pwx" style="margin-left:8px;padding:0 8px">Dismiss</button>';
    document.body.appendChild(d);
    $("#pwx").onclick = () => d.remove();
  }
}
async function amLoad() {
  if (AM.loading) return;
  AM.loading = true;
  try {
    AM.rows = (await pvCall("admin/admins", {})).admins || [];
    AM.st = "ok";
    AM.err = "";
  } catch (e) {
    if (e.code === "auth") return authLost("expired=1&to=admin");
    AM.st = "err";
    AM.err = e.message || "Request failed";
  } finally {
    AM.loading = false;
    AM.t = Date.now();
    if ((location.hash || "").slice(1) === "admins" && !$("#dlg").open && !document.activeElement?.closest?.("textarea,input,select")) render();
  }
}
async function amAct(kind, id) {
  const a = AM.rows.find((x) => x.user_id === id);
  if (!a || AM.busy) return;
  const on = kind === "on",
    perm = kind === "grant" || kind === "revoke";
  const r = await pvAsk({
    title: (perm ? (kind === "grant" ? "Allow " : "Remove ability of ") + esc(a.email) + (kind === "grant" ? " to manage administrators?" : " to manage administrators?") : (on ? "Activate " : "Deactivate ") + esc(a.email) + "?"),
    body: perm
      ? kind === "grant"
        ? "They will be able to create administrators and activate or deactivate ordinary administrators. They can never change the super administrator."
        : "They will keep normal administrator access but lose the ability to manage administrators."
      : on
        ? "They will be able to sign in and use the dashboard again."
        : "They are signed out immediately and cannot use the dashboard until activated again.",
    ok: perm ? (kind === "grant" ? "Allow" : "Remove") : on ? "Activate" : "Deactivate",
    cls: on || kind === "grant" ? "pri" : "dng",
    need: false,
  });
  if (!r) return;
  AM.busy = true;
  render();
  try {
    if (perm) await pvCall("admin/admins/perms", { user_id: id, manage_admins: kind === "grant" });
    else await pvCall("admin/admins/status", { user_id: id, active: on });
    toast("Saved.");
  } catch (e) {
    if (e.code === "auth") return authLost("expired=1&to=admin");
    toast("Not changed: " + e.message);
  }
  AM.busy = false;
  AM.loading = false;
  await amLoad();
  render();
}
async function amCreate() {
  const d = AM.d;
  if (AM.busy) return;
  if (!d.email || !d.first_name || !d.last_name) return toast("Enter the email, first name and last name.");
  if (!confirm("Create administrator account for " + d.email + "?" + (d.password ? "" : "\n\nA temporary password will be emailed to them."))) return;
  AM.busy = true;
  render();
  try {
    const r = await pvCall("admin/admins/create", { email: d.email, first_name: d.first_name, last_name: d.last_name, password: d.password });
    toast(r.emailed ? "Administrator created. A temporary password was emailed." : "Administrator created. Give them the password you set; they must verify their email at first sign-in.");
    AM.d = { email: "", first_name: "", last_name: "", password: "" };
  } catch (e) {
    if (e.code === "auth") return authLost("expired=1&to=admin");
    toast("Not created: " + e.message);
  }
  AM.busy = false;
  AM.loading = false;
  await amLoad();
  render();
}
document.addEventListener("input", (e) => {
  const k = e.target.dataset && e.target.dataset.am;
  if (k && k in AM.d) AM.d[k] = e.target.value;
});
document.addEventListener("submit", (e) => {
  if (e.target.id === "amf") {
    e.preventDefault();
    amCreate();
  }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-amact]");
  if (b) amAct(b.dataset.amact, b.dataset.id);
});

/* Recent system activity.
   Every saved vehicle detection, violation and camera-offline event is turned into an entry; nothing is deleted from DB or the Sheet.
   Routine detections of the SAME plate on the SAME camera on the SAME day are shown as one row with a ×count (first/last time in the tooltip);
   plate-unread detections and every violation stay as separate rows. */
let actF = "all";
const AIC = {
  det: '<path d="M5 15l1.6-4.6A2 2 0 0 1 8.5 9h7a2 2 0 0 1 1.9 1.4L19 15"/><rect x="4" y="15" width="16" height="4" rx="1.2"/><path d="M7.5 19v1.5M16.5 19v1.5"/>',
  vio: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.4"/>',
  cam: '<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3M3 3l18 18"/>',
};
const aIcon = (k) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${AIC[k]}</svg>`;
function actItems(inf) {
  const out = [],
    grp = {};
  DB.detections.forEach((d) => {
    const t = new Date(d.timestamp).getTime();
    if (!t) return;
    const pl = String(d.plate_number || "").trim(),
      key = pl ? "d|" + ld(t) + "|" + pl + "|" + d.camera_id : "d|" + (d.detection_id || t);
    let g = grp[key];
    if (!g) {
      g = grp[key] = { t, t0: t, n: 0, k: "det", c: "", imp: false, title: "Vehicle detected", body: `${plate(d.plate_number)} ${regB(d.plate_number)}`, go: regOf(d.plate_number) === "registered" ? "p:" + pl : "" };
      out.push(g);
    }
    g.n++;
    g.t = Math.max(g.t, t);
    g.t0 = Math.min(g.t0, t);
  });
  DB.violations.forEach((v) => {
    const t = vms(v);
    if (t)
      out.push({ t, t0: t, n: 1, k: "vio", c: "r", imp: true, title: "Violation recorded", body: `${esc(v.violation_type)} · ${plate(v.plate_number)} ${rv(v.review_status)}`, go: "v:" + v.violation_id });
  });
  CAMERAS.forEach((c, k) => {
    const t = inf[k].hb && !inf[k].on ? new Date(inf[k].hb.last_seen).getTime() : 0;
    if (t) out.push({ t, t0: t, n: 1, k: "cam", c: "o", imp: true, title: "Camera offline", body: `${esc(CAMERA_LABELS[c.id] || c.name)}, last heartbeat`, go: "" });
  });
  return out.sort((a, b) => b.t - a.t);
}
function actPanel(inf) {
  const all = actItems(inf),
    raw = DB.detections.length + DB.violations.length,
    imp = all.filter((i) => i.imp),
    list = actF === "imp" ? imp : actF === "det" ? all.filter((i) => !i.imp) : all,
    MAX = 150,
    shown = list.slice(0, MAX),
    today = ld(Date.now()),
    yest = ld(Date.now() - 864e5),
    tm = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    dayLab = (t) => (ld(t) === today ? "Today" : ld(t) === yest ? "Yesterday" : new Date(t).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }));
  let last = "",
    h = "";
  shown.forEach((i) => {
    const dl = dayLab(i.t);
    if (dl !== last) {
      h += `<div class="acth">${dl}</div>`;
      last = dl;
    }
    const tip = i.n > 1 ? `Seen ${i.n} times, first ${when(i.t0)}, latest ${when(i.t)}` : when(i.t);
    h += `<div class="acti ${i.imp ? "imp " + i.c : ""}"><span class="at" title="${tip}">${tm(i.t)}</span><span class="ai">${aIcon(i.k)}</span><span class="ab"><b>${i.title}</b>${i.body}</span><span class="ar">${i.n > 1 ? `<span class="ax" title="${tip}">×${i.n}</span>` : ""}${i.go ? `<button data-go="${esc(i.go)}">Open</button>` : ""}</span></div>`;
  });
  const tabs = [
    ["all", "All", all.length],
    ["imp", "Important", imp.length],
    ["det", "Routine detections", all.length - imp.length],
  ]
    .map(([k, n, c]) => `<button data-af="${k}" class="${actF === k ? "on" : ""}">${n} <span class="mut">${c}</span></button>`)
    .join("");
  return `<div class="panel"><h2>Recent system activity</h2><div class="tabs">${tabs}</div><div class="actw">${h || '<div class="mut" style="padding:8px 0">' + (actF === "all" ? "Nothing recorded yet." : "No entries in this view.") + "</div>"}</div><div class="actn">${list.length > MAX ? `Showing the newest ${MAX} of ${list.length} entries. ` : ""}${raw} saved records in total, grouped into ${all.length} entries. Nothing is deleted: full lists are in <a href="#vmon" style="color:var(--g)">Vehicle Monitoring</a> and <a href="#violations" style="color:var(--g)">Violation Management</a>.</div></div>`;
}
const V = {
  overview() {
    const C = CAMERAS,
      s = split(),
      db = MODE === "live",
      inf = C.map(camInfo),
      up = inf.filter((i) => i.state === "Online").length,
      today = ld(Date.now()),
      ev = events().filter((e) => ld(e.t) === today);
    const ov = !db ? ["OFFLINE", "r"] : up === 2 ? ["ONLINE", "g"] : ["WARNING", "o"],
      ch = (l, t, c) => `<span class="sc" ${l === "Overall" ? 'data-overall-camera-status="1"' : ""}><i class="dot ${c}"></i>${l}: <b>${t}</b></span>`;
    const row = (l, n, c) =>
      `<div class="srow"><span class="mut">${l}</span><b ${c ? `style="color:var(--${c})"` : ""}>${n}</b></div>`;
    /* Intersection camera: one intersection with both FOOT and TOPDOWN camera feeds. */
    const nOn = inf.filter((i) => i.state === "Online").length,
      uTxt = !db ? ["Unknown", "n"] : nOn === C.length ? ["Online", "g"] : nOn ? ["Partial", "o"] : ["Offline", "r"],
      ixPanel = `<div class="panel"><h2>Intersection cameras</h2><div class="srow" data-camera-unit><span class="mut">Camera unit</span><b>${B(uTxt[0], uTxt[1])}</b></div>${C.map((c, k) => `<div class="srow"><span class="mut">${CAMERA_LABELS[c.id] || c.name}</span><b data-camera-badge="${c.slot}">${B(inf[k].state.toUpperCase(), inf[k].state === "Online" ? "g" : inf[k].state === "Connecting" ? "n" : "r")}</b></div>`).join("")}${row("Traffic light", B("Not connected", "n"))}</div>`;
    const todayPanel = `<div class="panel"><h2>Today</h2>${row("Detections", ev.filter((e) => e.k === "det").length)}${row("Violations recorded", ev.filter((e) => e.k === "vio").length)}</div>`;
    return `<div class="top"><div><h1>Dashboard Overview</h1><p class="sub">Project V.E.R.I.T.A.S.: vehicle enforcement, pedestrian safety and live signal monitoring.</p></div><div style="text-align:right"><b id="clk"></b><br><span class="mut">${db ? "Synced " + ago(SYNC) : "Not synced"}</span></div></div>
<div class="sbar">${ch("Overall", ov[0], ov[1])}${ch("Raspberry Pi 5", "Not reported", "")}${C.map((c, k) => `<span class="sc"><i class="dot ${inf[k].state === "Online" ? "g" : "n"}" data-camera-dot="${c.slot}"></i>${c.name}: <b data-camera-badge="${c.slot}">${B(inf[k].state.toUpperCase(), inf[k].state === "Online" ? "g" : inf[k].state === "Connecting" ? "n" : "r")}</b></span>`).join("")}${ch("Google Sheet", db ? "ONLINE" : "OFFLINE", db ? "g" : "r")}${ch("System module", "Not connected", "")}</div>
<div class="grp"><div class="panel"><h2>Vehicle Monitoring</h2>${row("Vehicle detections saved", DB.detections.length)}${row("Registered", s.registered, "g")}${row("Unregistered", s.unregistered, "r")}${row("Plate unread", s.unread)}</div>
<div class="panel"><h2>Violation Monitoring</h2>${row("Total detected", DB.violations.length)}${row("Pending review", cnt("pending"), "o")}${row("Confirmed", cnt("confirmed"), "r")}${row("Rejected", cnt("rejected"))}</div>
<div class="panel"><h2>Pedestrian Safety</h2><div data-ai="pedsum">${aiBlock("pedsum")}</div></div></div>
<div class="ov"><div class="col"><div class="panel"><h2>Live monitoring <a class="lk" href="#live">Open Live AI Monitoring →</a></h2><div class="cams2">${C.map((c) => `<div>${camHead(c)}${camBox(c)}</div>`).join("")}</div></div>
<div class="panel"><h2>Recent violations <a class="lk" href="#violations">View all violation records →</a></h2>${table(
      ["Plate", "Violation", "Date & time", "Intersection", "Status", "Action"],
      DB.violations
        .slice(0, 6)
        .map(
          (v) =>
            `<tr class="click" data-vid="${esc(v.violation_id)}"${st(v.review_status) === "pending" ? ' style="box-shadow:inset 3px 0 0 var(--o)"' : ""}><td>${plate(v.plate_number)}</td><td>${esc(v.violation_type)}</td><td>${vt(v)}</td><td>${esc(v.location || "–")}</td><td>${rv(v.review_status)}</td><td><button>${st(v.review_status) === "pending" ? "Review" : "View"}</button></td></tr>`,
        )
        .join(""),
      "No violations recorded.",
    )}</div></div>
<div class="col">${ixPanel}
${todayPanel}</div></div>
${actPanel(inf)}`;
  },

  live() {
    const C = CAMERAS;
    return `<h1>Live AI Monitoring</h1><p class="sub">Both camera views and their detections, together.</p>
<div class="cams" data-ai="engines">${aiBlock("engines")}</div>
<div class="panel"><div class="fh"><h2>Camera Feed</h2><span class="mut">Camera 1 on the left · Camera 2 on the right</span></div><div class="cams camera-feed-grid">${C.map((c) => {
      const i = camInfo(c);
      return `<div class="panel"><div id="chd${c.slot}">${camHead(c)}</div>${camBox(c)}<div class="kv" style="grid-template-columns:1fr 1fr"><div><small>Heartbeat</small><span id="hb${c.slot}">${i.hb ? ago(i.hb.last_seen) : "never"}</span></div><div><small>Last detection</small><span id="ld${c.slot}">${(() => {
        const d = DB.detections.find((x) => x.camera_id === c.id);
        return d ? ago(d.timestamp) : "never";
      })()}</span></div></div></div>`;
    }).join("")}</div></div>
<div class="panel"><div class="fh"><h2>Latest detections</h2><button id="feedclr" class="clr" title="Clears the latest detection lists. History and records are kept.">Clear Latest Detections</button></div><div class="feedgrid" id="feedgrid"><div class="fp" id="feedall">${feedBody()}</div></div><div class="mut" style="font-size:12px;margin-top:10px">Vehicle and plate detections use both cameras; pedestrian detections use TOPDOWN only. Each row identifies its source camera.</div></div>
<div class="panel"><h2>AI event history</h2><div class="mut" style="margin-bottom:6px">Saved Leanbot activity and TOPDOWN pedestrian events, newest first.</div><div data-ai="feed:all">${aiBlock("feed:all")}</div></div>`;
  },
  vmon() {
    const f = dF,
      k = norm(vq),
      l = DB.detections.filter(
        (d) => (f === "all" || regOf(d.plate_number) === f) && (!k || norm(d.plate_number).includes(k)),
      );
    const S = DB.detections.filter((d) => d.plate_text_source && d.plate_text_source !== "none").length,
      E = DB.violations.filter((v) => v.evidence_url).length;
    const step = (n, t, s, c) => `<div><b>${n}. ${t}</b>${B(s, c)}</div>`;
    return `<h1>Vehicle Monitoring</h1><p class="sub">Module 1: how a camera detection becomes a violation record.</p>
<div data-ai="engine:leanbot">${aiBlock("engine:leanbot")}</div>
<div data-ai="live:leanbot">${aiBlock("live:leanbot")}</div>
${guide("The vehicle pipeline from camera to administrator review, plus every saved detection.", "Shows which steps are really working and which are not built yet.", "Filter detections by registration. Open Violation Management to review records.")}
<div class="panel"><h2>Pipeline status</h2><div class="chain">${step(1, "Camera detects vehicle", DB.detections.length ? "Working (data seen)" : "No data yet", DB.detections.length ? "g" : "n")}${step(2, "AI tracks it", DB.detections.some((d) => d.track_id !== "") ? "Working (data seen)" : "No data yet", DB.detections.some((d) => d.track_id !== "") ? "g" : "n")}${step(3, "Plate OCR", S ? "Working (" + S + " read)" : "No text read yet", S ? "g" : "o")}${step(4, "Registration check (Sheet)", DB.vehicles.length ? "Working" : "No vehicles registered", DB.vehicles.length ? "g" : "o")}${step(5, "Detect actual violation", "Not built", "r")}${step(6, "Capture evidence", E ? E + " with evidence" : "Not built", "o")}${step(7, "Violation record", "Supported", "g")}${step(8, "Admin confirm/reject", "Supported", "g")}</div></div>
<div class="panel"><h2>Detected vehicles</h2><div class="tools"><input type="text" id="vq" placeholder="Search plate" value="${esc(vq)}"><select id="df">${["all", "registered", "unregistered", "unread"].map((x) => `<option value="${x}" ${f === x ? "selected" : ""}>${x === "all" ? "All registrations" : x}</option>`).join("")}</select></div>${table(detHead, l.slice(0, 100).map(detRow).join(""), "No matching detections.")}</div>`;
  },

  vehicles() {
    const k = norm(q),
      hit = k ? DB.vehicles.find((v) => norm(v.plate_number) === k) : null,
      rows = DB.vehicles.filter(
        (v) => !k || norm(v.plate_number).includes(k) || st(v.robot_name).includes(st(q)),
      );
    let d = "";
    if (hit) {
      const h = DB.violations.filter((v) => norm(v.plate_number) === k);
      d = `<div class="panel"><h2>${plate(hit.plate_number)} ${esc(hit.robot_name)} <button data-close style="float:right">Close</button></h2><div class="kv"><div><small>Vehicle ID</small>${esc(hit.leanbot_id)}</div><div><small>Type</small>${esc(hit.vehicle_type)}</div><div><small>Registration</small>${B("Registered", "g")}</div><div><small>Vehicle status</small>${esc(hit.status)}</div><div><small>Last location</small>${esc(hit.last_location || "–")}</div><div><small>Last detected</small>${when(hit.last_detection)}</div><div><small>Owner</small><span class="mut">Not stored in backend</span></div></div><h2>Violation history</h2>${table(["ID", "Type", "When", "Status"], h.map((v) => `<tr class="click" data-vid="${esc(v.violation_id)}"><td>${esc(v.violation_id)}</td><td>${esc(v.violation_type)}</td><td>${vt(v)}</td><td>${rv(v.review_status)}</td></tr>`).join(""), "No violations on record.")}</div>`;
    }
    const un = {};
    DB.detections.forEach((x) => {
      if (regOf(x.plate_number) === "unregistered") {
        const n = norm(x.plate_number);
        un[n] = un[n] || { p: x.plate_number, n: 0, t: x.timestamp };
        un[n].n++;
      }
    });
    return `<h1>Vehicle Database</h1><p class="sub">VERITAS vehicle records and Jacob Web Leanbot records in one database workspace.</p>
${guide("Vehicles registered in the Google Sheet, with violation history.", "A plate that is not registered needs attention.", "Search, click a vehicle for details, or unregister it. Drivers register at the registration page.")}
<form class="tools" id="sf"><input type="text" id="sq" placeholder="Search plate or name, e.g. PXR 2418" value="${esc(q)}" aria-label="Search"><button class="pri">Search</button></form>${d}
${V.pvsec()}
<div class="panel"><h2>Registered vehicles (${rows.length})</h2>${table(
      ["Plate", "ID", "Name", "Type", "Status", "Violations (confirmed / all)", "Last detected", ""],
      rows
        .map((v) => {
          const a = DB.violations.filter((x) => norm(x.plate_number) === norm(v.plate_number));
          return `<tr class="click${hit && hit.leanbot_id === v.leanbot_id ? " sel" : ""}" data-plate="${esc(v.plate_number)}"><td>${plate(v.plate_number)}</td><td>${esc(v.leanbot_id)}</td><td>${esc(v.robot_name)}</td><td>${esc(v.vehicle_type)}</td><td>${B(v.status || "–", st(v.status) === "active" ? "g" : "n")}</td><td>${a.filter((x) => st(x.review_status) === "confirmed").length} / ${a.length}</td><td>${v.last_detection ? ago(v.last_detection) : "never"}</td><td><button data-un="${esc(v.leanbot_id)}">Unregister</button></td></tr>`;
        })
        .join(""),
      "No vehicles match.",
    )}</div>
<div class="panel"><h2>Unregistered plates seen by the AI</h2>${table(
      ["Plate", "Times saved", "Last seen"],
      Object.values(un)
        .map((u) => `<tr><td>${plate(u.p)}</td><td>${u.n}</td><td>${when(u.t)}</td></tr>`)
        .join(""),
      "None.",
    )}</div>
<section class="panel jacob-db-legacy" aria-labelledby="jacob-db-legacy-title"><header class="jacob-legacy-heading"><div><span class="jacob-legacy-kicker">SHARED VEHICLE WORKSPACE</span><h2 id="jacob-db-legacy-title">Jacob Web · Leanbot database</h2><p class="mut">Live TOPDOWN records, FOOT plate matches, and review status stored by the camera backend.</p></div><button type="button" data-jacob-db-refresh>Refresh</button></header><div id="jacob-db-legacy-status" class="mut">Loading Jacob records…</div><div class="jacob-legacy-table-wrap"><table class="jacob-legacy-table"><thead><tr><th>Leanbot</th><th>Plate</th><th>Last zone</th><th>Approval</th><th>Last seen</th><th>Review</th></tr></thead><tbody id="jacob-db-legacy-rows"><tr><td colspan="6" class="jacob-empty">Loading records…</td></tr></tbody></table></div><footer id="jacob-db-legacy-footer" class="mut">Jacob records are shown alongside the VERITAS registry in this page.</footer></section>`;
  },

  violations() {
    const k = norm(vq),
      l = DB.violations.filter(
        (v) =>
          (vF === "all" || st(v.review_status) === vF) &&
          (!k || norm(v.plate_number).includes(k) || st(v.violation_type).includes(st(vq))),
      ),
      s = DB.violations.find((v) => v.violation_id === selV);
    const tabs = [
      ["pending", "Pending Review"],
      ["confirmed", "Confirmed"],
      ["rejected", "Rejected"],
      ["all", "All"],
    ]
      .map(
        ([f, n]) =>
          `<button data-f="${f}" class="${vF === f ? "on" : ""}">${n} (${f === "all" ? DB.violations.length : cnt(f)})</button>`,
      )
      .join("");
    let r = "";
    if (s) {
      const p = st(s.review_status) === "pending",
        veh = vmap()[norm(s.plate_number)],
        hist = DB.violations.filter(
          (x) => norm(x.plate_number) === norm(s.plate_number) && x.violation_id !== s.violation_id,
        ),
        at = AUDM[s.violation_id] || REV[s.violation_id];
      r = `<div class="panel"><h2>${esc(s.violation_id)} ${plate(s.plate_number)} <button data-close style="float:right">Close</button></h2>
<div class="evid">${s.evidence_url ? `<img src="${esc(s.evidence_url)}" alt="Evidence" onerror="this.outerHTML='Evidence image could not be loaded.'">` : "No evidence image attached."}</div>
<div class="kv"><div><small>Violation</small>${esc(s.violation_type)}</div><div><small>When (local)</small>${vt(s)}</div><div><small>Location</small>${esc(s.location || "–")}</div><div><small>Camera</small>${esc(s.camera_id || "–")}</div><div><small>AI confidence</small>${conf(s.ai_confidence)}</div><div><small>Registration</small>${regB(s.plate_number)}</div>
<div><small>Vehicle</small>${veh ? esc(veh.robot_name) + " · " + esc(veh.vehicle_type) + " · " + esc(veh.leanbot_id) : "Not in registry"}</div><div><small>Review status</small>${rv(s.review_status)}</div></div>
<div class="tools"><select id="vtr" aria-label="Translate details">${trOpts()}</select></div>${VTR && VTR.id === s.violation_id ? `<div class="tr" dir="auto"><small>${esc((LANGS.find((l) => l[0] === VTR.lang) || [0, ""])[1])}</small><br>${fmt(esc(VTR.text))}</div>` : ""}${p ? `<p class="mut">The AI's detection is not a verdict. Review the evidence, then confirm or reject.</p><div class="tools"><button class="dng" data-act="approve">Confirm violation</button><button data-act="reject">Reject</button></div>` : `<p>${rv(s.review_status)} by <b>${esc(s.reviewer || "–")}</b> · ${at ? when(at) : '<span class="mut">review time not exposed by backend</span>'}<br>${esc(s.remarks || "No remarks.")}</p>`}
<h2>Previous records for this plate</h2>${table(["ID", "Type", "When", "Status"], hist.map((x) => `<tr class="click" data-vid="${esc(x.violation_id)}"><td>${esc(x.violation_id)}</td><td>${esc(x.violation_type)}</td><td>${vt(x)}</td><td>${rv(x.review_status)}</td></tr>`).join(""), "None.")}</div>`;
    }
    return `<h1>Violation Management</h1><p class="sub">Nothing is official until an administrator confirms it.</p>
${guide("Violations recorded for review, with their evidence.", "AI can be wrong, so a person must confirm each record.", "Open a row, inspect the evidence, then confirm or reject. Rejecting needs a remark.")}
<div class="tabs">${tabs}</div><div class="tools"><input type="text" id="vq" placeholder="Search plate or violation type" value="${esc(vq)}"></div>
<div class="two"><div class="panel">${table(["ID", "Plate", "Type", "When", "Location", "Registration", "Status"], l.map((v) => `<tr class="click${v.violation_id === selV ? " sel" : ""}" data-vid="${esc(v.violation_id)}"><td>${esc(v.violation_id)}</td><td>${plate(v.plate_number)}</td><td>${esc(v.violation_type)}</td><td>${vt(v)}</td><td>${esc(v.location)}</td><td>${regB(v.plate_number)}</td><td>${rv(v.review_status)}</td></tr>`).join(""), "Nothing in this list.")}</div><div>${r || '<div class="panel mut">Select a violation to inspect its evidence.</div>'}</div></div>`;
  },

  admins() {
    const head = `<h1>Admin Management</h1><p class="sub">Create administrator accounts and control who can use this dashboard. Rules are enforced by the backend.</p>`;
    if (!ME) return `${head}<div class="mut">Loading…</div>`;
    if (!ME.can_manage) return `${head}<div class="panel"><p class="mut">Your account is not allowed to manage administrators.</p></div>`;
    if (AM.st === "idle" || (AM.st === "ok" && Date.now() - AM.t > 8000 && !AM.loading)) setTimeout(amLoad, 0);
    const lab = { super_admin: "Super administrator", admin: "Administrator" },
      act = (x) =>
        x.role === "super_admin" || x.email === ME.email
          ? '<span class="mut">–</span>'
          : `<button class="${x.status === "Active" ? "dng" : "pri"}" data-amact="${x.status === "Active" ? "off" : "on"}" data-id="${esc(x.user_id)}"${AM.busy ? " disabled" : ""}>${x.status === "Active" ? "Deactivate" : "Activate"}</button>${
              ME.is_super ? ` <button data-amact="${x.can_manage_admins ? "revoke" : "grant"}" data-id="${esc(x.user_id)}"${AM.busy ? " disabled" : ""}>${x.can_manage_admins ? "Remove admin-management right" : "Allow managing admins"}</button>` : ""
            }`;
    const f = `<div class="panel"><h2>Create administrator</h2><form id="amf" autocomplete="off"><div class="tools" style="flex-wrap:wrap"><input type="email" data-am="email" placeholder="Email address" value="${esc(AM.d.email)}" aria-label="Email" required><input type="text" data-am="first_name" placeholder="First name" value="${esc(AM.d.first_name)}" aria-label="First name" required><input type="text" data-am="last_name" placeholder="Last name" value="${esc(AM.d.last_name)}" aria-label="Last name" required><input type="password" data-am="password" placeholder="Initial password (optional)" value="${esc(AM.d.password)}" autocomplete="new-password" aria-label="Initial password"><button class="pri"${AM.busy ? " disabled" : ""}>Create administrator</button></div></form><p class="mut">New accounts get the Administrator role. Leave the password empty to email a temporary one. Passwords need 8+ characters with a letter and a number. The new administrator confirms an emailed code at first sign-in and is asked to change the password. Existing passwords are never shown.</p></div>`;
    const body = AM.st === "err" ? `<div class="banner"><b>Could not load administrators.</b> ${esc(AM.err)}</div>` : AM.st !== "ok" ? '<div class="mut">Loading…</div>' :
      table(["Email", "Name", "Role", "Status", "Manages admins", "Email verified", "Created", ""], AM.rows.map((x) => `<tr><td>${esc(x.email)}</td><td>${esc(x.name || "–")}</td><td>${esc(lab[x.role] || x.role)}</td><td>${x.status === "Active" ? B("Active", "g") : B("Deactivated", "n")}</td><td>${x.can_manage_admins ? "Yes" : "No"}</td><td>${x.email_verified ? "Yes" : "Not yet"}</td><td>${when(x.created_at)}</td><td style="white-space:nowrap">${act(x)}</td></tr>`).join(""), "No administrators.");
    return `${head}<p class="mut">Signed in as <b>${esc(ME.email)}</b> (${esc(lab[ME.role] || ME.role)}).</p>${f}<div class="panel"><h2>Administrators</h2>${body}</div>`;
  },

  pvsec() {
    if (PV.st === "idle" || (PV.st === "ok" && Date.now() - PV.t > 8000 && !PV.loading)) setTimeout(pvLoad, 0);
    const lbl = { Pending: "Pending", Verified: "Approved", Rejected: "Rejected" },
      tabs = Object.keys(lbl)
        .map((f) => `<button data-pvf="${f}" class="${PV.f === f ? "on" : ""}">${lbl[f]}${PV.f === f && PV.st === "ok" ? " (" + rows().length + ")" : ""}</button>`)
        .join("");
    function rows() {
      return PV.rows.filter(
        (l) => l.verification_status === PV.f && (PV.f === "Pending" ? !l.ended_at : true),
      );
    }
    const head = `<h2 style="margin:18px 0 4px">Vehicle Verification / Pending Approvals</h2><p class="sub">Drivers register vehicles through the Driver Portal. A vehicle is only linked to a driver after an administrator approves it here.</p>`;
    if (PV.st === "auth" || PV.st === "forbidden")
      return `${head}<div class="panel"><h2>${PV.st === "forbidden" ? "Administrator access required" : "Administrator sign-in required"}</h2><p class="mut">${PV.st === "forbidden" ? "The signed-in account is not an administrator." : "Your administrator session is missing or has expired."} Sign in with your VERITAS administrator account to review vehicle registrations. Access is checked by the server.</p><div class="tools"><a href="portal/admin-login.html?to=admin"><button class="pri">Sign in as administrator</button></a></div></div>`;
    if (PV.st === "idle" || (PV.st === "loading"))
      return `${head}<div class="mut">Loading registrations…</div>`;
    if (PV.st === "err")
      return `${head}<div class="banner"><b>Could not load registrations.</b> ${esc(PV.err)}</div><div class="tools"><button data-pv="reload">Try again</button></div>`;
    const l = rows(),
      s = PV.rows.find((x) => x.link_id === PV.sel),
      pend = (x) => x.verification_status === "Pending" && !x.ended_at,
      sb = (x) =>
        x.verification_status === "Verified"
          ? B(x.ended_at ? "Approved (ended)" : "Approved", "g")
          : x.verification_status === "Rejected"
            ? B("Rejected", "n")
            : B("Pending", "o"),
      act = (x) =>
        `<button data-pv="view" data-id="${esc(x.link_id)}">View details</button>${
          pend(x)
            ? ` <button class="pri" data-pv="ok" data-id="${esc(x.link_id)}"${PV.busy ? " disabled" : ""}>Approve</button> <button class="dng" data-pv="no" data-id="${esc(x.link_id)}"${PV.busy ? " disabled" : ""}>Reject</button>`
            : ""
        }`;
    let d = "";
    if (s) {
      const o = s.owner || {};
      d = `<div class="panel"><h2>${plate(s.plate_number)} ${sb(s)} <button data-pv="close" style="float:right">Close</button></h2>
<div class="kv"><div><small>Owner</small>${esc(o.name || "–")}</div><div><small>Registered email</small>${esc(o.email || "–")}</div><div><small>Mobile</small>${esc(o.mobile || "–")}</div><div><small>Driver's license</small>${esc(o.license_number || "–")}${o.license_type ? " · " + esc(o.license_type) : ""}${o.license_expiry ? " · expires " + esc(o.license_expiry) : ""}</div><div><small>Address</small>${esc(o.address || "–")}</div><div><small>Date of birth</small>${esc(o.birth_date || "–")}</div>
<div><small>Plate number</small>${esc(s.plate_number)}</div><div><small>Vehicle type</small>${esc(s.vehicle_type || "–")}</div><div><small>Make / model / year</small>${esc([s.make, s.model, s.year].filter(Boolean).join(" ") || "–")}</div><div><small>Color</small>${esc(s.color || "–")}</div><div><small>OR number</small>${esc(s.or_number || "–")}</div><div><small>CR number</small>${esc(s.cr_number || "–")}</div><div><small>Registration expiry</small>${esc(s.registration_expiry || "–")}</div><div><small>Submitted</small>${when(s.created_at)}</div>
<div><small>Registry status</small>${esc(s.registry_status || "–")}</div><div><small>Other pending claims on this plate</small>${s.competing_claims || 0}</div><div><small>Decided by</small>${esc(s.decided_by || "–")}</div><div><small>Decided at</small>${s.decided_at ? when(s.decided_at) : "–"}</div><div><small>Remarks</small>${esc(s.remarks || "–")}</div></div>
${pend(s) ? `<div class="tools" style="margin-top:12px"><button class="pri" data-pv="ok" data-id="${esc(s.link_id)}"${PV.busy ? " disabled" : ""}>Approve</button><button class="dng" data-pv="no" data-id="${esc(s.link_id)}"${PV.busy ? " disabled" : ""}>Reject</button></div><p class="mut">Check the OR/CR and license details against the documents before deciding.</p>` : ""}</div>`;
    }
    return `${head}<div class="tabs">${tabs}</div><div class="tools"><button data-pv="reload">Refresh</button>${PV.busy ? ' <span class="mut">Saving…</span>' : ""}</div>${d}
<div class="panel">${table(["Owner", "Email", "Plate", "Type", "Vehicle", "Registered", "Status", ""], l.map((x) => `<tr><td>${esc((x.owner || {}).name || "–")}</td><td>${esc((x.owner || {}).email || "–")}</td><td>${plate(x.plate_number)}</td><td>${esc(x.vehicle_type || "–")}</td><td>${esc([x.make, x.model, x.year].filter(Boolean).join(" ") || "–")}</td><td>${when(x.created_at)}</td><td>${sb(x)}</td><td style="white-space:nowrap">${act(x)}</td></tr>`).join(""), PV.f === "Pending" ? "No vehicle registrations are waiting for approval." : "Nothing here yet.")}</div>`;
  },

  peds() {
    const c2 = CAMERAS[1];
    return `<h1>Pedestrian Safety</h1><p class="sub">Pedestrian monitoring uses the TOPDOWN camera and unified AI model (best.pt). FOOT remains the plate and vehicle identity camera.</p>
<div data-ai="pedlive:top">${aiBlock("pedlive:top")}</div>
<div class="pvgrid"><div class="panel"><div class="fch"><b>${c2.name} · live CCTV</b><span data-ai="pedlive:camst">${aiBlock("pedlive:camst")}</span></div><div class="pvw">${camBox(c2)}<div class="pvbadge" data-ai="pedlive:badge">${aiBlock("pedlive:badge")}</div></div><div class="mut fnote">${c2.hw}. The same stream as Live AI Monitoring, with the AI's boxes. <a class="lk" href="#live">Open Live AI Monitoring →</a></div></div>
<div class="panel" data-ai="pedlive:chart">${aiBlock("pedlive:chart")}</div></div>
<div data-ai="pedlive:tracks">${aiBlock("pedlive:tracks")}</div>
<div data-ai="pedlive:safety">${aiBlock("pedlive:safety")}</div>
<div data-ai="pedlive:events">${aiBlock("pedlive:events")}</div>`;
  },

  signals() {
    return `<div class="jacob-legacy-heading"><div><h1>Smart Traffic Signals</h1><p class="sub">Jacob Web controls · one intersection · live state from the camera broker and GPIO controller.</p></div><a class="jacob-back" href="#overview">← Dashboard Overview</a></div>
<section class="panel jacob-signal-legacy"><div class="jacob-signal-title"><div><span class="jacob-legacy-kicker">INTERSECTION CONTROL</span><h2 id="jacob-intersection-name">Waiting for camera broker</h2><p class="mut">Three independent RED/GREEN signal checkers. GPIO status is reported by the broker.</p></div><span id="jacob-signal-connection" class="jacob-legacy-pill">CONNECTING</span></div><div id="jacob-signal-error" class="jacob-legacy-error" hidden></div><div id="jacob-signal-checkers" class="jacob-legacy-checkers"><p class="mut">Connecting to FastAPI and the camera broker…</p></div><div class="jacob-legacy-hardware"><b>Controller / hardware:</b> <span id="jacob-hardware-state">Waiting for broker status.</span></div></section>
<section class="panel jacob-live-legacy"><header class="jacob-legacy-heading"><div><span class="jacob-legacy-kicker">JACOB WEB · LIVE OPERATIONS</span><h2>Intersection cameras and Leanbot detections</h2><p class="mut">Camera 1 FOOT · XJS-CT48-3V93 and Camera 2 · PC camera.</p></div><span id="jacob-ws-state" class="jacob-legacy-pill">WAITING FOR BRIDGE</span></header><div class="jacob-legacy-cameras"><article><h3>Camera 1 · FOOT</h3><p>XJS-CT48-3V93 · plate evidence camera</p><div class="jacob-frame" id="jacob-frame-FOOT"><span>Waiting for FOOT camera frames…</span></div></article><article><h3>Camera 2 · PC camera</h3><p>Intersection overview camera</p><div class="jacob-frame" id="jacob-frame-TOPDOWN"><span>Waiting for PC camera frames…</span></div></article></div><div class="jacob-legacy-live-stats"><span>Tracked Leanbots <b id="jacob-live-count">0</b></span><span>Plate captures <b id="jacob-capture-count">0</b></span><span>Violations <b id="jacob-violation-count">0</b></span><span>FOOT matches <b id="jacob-match-count">0</b></span></div><h3>Jacob Leanbot results</h3><div class="jacob-legacy-table-wrap"><table class="jacob-legacy-table"><thead><tr><th>Leanbot</th><th>Zone</th><th>FOOT match</th><th>Plate evidence</th><th>Violations</th></tr></thead><tbody id="jacob-live-rows"><tr><td colspan="5" class="jacob-empty">Waiting for the FastAPI WebSocket and Jacob camera broker.</td></tr></tbody></table></div></section>`;
  },

  reports() {
    const by = {},
      day = {},
      cam = {},
      s = split();
    DB.violations.forEach((v) => {
      by[v.violation_type || "Unspecified"] = (by[v.violation_type || "Unspecified"] || 0) + 1;
      day[v.date] = (day[v.date] || 0) + 1;
    });
    DB.detections.forEach((d) => {
      const l = (DB.cameras.find((c) => c.camera_id === d.camera_id) || {}).location || d.camera_id;
      cam[l] = (cam[l] || 0) + 1;
    });
    const dd = {};
    DB.detections.forEach((d) => {
      const k = String(d.timestamp).slice(0, 10);
      dd[k] = (dd[k] || 0) + 1;
    });
    return `<h1>Reports &amp; Analytics</h1><p class="sub">Calculated from the records loaded from the Sheet${DB.detections.length >= 500 ? " (detections limited to the latest 500)" : ""}.</p>
${guide("Totals and trends built from real records.", "Helps spot patterns and check how reviews are going.", "Read only. Charts update automatically.")}
<div class="two"><div class="panel"><h2>Registered vs unregistered detections</h2>${bars([
      ["Registered", s.registered],
      ["Unregistered", s.unregistered, "var(--r)"],
      ["Plate unread", s.unread, "var(--mut)"],
    ])}</div>
<div class="panel"><h2>Review outcomes</h2>${bars([
      ["Pending", cnt("pending"), "var(--o)"],
      ["Confirmed", cnt("confirmed"), "var(--r)"],
      ["Rejected", cnt("rejected"), "var(--mut)"],
    ])}</div></div>
<div class="two"><div class="panel"><h2>Violations by type</h2>${bars(Object.entries(by))}</div><div class="panel"><h2>Violations over time (by day)</h2>${cols(Object.entries(day).sort().slice(-14))}</div></div>
<div class="two"><div class="panel"><h2>Saved detections by day</h2>${cols(
      Object.entries(dd)
        .sort()
        .slice(-14)
        .map((x) => [x[0].slice(5), x[1]]),
    )}</div><div class="panel"><h2>Intersection / camera comparison</h2>${bars(Object.entries(cam))}</div></div>
<div class="panel"><h2>Pedestrian activity</h2><div data-ai="pedsum">${aiBlock("pedsum")}</div></div>`;
  },

  health() {
    const C = CAMERAS,
      inf = C.map(camInfo),
      last = DB.detections[0],
      tok = !!ADMIN_TOKEN;
    const R = [
      [
        "Website → Google Sheet (Apps Script)",
        MODE === "live" ? "ONLINE" : MODE === "nourl" ? "ERROR" : "OFFLINE",
        MODE === "live" ? "Last sync " + ago(SYNC) : esc(ERR || "Unreachable"),
      ],
      ...C.map((c, k) => [
        c.name + ": " + c.hw,
        inf[k].state.toUpperCase(),
        inf[k].hb
          ? "Last heartbeat " + ago(inf[k].hb.last_seen)
          : "No heartbeat yet; start the unified bridge on the selected camera.",
      ]),
      ...C.map((c, k) => [
        c.name + " video stream",
        inf[k].url
          ? streamOK[c.slot] === true
            ? "ONLINE"
            : streamOK[c.slot] === false
              ? "OFFLINE"
              : "WARNING"
          : "NOT INTEGRATED",
        inf[k].url ? esc(inf[k].url) : "No stream address configured",
      ]),
      [
        "AI processing (detections)",
        last ? (Date.now() - new Date(last.timestamp) < 3e5 ? "ONLINE" : "WARNING") : "WARNING",
        last ? "Last detection " + ago(last.timestamp) : "No detections saved yet",
      ],
      ["Raspberry Pi 5 host", "NOT REPORTED", "The compatibility view does not query the FastAPI host. Use the React System Health page for live host detection."],
      ["Traffic signal module", "NOT REPORTED", "Open Smart Traffic Signals for live controller status."],
      ...aiHealthRows(),
      [
        "Admin protection",
        tok ? "ONLINE" : "WARNING",
        tok
          ? "Admin token set"
          : "No admin token or login: anyone with the Apps Script URL can review violations",
      ],
    ];
    const c = { ONLINE: "g", OFFLINE: "r", ERROR: "r", WARNING: "o", "NOT INTEGRATED": "n" };
    return `<h1>System Health</h1><p class="sub">Real connection checks. Anything not measurable is marked Not integrated.</p>
<div class="panel">${table(["Component", "State", "Detail"], R.map((r) => `<tr><td>${r[0]}</td><td>${B(r[1], c[r[1]])}</td><td class="mut">${r[2]}</td></tr>`).join(""))}</div>
<div class="panel"><h2>Warnings</h2>${
      R.filter((r) => /WARN|ERROR|OFFLINE/.test(r[1]))
        .map((r) => `<div>${B(r[1], c[r[1]])} ${r[0]}: ${r[2]}</div>`)
        .join("") || '<span class="mut">None.</span>'
    }</div>`;
  },

  settings() {
    return `<h1>Settings</h1><p class="sub">Edit connection values in the CONFIG block at the top of this file's script.</p>
<div class="panel"><div class="kv"><div><small>Apps Script URL</small><code style="word-break:break-all">${esc(READY ? API_BASE : "Not set")}</code></div><div><small>Camera stream</small><code>${esc(STREAM_URL || "Not set")}</code></div><div><small>Review timestamps from backend</small>${AUD ? B("Available", "g") : B("Not exposed", "n")}</div></div>
<div class="mut">Endpoints used: <code>GET ?path=all</code> <code>GET ?path=audit</code> (optional) <code>POST vehicles/delete</code> <code>violations/approve</code> <code>violations/reject</code></div></div>
<div class="panel"><h2>Glossary</h2><div class="mut">${T("OCR", "Optical character recognition: reading the plate text")} reads plate text. ${T("Track ID", "")}: a number for one vehicle while the AI follows it. ${T("Heartbeat", "")}: a regular "I'm alive" message from the camera program. ${T("Confidence", "")}: how sure the AI is (0–100%). ${T("MJPEG", "")}: the simple video format used by the live stream.</div></div>`;
  },
};

/* ==========================================================
   10. PAGE RENDERING & AI ASSISTANT (help text, built-in answers, chat window)
   ========================================================== */
function mountStreams() {
  CAMERAS.forEach((c) => {
    const i = camInfo(c),
      box = $("#cs" + c.slot);
    let el = streamEls[c.slot];
    if (box && i.stream) {
      if (!el || el.dataset.u !== i.url) {
        killStream(el);
        el = streamEls[c.slot] = new Image();
        el.dataset.u = i.url;
        el.dataset.boot = streamBoot[c.slot] || "";
        el.alt = c.name + " live feed";
        const me = el;
        me.onerror = () => {
          streamOK[c.slot] = false;
          updateCameraRelayState(c.slot, false);
          const wait = box.querySelector(".cam-wait");
          if (wait) wait.textContent = `${c.name} has no live frame. Check the camera worker and broker.`;
          killStream(me);
          if (streamEls[c.slot] === me) delete streamEls[c.slot];
        };
        me.onload = () => {
          streamOK[c.slot] = true;
          updateCameraRelayState(c.slot, true);
          box.querySelector(".cam-wait")?.remove();
        };
        el.src = i.url;
      }
      if (streamOK[c.slot] === true) box.querySelector(".cam-wait")?.remove();
      box.appendChild(el);
    } else if (el) {
      killStream(el);
      delete streamEls[c.slot];
    }
  });
}
const tick = () => {
  const e = $("#clk");
  if (e)
    e.textContent = new Date().toLocaleString([], {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
};
setInterval(tick, 1000);
/* Short help text per page, shown when the user asks "What am I looking at here?" */
const HELP = {
  overview: [
    "A summary of the entire V.E.R.I.T.A.S. system: vehicle detections, violations, cameras, pedestrian activity, traffic conditions and system health.",
    "It gives administrators a quick understanding of what is happening across the monitored intersections.",
    "Review statistics, check the two camera connections, monitor recent violations, and jump to other sections.",
  ],
  live: [
    "The live video feeds from Camera 1 and Camera 2, with the AI's vehicle detections.",
    "It lets administrators observe real-time road conditions and check that the AI detection system is working.",
    "Switch between Camera 1, Camera 2 or both, view feeds, inspect latest detections, and check each camera's status.",
  ],
  vmon: [
    "Module 1: the path from camera detection to violation record, plus every saved vehicle detection.",
    "It shows which steps of vehicle enforcement really work and whether detected vehicles are registered.",
    "Filter detections by registration status and search plates.",
  ],
  vehicles: [
    "The vehicle records the system checks against, plus plates the AI saw that are not registered.",
    "It helps administrators decide whether a detected vehicle is registered or unregistered.",
    "Search plate numbers, inspect vehicle information and violation history, or unregister a vehicle.",
  ],
  violations: [
    "Detected traffic violations and their supporting evidence.",
    "It allows administrators to verify AI-generated records before accepting or rejecting them. Detection alone is not a verdict.",
    "Inspect evidence, review details, confirm valid records, or reject incorrect ones (a remark is required).",
  ],
  peds: [
    "Live pedestrian detections from the unified AI model. Crosswalk occupancy and pedestrian signal activity are not available yet.",
    "It helps administrators see pedestrians the camera detects. Crossing-time extensions are a planned feature.",
    "Start Start Camera Services.bat. Pedestrians in view appear with their confidence and tracking number; crosswalk status and extensions are not available yet.",
  ],
  signals: [
    "The status of one physical Raspberry Pi GPIO traffic-light controller.",
    "It reports the controller's live signal, phase, operating mode and remaining timer when the controller API is reachable.",
    "Pedestrian sensing and electrical output readback are not provided by the supplied module.",
  ],
  reports: [
    "Historical traffic information, violation statistics and activity summaries calculated from the Sheet.",
    "It helps administrators understand traffic patterns and evaluate the system.",
    "Compare registered vs unregistered, review outcomes, violations over time and per-camera activity.",
  ],
  health: [
    "The connection status of the Google Sheet, both cameras, video streams, the AI and the modules not yet connected.",
    "It helps identify disconnected components and technical problems.",
    "Check component states, inspect warnings and see what is not integrated.",
  ],
  settings: [
    "Connection values, optional features and a glossary.",
    "It shows what the dashboard is connected to.",
    "Check the URLs in use. Edit them in the CONFIG block of this file.",
  ],
};
const CATS = [
  ["A", "Understanding the system"],
  ["B", "Live AI monitoring"],
  ["C", "Vehicles & violations"],
  ["D", "Pedestrian safety"],
  ["E", "Traffic & smart signals"],
  ["F", "Dashboard & reports"],
  ["G", "Right now (live data)"],
];
const dn = () =>
  MODE === "live"
    ? ""
    : `**Note:** I can't reach the Google Sheet right now, so ${SYNC ? "these figures are from the last sync (" + ago(SYNC) + ")" : "no data is loaded"}.\n\n`;
const camLine = () =>
  CAMERAS.map((c) => {
    const i = camInfo(c);
    return `• ${c.name} (${c.hw}): **${i.state}**${i.hb ? ", last heartbeat " + ago(i.hb.last_seen) : ", has never connected"}`;
  }).join("\n");
const NY = "\n\n**Status:** not connected yet, so nothing is shown for it on the dashboard.";
/* Built-in question and answer guide, used when the AI language model is not available */
const KB = [
  {
    c: "A",
    q: "What is Project V.E.R.I.T.A.S.?",
    k: "veritas project about purpose",
    a: () =>
      "V.E.R.I.T.A.S. means Vision Enforcement and Real-time Traffic Signal Assistant. Cameras watch one intersection, AI finds vehicles and reads their license plates, the system checks them against a simulated LTO registry, and an administrator reviews any violation. The Smart Traffic Signals page can read and control the connected Raspberry Pi signal controller when configured.\n\nPedestrian detection is available from the camera AI; crosswalk occupancy and pedestrian signal status are not reported.",
  },
  {
    c: "A",
    q: "How does the entire system work?",
    k: "pipeline flow process steps overall",
    a: () =>
      "1. Cameras capture the road.\n2. AI computer vision detects and tracks vehicles and plates.\n3. Plate text is checked against the registry (Google Sheet): registered or unregistered.\n4. A violation is recorded with evidence.\n5. An administrator confirms or rejects it on this website.\n\nThe Smart Traffic Signals page reports the real controller state for one intersection when connected. Pedestrian crossing state is not reported.",
  },
  {
    c: "A",
    q: "What makes this different from traditional traffic monitoring?",
    k: "different traditional unique compare",
    a: () =>
      "A traditional camera only records violations. V.E.R.I.T.A.S. combines vehicle enforcement, pedestrian detection and live status for one connected traffic signal controller. It also keeps a person in charge: AI detections are only proposals until an administrator confirms them. Crosswalk sensing is not available.",
  },
  {
    c: "A",
    q: "What are the main components of this project?",
    k: "components parts hardware software architecture",
    a: () =>
      "• **Camera and AI:** one model (best.pt) detects Leanbots, plates and pedestrians and tracks them.\n• **Google Sheet + Apps Script:** the simulated LTO registry and records.\n• **Traffic controller:** one Raspberry Pi GPIO signal, monitored from Smart Traffic Signals when connected.\n• **This admin website:** review, monitoring and reports. Crosswalk sensing is not reported.",
  },
  {
    c: "A",
    q: "How do the cameras communicate with the website?",
    k: "communicate connection send data network stream",
    a: () =>
      "The camera program sends detections and a regular \"I'm alive\" heartbeat to a Google Apps Script, which stores them in the Sheet. This website reads the same Sheet every 15 seconds. The live video is separate: your browser opens the camera program's video stream directly, so it must be able to reach that address.\n\n" +
      camLine(),
  },
  {
    c: "B",
    q: "What am I currently seeing on the live monitoring screen?",
    k: "live screen monitoring seeing",
    a: () =>
      "Live AI Monitoring shows the video from Camera 1 and Camera 2 with the AI's boxes drawn on it, plus each camera's status and the latest detections.\n\n" +
      camLine() +
      "\n\n**What you can do:** switch between Camera 1, Camera 2 or both.",
  },
  {
    c: "B",
    q: "What do the AI detection boxes and labels mean?",
    k: "boxes labels bounding confidence track meaning",
    a: () =>
      "A box marks something the AI found: a vehicle or a license plate. The percentage is the confidence, meaning how sure the AI is. A track ID is a number that follows the same vehicle from frame to frame so it isn't counted again and again.",
  },
  {
    c: "B",
    q: "How does the system identify vehicles?",
    k: "identify detect vehicles model recognition",
    a: () =>
      "A trained object-detection model looks at every video frame and marks vehicles. A tracker gives each one an ID, and each tracked vehicle is saved about once every 30 seconds to avoid duplicate records.\n\n**Limit:** the current model detects Leanbot vehicles and plates only.",
  },
  {
    c: "B",
    q: "How does license plate recognition work?",
    k: "license plate ocr read recognition text",
    a: () => {
      const n = DB.detections.filter((d) => d.plate_text_source && d.plate_text_source !== "none").length;
      return (
        "The AI first finds the plate in the picture. OCR (optical character recognition) then reads the characters. The text is compared with the registry ignoring spaces, dashes and capitals. If it can't be read, the record shows **Plate unread**.\n\n" +
        dn() +
        "**Right now:** " +
        n +
        " of " +
        DB.detections.length +
        " saved detections have plate text."
      );
    },
  },
  {
    c: "B",
    q: "What happens when the camera detects a red-light violation?",
    k: "red light violation detects happens run",
    a: () =>
      "The design: when a vehicle crosses the stop line after the signal turned red, the system saves evidence and creates a violation record that waits for administrator review.\n\n**Status:** the automatic red-light detection step is not built yet. Violation records currently enter the Sheet manually, so the dashboard cannot show automatically detected ones.",
  },
  {
    c: "B",
    q: "Can the system detect pedestrians in real time?",
    k: "pedestrians detect real time people",
    a: () =>
      "Yes, within limits. The same AI model (best.pt) that finds Leanbots and plates also has a Pedestrian class. While Start Camera Services.bat is running, the Pedestrian Safety page shows the pedestrians in view with confidence and tracking number. It cannot yet tell whether someone is on a crosswalk or what the signal shows.",
  },
  {
    c: "B",
    q: "What happens if the camera fails to detect something?",
    k: "fails miss missed undetected fail detect",
    a: () =>
      "A missed detection is simply not recorded; the system can't know what it didn't see. To check: compare the live picture with Latest detections, check the camera's status and heartbeat on System Health, and look for records marked Plate unread. Poor lighting, blur or an angled plate are common causes. This is also why every violation needs human review.",
  },
  {
    c: "C",
    q: "How does the system determine whether a vehicle is registered?",
    k: "registered unregistered determine registration check",
    a: () => {
      const s = split();
      return (
        "The plate is compared with the Vehicles list in the Google Sheet. A match means **Registered**, no match means **Unregistered**, and no readable plate means **Plate unread**.\n\n" +
        dn() +
        "**Right now:** " +
        DB.vehicles.length +
        " registered vehicles; among saved detections " +
        s.registered +
        " registered, " +
        s.unregistered +
        " unregistered, " +
        s.unread +
        " unread."
      );
    },
  },
  {
    c: "C",
    q: "What information is stored in the simulated LTO database?",
    k: "lto database stored information registry owner fields",
    a: () =>
      "Each vehicle has an ID, plate number, name, type, status, last detected location and last detection time. Owner details are not stored. The database is a Google Sheet that drivers fill in through the registration page.\n\n" +
      dn() +
      "**Right now:** " +
      DB.vehicles.length +
      " vehicles.",
  },
  {
    c: "C",
    q: "How are violations recorded?",
    k: "violations recorded record created saved evidence",
    a: () =>
      "Each violation record holds an ID, plate, violation type, date and time, location, camera, AI confidence, an evidence image link and a review status (it starts as Pending). Records live in the Violations tab of the Sheet.\n\n**Today** records are added manually; automatic creation by the AI is planned.",
  },
  {
    c: "C",
    q: "How can an administrator review a detected violation?",
    k: "review admin confirm steps how violation inspect",
    a: () =>
      "1. Open **Violation Management** (Pending Review tab).\n2. Click a record to see its evidence, vehicle details and the plate's earlier violations.\n3. Choose **Confirm violation** or **Reject**.\n4. Approve the confirmation dialog.\n\nThe reviewer's name and remarks are saved with the decision.",
  },
  {
    c: "C",
    q: "Can an administrator reject an incorrect AI detection?",
    k: "reject incorrect wrong false dismiss",
    a: () =>
      "Yes. Open the record, choose **Reject** and write a remark explaining why (a remark is required). If someone else already reviewed the record, the system will tell you instead of overwriting it.",
  },
  {
    c: "C",
    q: "Where can I find previous violation records?",
    k: "previous history old past records find",
    a: () =>
      "• Violation Management, **All** tab, with plate search.\n• Vehicle Database: click a vehicle to see its violation history.\n• Reports & Analytics: totals and trends.",
  },
  {
    c: "D",
    q: "How does the system detect pedestrians?",
    k: "pedestrians detect people crosswalk how",
    a: () => "The same AI model that detects Leanbots has a Pedestrian class. Each detected person gets a box, a confidence and a tracking number. Crosswalk-specific rules are not active yet.",
  },
  {
    c: "D",
    q: "How does pedestrian crossing-time extension work?",
    k: "extension extend crossing time timer pedestrian",
    a: () =>
      "The design rule: a normal crossing lasts 15 seconds. If a pedestrian is still detected in the crossing, the time is extended by 10 seconds, and this repeats until the crossing is clear, within a configured safety limit." +
      NY,
  },
  {
    c: "D",
    q: "What happens if someone is still crossing when the timer ends?",
    k: "still crossing timer ends late slow",
    a: () =>
      "By design the crossing phase is extended instead of ending, and vehicles keep waiting until the crosswalk is clear (within the safety limit). The dashboard would show the extension and its reason." +
      NY,
  },
  {
    c: "D",
    q: "How does the system prioritize pedestrian safety?",
    k: "prioritize priority safety pedestrian",
    a: () =>
      "The plan puts a safety-validation layer between any AI timing suggestion and the signals, so a change that would endanger people in the crosswalk is not executed. Pedestrian extensions are part of that design." +
      NY,
  },
  {
    c: "E",
    q: "How does AI analyze traffic congestion?",
    k: "congestion analyze traffic density queue ai",
    a: () => {
      const n = {};
      DB.detections.forEach((d) => {
        const l = (DB.cameras.find((c) => c.camera_id === d.camera_id) || {}).location || d.camera_id;
        n[l] = (n[l] || 0) + 1;
      });
      return (
        "The plan is to count vehicles, estimate density and estimate queue length per intersection.\n\n**Today** only saved detections are available, and these are not true traffic counts. " +
        dn() +
        (Object.keys(n).length
          ? "By location: " +
            Object.entries(n)
              .map((e) => esc(e[0]) + " " + e[1])
              .join(", ") +
            "."
          : "No detections saved yet.")
      );
    },
  },
  {
    c: "E",
    q: "Where can I see the live traffic signal state?",
    k: "live traffic signal state phase controller intersection",
    a: () => "Open Smart Traffic Signals to view the one intersection. The page reads the controller through FastAPI and does not invent a signal colour when the controller is offline.",
  },
  {
    c: "E",
    q: "What does the Smart Traffic Signals page control?",
    k: "signal controller auto manual red yellow green emergency stop",
    a: () => "When connected, an authorized administrator can send the controller's supported AUTO, MANUAL, signal selection, extra-stop and emergency-stop commands. Pedestrian crossing status and independent electrical output feedback are not reported.",
  },
  {
    c: "F",
    q: "What does each dashboard statistic mean?",
    k: "statistic meaning cards numbers dashboard stats",
    a: () =>
      "• **Vehicle detections saved:** records the AI stored (one per tracked vehicle per ~30 s, latest 500). Not an exact traffic count.\n• **Registered / Unregistered / Plate unread:** result of the registry check.\n• **Pending / Confirmed / Rejected:** review status of violations.\n• **Camera status:** connection and heartbeat for each configured camera.",
  },
  {
    c: "F",
    q: "How can I view historical violations?",
    k: "historical history violations old view",
    a: () =>
      "Use Violation Management (All tab) or Reports & Analytics for totals and violations over time.",
  },
  {
    c: "F",
    q: "How do I filter records by date?",
    k: "filter date day records",
    a: () =>
      "Violation Management currently searches by plate and type only, with no date filter. Reports & Analytics shows violations over time.",
  },
  {
    c: "F",
    q: "How can I generate or review traffic reports?",
    k: "report generate export analytics",
    a: () =>
      "Open Reports & Analytics to review charts built from the saved records. Exporting or generating a downloadable report is not available yet.",
  },
  {
    c: "F",
    q: "What do the system status indicators mean?",
    k: "status indicators online offline warning error meaning",
    a: () =>
      "**ONLINE:** working and recently heard from. **OFFLINE:** not reachable or no recent heartbeat. **WARNING:** works but needs attention. **ERROR:** a problem such as a stream that can't be reached. **NOT INTEGRATED / NOT CONNECTED:** the part doesn't exist in the system yet, so nothing is shown.",
  },
  {
    c: "G",
    q: "What is the current system status?",
    k: "current system status right now health",
    a: () =>
      dn() +
      "• Google Sheet: **" +
      (MODE === "live" ? "ONLINE" : "OFFLINE") +
      "**\n" +
      camLine() +
      "\n• Detections saved: " +
      DB.detections.length +
      "; violations pending review: " +
      cnt("pending") +
      "\n• System module and signals: not connected. Pedestrian detection comes from the unified AI pipeline (see Pedestrian Safety).",
  },
  {
    c: "G",
    q: "How many violations are pending?",
    k: "pending violations how many review waiting",
    a: () => {
      const p = DB.violations.filter((v) => st(v.review_status) === "pending");
      return (
        dn() +
        "**" +
        p.length +
        "** pending of " +
        DB.violations.length +
        " violations." +
        (p.length
          ? " Newest: " +
            p
              .slice(0, 3)
              .map((v) => esc(v.plate_number || "unread plate") + " (" + esc(v.violation_type) + ")")
              .join(", ") +
            ". Review them in Violation Management."
          : "")
      );
    },
  },
  { c: "G", q: "Are both cameras online?", k: "cameras online connected both", a: () => dn() + camLine() },
  {
    c: "G",
    q: "What was detected most recently?",
    k: "recent latest last detected detection",
    a: () => {
      const d = DB.detections[0];
      return (
        dn() +
        (d
          ? "The latest saved detection: plate **" +
            esc(d.plate_number || "unread") +
            "** (" +
            regOf(d.plate_number) +
            ") on " +
            camLabel(d.camera_id) +
            ", " +
            ago(d.timestamp) +
            "."
          : "No detections have been saved yet.")
      );
    },
  },
];
const KBM = {};
CATS.forEach((c) => {
  let n = 0;
  KB.filter((e) => e.c === c[0]).forEach((e) => {
    e.id = c[0] + ++n;
    KBM[e.id] = e;
  });
});
const CTX = {
  overview: ["G1", "A2", "F1", "F5", "A4"],
  live: ["B1", "B2", "B3", "B4", "B6", "B7"],
  vmon: ["B4", "C1", "C2", "G4"],
  vehicles: ["C1", "C2", "C6", "B4"],
  violations: ["C3", "C4", "C5", "C6", "G2"],
  peds: ["D1", "D2", "D3", "D4"],
  signals: ["E2", "E6", "E5", "D2"],
  reports: ["F1", "F2", "F4", "F5"],
  health: ["F5", "A5", "G1", "B7"],
  settings: ["A5", "F5", "A4"],
};
let curPage = "overview",
  lastPg = "",
  started = false,
  greetingPending = false;
const fmt = (t) => {
  const inl = (x) =>
      x
        .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\n/g, "<br>"),
    p = String(t).split(/```[^\n`]*\n?/);
  return p
    .map((x, i) =>
      i % 2
        ? "<pre><code>" + x.replace(/\n$/, "") + "</code></pre>"
        : inl((i > 0 ? x.replace(/^\n/, "") : x).replace(i < p.length - 1 ? /\n$/ : /$^/, "")),
    )
    .join("");
};
function liveLine(p) {
  const s = split();
  return (
    {
      overview: `Right now: ${DB.detections.length} detections saved, ${cnt("pending")} violations pending review.`,
      live: camLine(),
      vmon: `Right now: ${s.registered} registered, ${s.unregistered} unregistered, ${s.unread} plate unread among saved detections.`,
      vehicles: `Right now: ${DB.vehicles.length} registered vehicles.`,
      violations: `Right now: ${cnt("pending")} pending, ${cnt("confirmed")} confirmed, ${cnt("rejected")} rejected.`,
      health: `Right now: Google Sheet ${MODE === "live" ? "ONLINE" : "OFFLINE"}.`,
    }[p] || ""
  );
}
function ctxAns() {
  const h = HELP[curPage] || HELP.overview,
    a = document.querySelector("aside a.on"),
    l = liveLine(curPage);
  return `**${a ? a.title : "This page"}**\n${h[0]}\n\n**Why it matters:** ${h[1]}\n\n**What you can do:** ${h[2]}${l ? "\n\n" + dn() + l : ""}`;
}
const msg = (t, c) => {
  const b = document.createElement("div");
  b.className = "m " + c;
  b.dir = "auto";
  b.innerHTML = c === "u" ? esc(t) : fmt(t);
  $("#msgs").appendChild(b);
  $("#msgs").scrollTop = 1e9;
  return b;
};
const sys = (t) => msg(t, "s");
/* typing effect: reveals an already-received answer; the request itself is never delayed */
const REDUCE = !!(window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches);
let TYPING = null;
const nearEnd = () => {
    const m = $("#msgs");
    return m.scrollHeight - m.scrollTop - m.clientHeight < 70;
  },
  stick = () => {
    const m = $("#msgs");
    m.scrollTop = m.scrollHeight;
  };
const closeMd = (x) => {
  x = x.replace(/(^|[^*])\*$/, "$1").replace(/(^|[^`])`{1,2}$/, "$1");
  if ((x.match(/```/g) || []).length % 2) return x + "\n```";
  if ((x.match(/\*\*/g) || []).length % 2) return /\*\*$/.test(x) ? x.slice(0, -2) : x + "**";
  return x;
};
function typeInto(b, full) {
  return new Promise((done) => {
    if (TYPING) TYPING.skip();
    const m = $("#msgs"),
      R = (x) => fmt(esc(x));
    if (REDUCE || !full) {
      b.innerHTML = R(full);
      return done();
    }
    const n = full.length,
      cps = Math.max(450, n / 1.2),
      t0 = performance.now();
    let raf = 0,
      end = false;
    const draw = (k) => {
      const f = nearEnd();
      b.innerHTML =
        R(k >= n ? full : closeMd(full.slice(0, k))) + (k >= n ? "" : '<span class="cur"></span>');
      if (f) stick();
    };
    const fin = () => {
      if (end) return;
      end = true;
      cancelAnimationFrame(raf);
      draw(n);
      m.removeAttribute("aria-busy");
      TYPING = null;
      done();
    };
    const tick = (now) => {
      if (end) return;
      let k = Math.min(n, Math.floor(((now - t0) / 1000) * cps));
      if (k < n) {
        const j = full.slice(k).search(/\s/);
        k = j < 0 ? n : k + j + 1;
      }
      draw(k);
      if (k >= n) fin();
      else raf = requestAnimationFrame(tick);
    };
    TYPING = { skip: fin };
    m.setAttribute("aria-busy", "true");
    raf = requestAnimationFrame(tick);
  });
}
const WORDS = new Set(
  "the a an is are was do does did how what when where why can could should would i me my we you your to of in on for and or it this that with about from be there tell please".split(
    " ",
  ),
);
const tok = (t) =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !WORDS.has(w))
    .map((w) => w.replace(/s$/, ""));
function answer(x) {
  const t = x.toLowerCase();
  if (
    /\b(confirm|reject|approve|delete|remove|unregister|change|set|modify|edit|extend|adjust|override|force|clear)\b/.test(
      t,
    ) &&
    /\b(violation|vehicle|signal|record|plate|light|timer)s?\b/.test(t) &&
    !/\b(how|what|can an|can the|does|where|which)\b/.test(t)
  )
    return "I can't change violations, vehicles or signals from the chat. Records can only be changed with the controls on their own pages (for example Confirm or Reject in Violation Management), where each action asks you to confirm.";
  if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/.test(t))
    return "Hello! Ask me about any part of the dashboard, or pick a suggestion below.";
  if (/^(thanks|thank you)/.test(t)) return "You're welcome!";
  if (/(this (page|tab|screen|section)|looking at|here)/.test(t)) return ctxAns();
  if (/pending/.test(t) && /violation|review/.test(t)) return KBM.G2.a();
  if (/camera/.test(t) && /(online|status|connected|working|offline)/.test(t)) return KBM.G3.a();
  if (/(latest|last|recent|most recent)/.test(t) && /detect/.test(t)) return KBM.G4.a();
  if (/system/.test(t) && /(status|health|working|ok)/.test(t)) return KBM.G1.a();
  const q = new Set(tok(x));
  let best = null,
    bs = 0;
  KB.forEach((e) => {
    const w = new Set(tok(e.q + " " + e.k));
    let n = 0;
    q.forEach((k) => {
      if (w.has(k)) n++;
    });
    if (n > bs) {
      bs = n;
      best = e;
    }
  });
  if (best && (bs >= 2 || (bs >= 1 && q.size <= 2))) return best.a();
  return "I don't have an answer for that in my built-in guide, and I'm not connected to an external AI model. I can explain the dashboard pages, how the system works, and show live figures such as pending violations or camera status. Try one of the suggestions below.";
}
const LANGS = [
  ["auto", "Auto-detect"],
  ["en", "English"],
  ["vi", "Tiếng Việt"],
  ["fil", "Filipino"],
  ["es", "Español"],
  ["fr", "Français"],
  ["de", "Deutsch"],
  ["ja", "日本語"],
  ["ko", "한국어"],
  ["zh", "简体中文"],
  ["pt", "Português"],
  ["ar", "العربية"],
];
let LANG = "auto",
  AIOK = null,
  AIST = null,
  AIWHY = "",
  HIST = [],
  TRC = {},
  VTR = null;
try {
  LANG = localStorage.getItem("veritas_lang") || "auto";
} catch (e) {}
const UI = {
  en: {
    hide: "Hide suggestions",
    show: "Show suggestions",
    ph: "Ask about this dashboard…",
    send: "Send",
    think: "Thinking…",
    slow: "Taking longer than usual…",
    langset: "Language: ",
    off: "AI service unavailable ({why}) Answered by the built-in guide, which only knows its prepared answers.",
    gm: "Good morning.",
    ga: "Good afternoon.",
    ge: "Good evening.",
    hi1h: "VERITAS is online.",
    hi1b: "I read your live traffic records, explain any part of the system, and carry out dashboard operations when you ask.\n\nWhat would you like me to take care of?",
    hi0h: "VERITAS is running in limited mode.",
    hi0b: "The AI language model is not reachable ({why})\n\nI can still answer from the built-in guide and live figures, but I can't run commands until the connection is restored.",
  },
  fil: {
    ph: "Magtanong tungkol sa dashboard na ito…",
    send: "Ipadala",
    think: "Nag-iisip…",
    slow: "Mas matagal kaysa karaniwan…",
    langset: "Wika: ",
    off: "Hindi available ang AI ({why}). Ang sagot ay mula sa built-in na gabay, na may mga handang sagot lang at nasa Ingles.",
    gm: "Magandang umaga.",
    ga: "Magandang hapon.",
    ge: "Magandang gabi.",
    hi1h: "Online na ang VERITAS.",
    hi1b: "Binabasa ko ang live na talaan ng trapiko mo, ipinapaliwanag ang alinmang bahagi ng system, at isinasagawa ang mga operasyon sa dashboard kapag inutusan mo ako.\n\nAno ang maaari kong asikasuhin para sa iyo?",
    hi0h: "Limitado ang takbo ng VERITAS.",
    hi0b: "Hindi maabot ang AI language model ({why})\n\nMakakasagot pa rin ako mula sa built-in na gabay at mga live na bilang, pero hindi ako makakapagsagawa ng mga utos hangga't hindi naibabalik ang koneksyon.",
  },
  vi: {
    ph: "Hỏi về bảng điều khiển này…",
    send: "Gửi",
    think: "Đang suy nghĩ…",
    slow: "Đang mất nhiều thời gian hơn bình thường…",
    langset: "Ngôn ngữ: ",
    off: "Dịch vụ AI không khả dụng ({why}). Câu trả lời đến từ hướng dẫn tích hợp sẵn, chỉ có các câu trả lời soạn trước và bằng tiếng Anh.",
    gm: "Chào buổi sáng.",
    ga: "Chào buổi chiều.",
    ge: "Chào buổi tối.",
    hi1h: "VERITAS đã sẵn sàng.",
    hi1b: "Tôi đọc dữ liệu giao thông trực tiếp của bạn, giải thích mọi phần của hệ thống và thực hiện các thao tác trên bảng điều khiển khi bạn yêu cầu.\n\nBạn muốn tôi xử lý việc gì?",
    hi0h: "VERITAS đang chạy ở chế độ hạn chế.",
    hi0b: "Không thể kết nối mô hình AI ({why})\n\nTôi vẫn có thể trả lời từ hướng dẫn tích hợp sẵn và số liệu trực tiếp, nhưng không thể thực hiện lệnh cho đến khi kết nối được khôi phục.",
  },
};
const TX = (k) => {
  const d = UI[LANG] || UI.en;
  return d[k] != null ? d[k] : UI.en[k];
};
function applyUi() {
  const c = $("#ci"),
    b = document.querySelector("#cf button");
  if (c) c.placeholder = TX("ph");
  if (b) b.textContent = TX("send");
}
if (!LANGS.some((l) => l[0] === LANG)) LANG = "auto";
$("#lang").value = LANG;
applyUi();
const whyAi = (e) =>
  ({
    403: "AI is switched off until ADMIN_TOKEN is set in Code.gs and admin.html.",
    401: "the ADMIN_TOKEN in admin.html does not match the one in Apps Script (Code.gs). Put the exact same value in both, then redeploy as a NEW version.",
    503: "the AI key is not configured on the server yet.",
    404: "the backend has no AI support yet (redeploy Code.gs).",
    429: "the daily AI limit was reached.",
  })[e && e.status] ||
  (e && e.name === "AbortError"
    ? "the AI took too long to answer."
    : e && e.status && e.message
      ? e.message
      : e && e.name === "TypeError"
        ? "the browser could not reach the backend (check the Apps Script URL and that the web app is deployed for Anyone)."
        : e && e.name === "SyntaxError"
          ? "the backend did not return JSON (redeploy the web app as a NEW version)."
          : "the AI service did not answer.");
function aiLabel() {
  const s = $("#nbs");
  if (s)
    s.textContent =
      AIOK === true
        ? "AI · " + ((AIST && AIST.model) || "language model")
        : AIOK === false
          ? "Built-in guide · AI not available"
          : "Connecting…";
  hStatus();
}
async function aiStatus() {
  try {
    AIST = await call("ai_status");
    AIOK = !!AIST.configured;
    if (!AIOK) AIWHY = whyAi({ status: AIST.adminTokenSet ? 503 : 403 });
    if (AIOK) {
      try {
        await call("agent/ping", {});
      } catch (e) {
        if (e.status === 401 || e.status === 403) {
          AIOK = false;
          AIWHY = whyAi(e);
        }
      }
    }
  } catch (e) {
    AIOK = false;
    AIWHY = e.status ? whyAi(e) : "the backend could not be reached.";
  }
  aiLabel();
}
const trOpts = () =>
  '<option value="">🌐 Translate…</option>' +
  LANGS.slice(1)
    .map((l) => `<option value="${l[0]}">${l[1]}</option>`)
    .join("");
const addTr = (b) => {
  const d = document.createElement("div");
  d.className = "trw";
  d.innerHTML = `<select class="trs" aria-label="Translate">${trOpts()}</select>`;
  b.appendChild(d);
};
function showTr(b, t, out, err) {
  let d = b.querySelector(".tr");
  if (!d) {
    d = document.createElement("div");
    d.className = "tr";
    b.insertBefore(d, b.querySelector(".trw"));
  }
  d.dir = "auto";
  d.innerHTML =
    `<small>${esc((LANGS.find((l) => l[0] === t) || [0, t])[1])}</small><br>` +
    (out ? fmt(esc(out)) : `<span class="mut">${esc(err)}</span>`);
  $("#msgs").scrollTop = 1e9;
}
async function translate(text, t) {
  const k = t + "|" + text;
  if (TRC[k]) return TRC[k];
  if (AIOK === false) throw Object.assign(new Error("AI off"), { status: 503 });
  const r = await call("translate", { target: t, text }, 60000);
  return (TRC[k] = r.translation);
}
async function chatAsk(text, id) {
  if (TYPING) TYPING.skip();
  const tq = performance.now(),
    gen = CGEN;
  if (!started) start();
  msg(text, "u");
  const cid = window.CS ? CS.user(text) : null;
  const w = msg(
      '<span class="think"><i></i><i></i><i></i><span class="tl">' + TX("think") + "</span></span>",
      "a t",
    ),
    slow = setTimeout(() => {
      const l = w.querySelector(".tl");
      if (l) l.textContent = TX("slow");
    }, 8000),
    q = id && id !== "ctx" && KBM[id] ? KBM[id].q : text;
  let r,
    ai = false,
    why = AIWHY;
  if (AIOK !== false) {
    try {
      const res = await call(
        "chat",
        {
          messages: HIST.concat([{ role: "user", content: q }]),
          page: curPage,
          lang: LANG,
          tzOffsetMin: new Date().getTimezoneOffset(),
          sel: curPage === "violations" ? selV || "" : "",
        },
        60000,
      );
      r = String(res.reply || "");
      ai = !!r;
      if (res.timing)
        console.info(
          "[VERITAS AI] round trip " +
            Math.round(performance.now() - tq) +
            " ms | reading Sheets " +
            res.timing.buildMs +
            " ms | model " +
            res.timing.modelMs +
            " ms | " +
            res.model +
            " | language " +
            res.language,
          res.timing.attempts,
        );
      AIOK = true;
      if (res.model) {
        AIST = AIST || {};
        AIST.model = res.model;
      }
    } catch (e) {
      why = whyAi(e);
      if ([401, 403, 404, 503].includes(e.status)) {
        AIOK = false;
        AIWHY = why;
      }
    }
  }
  clearTimeout(slow);
  if (!ai) r = id === "ctx" ? ctxAns() : id && KBM[id] ? KBM[id].a() : answer(text);
  if (ai && gen === CGEN) {
    HIST.push({ role: "user", content: q }, { role: "assistant", content: r });
    HIST = HIST.slice(-10);
  }
  w.className = "m a";
  w.dataset.raw = r;
  if (window.CS) CS.assistant(r, cid);
  if (ai) await typeInto(w, r);
  else w.innerHTML = fmt(r);
  addTr(w);
  if (!ai && gen === CGEN) sys(TX("off").replace("{why}", esc(why)));
  aiLabel();
  if (nearEnd()) stick();
  chipsCtx();
}
const chipsR = (a) => {
  $("#chips").innerHTML = a
    .map((x) => `<button class="chip2" data-${x.cat ? "cat" : "q"}="${x.v}">${esc(x.t)}</button>`)
    .join("");
};
const chipsCtx = () =>
  chipsR([
    { t: "Quick commands ›", cat: 1, v: "@cmd" },
    { t: "What am I looking at here?", v: "ctx" },
    ...(CTX[curPage] || CTX.overview).map((id) => ({ t: KBM[id].q, v: id })),
    { t: "Browse all topics ›", cat: 1, v: "*" },
  ]);
const chipsCat = (c) =>
  c === "*"
    ? chipsR([...CATS.map((x) => ({ t: x[1], cat: 1, v: x[0] })), { t: "‹ Back", cat: 1, v: "ctx" }])
    : c === "ctx"
      ? chipsCtx()
      : chipsR([
          ...KB.filter((e) => e.c === c).map((e) => ({ t: e.q, v: e.id })),
          { t: "‹ Categories", cat: 1, v: "*" },
        ]);
function hStatus() {
  let c = "",
    t = "CONNECTING…";
  if (MODE === "offline" || MODE === "nourl") {
    c = "bd";
    t = "OFFLINE";
  } else if (AIOK === false) {
    c = "wn";
    t = "LIMITED MODE";
  } else if (AIOK === true && MODE === "live") {
    c = "ok";
    t = "SYSTEM ONLINE";
  }
  document.querySelectorAll(".hon").forEach((e) => {
    e.className = "hon " + c;
    e.textContent = t;
  });
}
setInterval(hStatus, 3000);
const CMDS = {
  en: [
    "Check system status",
    "Open live monitoring",
    "Show pending violations",
    "Summarize today's traffic",
    "Generate today's report",
  ],
  fil: [
    "Suriin ang status ng system",
    "Buksan ang live monitoring",
    "Ipakita ang mga pending na violation",
    "I-summarize ang trapiko ngayon",
    "Gumawa ng ulat para ngayon",
  ],
  vi: [
    "Kiểm tra trạng thái hệ thống",
    "Mở giám sát trực tiếp",
    "Hiển thị các vi phạm đang chờ",
    "Tóm tắt giao thông hôm nay",
    "Tạo báo cáo hôm nay",
  ],
};
const chipsCmd = () => {
  $("#chips").innerHTML = (CMDS[LANG] || CMDS.en)
    .map((t) => `<button type="button" class="chip2" data-cmd="${esc(t)}">${esc(t)}</button>`)
    .join("");
};
function start() {
  started = true;
  const h = new Date().getHours(),
    g = TX(h < 12 ? "gm" : h < 18 ? "ga" : "ge"),
    ok = AIOK === true,
    b = msg("", "a hello");
  b.innerHTML = '<div class="hid"><b>VERITAS</b><span class="hon"></span></div><div class="hbody"></div>';
  hStatus();
  typeInto(
    b.querySelector(".hbody"),
    "**" +
      g +
      " " +
      TX(ok ? "hi1h" : "hi0h") +
      "**\n\n" +
      TX(ok ? "hi1b" : "hi0b").replace("{why}", AIWHY || "not connected"),
  );
}
function helpFor(n) {
  curPage = n;
  if (n !== lastPg) {
    lastPg = n;
    if (started) {
      const a = document.querySelector("aside a.on");
      sys("Now viewing: " + (a ? a.title : n));
    }
    chipsCtx();
  }
}
const nb = (o) => {
  const p = $("#nb");
  p.classList.toggle("open", o);
  if (o) {
    p.classList.remove("min");
    $("#ndot").classList.add("off");
    if (!started && !greetingPending) {
      greetingPending = true;
      aiStatus().finally(async () => {
        try {
          if (window.CS && (await CS.restore())) return;
          if (!started) start();
          chipsCmd();
        } finally {
          greetingPending = false;
        }
      });
    } else if (started) aiStatus();
    setTimeout(() => $("#ci").focus(), 250);
  }
};
$("#nbbtn").onclick = () => nb(!$("#nb").classList.contains("open"));
$("#nbx").onclick = () => nb(false);
$("#nbm").onclick = () => $("#nb").classList.toggle("min");
let CGEN = 0; /* bumped by Clear chat so an answer still on its way is not added to the new, empty chat */
function clearChat() {
  if (window.CS) return CS.newChat();
  CGEN++;
  if (TYPING) TYPING.skip();
  HIST = [];
  if (window.VeritasAgent) VeritasAgent.reset();
  $("#msgs").innerHTML = "";
  start();
  chipsCmd();
  $("#ci").focus();
}
$("#ncl").onclick = clearChat;
const chipsToggle = (hide, save) => {
  $("#nb").classList.toggle("nochips", hide);
  const t = $("#chtg");
  t.textContent = (hide ? "\u25B4 " : "\u25BE ") + TX(hide ? "show" : "hide");
  t.setAttribute("aria-expanded", String(!hide));
  if (save) {
    try {
      localStorage.setItem("veritas_nochips", hide ? "1" : "0");
    } catch (e) {}
  }
};
$("#chtg").onclick = () => chipsToggle(!$("#nb").classList.contains("nochips"), true);
{
  let h = false;
  try {
    h = localStorage.getItem("veritas_nochips") === "1";
  } catch (e) {}
  chipsToggle(h, false);
}
$("#lang").onchange = (e) => {
  LANG = e.target.value;
  try {
    localStorage.setItem("veritas_lang", LANG);
  } catch (x) {}
  applyUi();
  if (started) sys(TX("langset") + LANGS.find((l) => l[0] === LANG)[1]);
};
document.addEventListener("change", async (e) => {
  const sel = e.target;
  if (sel.classList && sel.classList.contains("trs") && sel.value) {
    const b = sel.closest(".m"),
      t = sel.value;
    sel.value = "";
    try {
      showTr(b, t, await translate(b.dataset.raw, t));
    } catch (er) {
      showTr(
        b,
        t,
        null,
        er.status === 422
          ? "That language is not supported."
          : "Translation needs the AI service: " + whyAi(er),
      );
    }
  }
  if (sel.id === "vtr" && sel.value) {
    const v = DB.violations.find((x) => x.violation_id === selV),
      t = sel.value;
    if (!v) return;
    const text = `Violation ${v.violation_id}\nType: ${v.violation_type}\nPlate: ${v.plate_number || "unread"}\nLocation: ${v.location || "n/a"}\nCamera: ${v.camera_id || "n/a"}\nTime: ${vt(v)}\nStatus: ${v.review_status}\nRemarks: ${v.remarks || "none"}`;
    try {
      VTR = { id: v.violation_id, lang: t, text: await translate(text, t) };
      render();
    } catch (er) {
      toast(
        er.status === 422
          ? "That language is not supported."
          : "Translation needs the AI service: " + whyAi(er),
      );
    }
  }
});
$("#cf").onsubmit = (e) => {
  e.preventDefault();
  const v = $("#ci").value.trim();
  if (v) {
    $("#ci").value = "";
    chatAsk(v);
  }
};
document.addEventListener("click", (e) => {
  const b = e.target.closest(".chip2");
  if (!b) return;
  if (b.dataset.cmd) {
    $("#ci").value = b.dataset.cmd;
    $("#cf").requestSubmit();
    return;
  }
  if (b.dataset.cat === "@cmd") {
    chipsCmd();
    return;
  }
  if (b.dataset.cat) chipsCat(b.dataset.cat);
  else {
    const id = b.dataset.q;
    chatAsk(id === "ctx" ? "What am I looking at here?" : KBM[id].q, id);
  }
});

/* ==========================================================
   11. RENDER THE CURRENT PAGE, DIALOGS & BUTTON / INPUT EVENTS
   ========================================================== */
let JACOB_DB_RECORDS = [], JACOB_SIGNAL_TIMER = 0, JACOB_SIGNAL_PENDING = "", JACOB_SOCKET = null, JACOB_SOCKET_ACTIVE = false, JACOB_SOCKET_RETRY = 0, JACOB_SOCKET_FRAME = "", JACOB_FRAME_URLS = {}, JACOB_TOPDOWN_SNAPSHOT = null, JACOB_FOOT_SNAPSHOT = null;
const jacobApi = async (path, options = {}) => {
  const response = await fetch(`${AI_URL}${path}`, { cache: "no-store", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.detail || data.error || `FastAPI returned HTTP ${response.status}`);
  return data;
};
function renderJacobSignal(data) {
  const title = document.getElementById("jacob-intersection-name"), badge = document.getElementById("jacob-signal-connection"), hardware = document.getElementById("jacob-hardware-state"), list = document.getElementById("jacob-signal-checkers"), error = document.getElementById("jacob-signal-error");
  if (!title || !badge || !list) return;
  const checkers = Array.isArray(data.traffic_checkers) ? data.traffic_checkers : [], states = data.traffic_states || {};
  title.textContent = data.intersection_zone || "Intersection 01";
  badge.textContent = data.gpio_enabled ? "GPIO CONNECTED" : "BROKER CONNECTED · SOFTWARE MODE";
  badge.className = `jacob-legacy-pill ${data.gpio_enabled ? "is-live" : "is-warn"}`;
  if (hardware) hardware.textContent = data.gpio_enabled ? "GPIO outputs enabled by the broker." : "Broker connected; GPIO is disabled on this computer. No physical lamps are being driven.";
  if (error) { error.hidden = true; error.textContent = ""; }
  list.innerHTML = checkers.length ? checkers.map(checker => {
    const id = String(checker.id || ""), state = String(states[id] || "UNKNOWN").toUpperCase();
    return `<article class="jacob-road-legacy"><header><div><b>${esc(checker.label || id || "Road signal")}</b><small>${esc((checker.approach_zones || []).join(" + ") || "Intersection approach")}</small></div><strong class="jacob-road-state-legacy ${state.toLowerCase()}">${esc(state)}</strong></header><div class="jacob-lamps-legacy"><i class="red ${state === "RED" ? "on" : ""}"></i><i class="green ${state === "GREEN" ? "on" : ""}"></i></div><small>BCM GPIO ${esc((checker.gpio_pins || []).join(" / ") || "not reported")} · LED A / LED B ${state === "RED" ? "10" : state === "GREEN" ? "01" : "–"}</small><div class="jacob-signal-buttons"><button data-jacob-signal="${esc(id)}" data-state="RED" ${JACOB_SIGNAL_PENDING ? "disabled" : ""}>Set RED</button><button data-jacob-signal="${esc(id)}" data-state="GREEN" ${JACOB_SIGNAL_PENDING ? "disabled" : ""}>Set GREEN</button></div></article>`;
  }).join("") : `<p class="mut">The broker is connected but has not provided any signal checker configuration.</p>`;
}
async function refreshJacobSignal() {
  if (!document.getElementById("jacob-signal-checkers")) return;
  try { renderJacobSignal(await jacobApi("/api/traffic/road-states")); }
  catch (err) {
    const badge = document.getElementById("jacob-signal-connection"), hardware = document.getElementById("jacob-hardware-state"), list = document.getElementById("jacob-signal-checkers"), error = document.getElementById("jacob-signal-error");
    if (badge) { badge.textContent = "BROKER OFFLINE"; badge.className = "jacob-legacy-pill is-offline"; }
    if (hardware) hardware.textContent = "No controller or broker status received.";
    if (list) list.innerHTML = `<p class="mut">Signal controls are unavailable until the FastAPI broker responds.</p>`;
    if (error) { error.hidden = false; error.textContent = err.message; }
  }
}
function renderJacobDetections(snapshot) {
  const bots = Array.isArray(snapshot?.leanbots) ? snapshot.leanbots : Object.values(snapshot?.leanbots || {}), matches = JACOB_FOOT_SNAPSHOT?.matches || {}, rows = document.getElementById("jacob-live-rows");
  if (!rows) return;
  const captured = bots.filter(bot => bot.license_plate_capture?.image_url).length, violations = bots.reduce((total, bot) => total + (Array.isArray(bot.violations) ? bot.violations.length : 0), 0);
  const count = document.getElementById("jacob-live-count"), captures = document.getElementById("jacob-capture-count"), vio = document.getElementById("jacob-violation-count"), matchCount = document.getElementById("jacob-match-count");
  if (count) count.textContent = bots.length; if (captures) captures.textContent = captured; if (vio) vio.textContent = violations; if (matchCount) matchCount.textContent = Object.keys(matches).length;
  rows.innerHTML = bots.length ? bots.map((bot, index) => {
    const id = String(bot.id ?? bot.leanbot_id ?? index), capture = bot.license_plate_capture || {}, image = capture.image_url ? new URL(String(capture.image_url), `${AI_URL}/`).href : "", zone = typeof bot.current_zone === "string" ? bot.current_zone : bot.current_zone?.name || bot.current_zone?.type || "Outside a zone", match = matches[id] || matches[String(bot.id)], issues = Array.isArray(bot.violations) ? bot.violations : [];
    return `<tr><td>${esc(id)}</td><td>${esc(zone)}</td><td>${match ? `FOOT track ${esc(match.foot_track_id ?? "matched")}` : "Not matched"}</td><td>${image ? `<a href="${esc(image)}" target="_blank" rel="noreferrer"><img class="jacob-plate-evidence" src="${esc(image)}" alt="Plate capture for ${esc(id)}"></a>` : "No capture yet"}</td><td>${issues.length ? esc(issues.join(", ").replaceAll("_", " ")) : "None reported"}</td></tr>`;
  }).join("") : `<tr><td colspan="5" class="jacob-empty">The camera broker is connected; no Leanbot tracks have arrived yet.</td></tr>`;
}
function startJacobSocket() {
  if (JACOB_SOCKET_ACTIVE) return;
  JACOB_SOCKET_ACTIVE = true;
  const connect = () => {
    if (!JACOB_SOCKET_ACTIVE || location.hash !== "#signals") return;
    const url = `${AI_URL.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:")}/ws`;
    try {
      const socket = JACOB_SOCKET = new WebSocket(url); socket.binaryType = "blob";
      socket.onopen = () => { const badge = document.getElementById("jacob-ws-state"); if (badge) { badge.textContent = "BRIDGE CONNECTED"; badge.className = "jacob-legacy-pill is-live"; } };
      socket.onmessage = event => {
        if (typeof event.data === "string") {
          try { const message = JSON.parse(event.data); if (message.type === "frame") JACOB_SOCKET_FRAME = String(message.camera_id || "").toUpperCase(); else { JACOB_SOCKET_FRAME = ""; if (message.type === "state_snapshot" && message.source === "TOPDOWN") { JACOB_TOPDOWN_SNAPSHOT = message; renderJacobDetections(message); } if (message.type === "foot_snapshot" && message.source === "FOOT") { JACOB_FOOT_SNAPSHOT = message; if (JACOB_TOPDOWN_SNAPSHOT) renderJacobDetections(JACOB_TOPDOWN_SNAPSHOT); } } } catch { JACOB_SOCKET_FRAME = ""; }
          return;
        }
        const camera = JACOB_SOCKET_FRAME; JACOB_SOCKET_FRAME = ""; if (!camera || !["FOOT", "TOPDOWN"].includes(camera)) return;
        const box = document.getElementById(`jacob-frame-${camera}`); if (!box) return;
        const url = URL.createObjectURL(event.data), old = JACOB_FRAME_URLS[camera]; JACOB_FRAME_URLS[camera] = url; if (old) URL.revokeObjectURL(old);
        box.innerHTML = `<img src="${url}" alt="Camera ${camera} live image">`;
      };
      socket.onclose = () => { if (JACOB_SOCKET === socket) JACOB_SOCKET = null; const badge = document.getElementById("jacob-ws-state"); if (badge) { badge.textContent = "WAITING FOR BRIDGE"; badge.className = "jacob-legacy-pill is-warn"; } if (JACOB_SOCKET_ACTIVE) JACOB_SOCKET_RETRY = setTimeout(connect, 2000); };
      socket.onerror = () => socket.close();
    } catch { JACOB_SOCKET_RETRY = setTimeout(connect, 2000); }
  };
  connect();
}
function stopJacobSocket() {
  JACOB_SOCKET_ACTIVE = false; clearTimeout(JACOB_SOCKET_RETRY); JACOB_SOCKET_RETRY = 0;
  if (JACOB_SOCKET) { const socket = JACOB_SOCKET; JACOB_SOCKET = null; socket.onclose = null; socket.close(); }
  Object.values(JACOB_FRAME_URLS).forEach(URL.revokeObjectURL); JACOB_FRAME_URLS = {};
}
function startJacobSignalPage() {
  clearInterval(JACOB_SIGNAL_TIMER); refreshJacobSignal(); JACOB_SIGNAL_TIMER = setInterval(refreshJacobSignal, 3000); startJacobSocket();
}
async function loadJacobDatabase() {
  const status = document.getElementById("jacob-db-legacy-status"), rows = document.getElementById("jacob-db-legacy-rows"), footer = document.getElementById("jacob-db-legacy-footer");
  if (!status || !rows) return;
  status.textContent = "Loading Jacob records…";
  try {
    const data = await jacobApi("/api/database/leanbots"); JACOB_DB_RECORDS = Array.isArray(data.records) ? data.records : [];
    status.textContent = `${JACOB_DB_RECORDS.filter(item => (item.approval || "pending") === "pending").length} pending review · ${JACOB_DB_RECORDS.length} Jacob records`;
    rows.innerHTML = JACOB_DB_RECORDS.length ? JACOB_DB_RECORDS.map(record => { const id = String(record.leanbot_id || record.id || ""), approval = record.approval || "pending"; return `<tr><td><b>${esc(id || "–")}</b></td><td>${esc(record.plate || "–")}</td><td>${esc(record.last_zone || "–")}</td><td><span class="jacob-db-status ${esc(approval)}">${esc(approval)}</span></td><td>${record.last_seen ? when(record.last_seen) : "–"}</td><td><button data-jacob-approval="${esc(id)}" data-approval="approved" ${approval === "approved" ? "disabled" : ""}>Approve</button> <button data-jacob-approval="${esc(id)}" data-approval="rejected" ${approval === "rejected" ? "disabled" : ""}>Reject</button></td></tr>`; }).join("") : `<tr><td colspan="6" class="jacob-empty">No Jacob Leanbot records yet. Records appear when TOPDOWN reports them.</td></tr>`;
    if (footer) footer.textContent = "Shown alongside the VERITAS vehicle registry. Jacob review decisions are saved by the local camera backend.";
  } catch (err) { status.textContent = `Jacob database unavailable: ${err.message}`; rows.innerHTML = `<tr><td colspan="6" class="jacob-empty">Start the local FastAPI service to load Jacob records.</td></tr>`; }
}
document.addEventListener("click", async event => {
  const signal = event.target.closest("[data-jacob-signal]");
  if (signal) {
    const id = signal.dataset.jacobSignal, state = signal.dataset.state; if (!id || !state || JACOB_SIGNAL_PENDING) return;
    JACOB_SIGNAL_PENDING = id; signal.disabled = true;
    try { await jacobApi("/api/traffic-state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checker_id: id, state }) }); await refreshJacobSignal(); }
    catch (err) { const error = document.getElementById("jacob-signal-error"); if (error) { error.hidden = false; error.textContent = err.message; } }
    finally { JACOB_SIGNAL_PENDING = ""; refreshJacobSignal(); }
    return;
  }
  if (event.target.closest("[data-jacob-db-refresh]")) { loadJacobDatabase(); return; }
  const decision = event.target.closest("[data-jacob-approval]");
  if (decision) {
    const id = decision.dataset.jacobApproval, approval = decision.dataset.approval; decision.disabled = true;
    try { await jacobApi(`/api/database/leanbots/${encodeURIComponent(id)}/approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approval }) }); await loadJacobDatabase(); }
    catch (err) { const status = document.getElementById("jacob-db-legacy-status"); if (status) status.textContent = `Could not save review: ${err.message}`; decision.disabled = false; }
  }
});
function render() {
  const n = V[(location.hash || "#overview").slice(1)] ? (location.hash || "#overview").slice(1) : "overview";
  document
    .querySelectorAll("aside a")
    .forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + n));
  if ((window.__VERITAS_REACT_ADMIN_OVERVIEW__ && n === "overview") || (window.__VERITAS_REACT_ADMIN_LIVE__ && n === "live") || (window.__VERITAS_REACT_ADMIN_VMON__ && n === "vmon") || (window.__VERITAS_REACT_ADMIN_VIOLATIONS__ && n === "violations") || (window.__VERITAS_REACT_ADMIN_REPORTS__ && n === "reports") || (window.__VERITAS_REACT_ADMIN_VEHICLES__ && n === "vehicles") || (window.__VERITAS_REACT_ADMIN_PEDS__ && n === "peds") || (window.__VERITAS_REACT_ADMIN_SIGNALS__ && n === "signals") || (window.__VERITAS_REACT_ADMIN_HEALTH__ && n === "health") || (window.__VERITAS_REACT_ADMIN_ADMINS__ && n === "admins") || (window.__VERITAS_REACT_ADMIN_SETTINGS__ && n === "settings")) return;
  const ban =
    MODE === "live"
      ? ""
      : MODE === "connecting"
        ? `<div class="banner" style="border-color:var(--line);color:var(--mut)">Connecting to the Google Sheet…</div>`
        : `<div class="banner"><b>${MODE === "nourl" ? "No backend URL." : "Google Sheet unreachable."}</b> ${esc(ERR)}. ${SYNC ? "Showing data from the last successful sync (" + ago(SYNC) + ")." : "No data has been loaded, so lists are empty."}</div>`;
  $("#main").innerHTML = `<div class="pg">${ban}${V[n]()}</div>`;
  SHOWN = MODE;
  CSIG = camSig();
  mountStreams();
  helpFor(n);
  tick();
  if (n === "signals") startJacobSignalPage();
  else { clearInterval(JACOB_SIGNAL_TIMER); stopJacobSocket(); }
  if (n === "vehicles") loadJacobDatabase();
}
addEventListener("hashchange", render);
function ask(o) {
  if (typeof window.__VERITAS_ADMIN_REACT_CONFIRM__ === "function") return window.__VERITAS_ADMIN_REACT_CONFIRM__(o, ADMIN);
  return new Promise((res) => {
    const d = $("#dlg");
    d.innerHTML = `<h2>${o.title}</h2><p class="mut">${o.body}</p><label>Reviewer</label><input type="text" id="dr" value="${esc(ADMIN)}"><label>Remarks${o.need ? " (required)" : " (optional)"}</label><textarea id="dm"></textarea><div class="tools" style="margin-top:12px"><button class="${o.cls}" id="dy">${o.ok}</button><button id="dn">Cancel</button></div>`;
    d.onclose = () => res(null);
    $("#dn").onclick = () => d.close();
    $("#dy").onclick = () => {
      const m = $("#dm").value.trim();
      if (o.need && !m) {
        toast("A remark is required.");
        return;
      }
      const r = { reviewer: $("#dr").value.trim() || "Admin", remarks: m };
      d.onclose = null;
      d.close();
      res(r);
    };
    d.showModal();
  });
}
async function decide(a) {
  const v = DB.violations.find((x) => x.violation_id === selV);
  if (!v) return;
  const ap = a === "approve";
  const r = await ask({
    title: (ap ? "Confirm" : "Reject") + " violation " + esc(v.violation_id) + "?",
    body: ap
      ? "This records " +
        esc(v.violation_type) +
        " for " +
        esc(v.plate_number || "an unread plate") +
        " as officially confirmed."
      : "This dismisses the AI's detection. A remark explaining why is required.",
    ok: ap ? "Confirm violation" : "Reject violation",
    cls: ap ? "dng" : "pri",
    need: !ap,
  });
  if (!r) return;
  if (MODE !== "live") {
    toast("Backend unreachable. Nothing was saved.");
    return;
  }
  try {
    await call("violations/" + a, { id: v.violation_id, reviewer: r.reviewer, remarks: r.remarks });
  } catch (e) {
    toast(e.status === 409 ? "Someone already reviewed this." : "Could not save: " + e.message);
    if (e.status === 409) load();
    return;
  }
  ADMIN = r.reviewer;
  try {
    localStorage.setItem("veritas_reviewer", ADMIN);
  } catch (e) {}
  REV[v.violation_id] = new Date().toISOString();
  Object.assign(v, {
    review_status: ap ? "Confirmed" : "Rejected",
    reviewer: r.reviewer,
    remarks: r.remarks,
  });
  toast(ap ? "Violation confirmed." : "Violation rejected.");
  render();
}
document.addEventListener("click", async (e) => {
  const t = e.target;
  let x;
  if ((x = t.closest("[data-pvf]"))) {
    PV.f = x.dataset.pvf;
    PV.sel = "";
    PV.st = "idle";
    PV.rows = [];
    render();
    return;
  }
  if ((x = t.closest("button[data-pv]"))) {
    const a = x.dataset.pv;
    if (a === "view") PV.sel = PV.sel === x.dataset.id ? "" : x.dataset.id;
    else if (a === "close") PV.sel = "";
    else if (a === "reload") {
      PV.st = PV.st === "ok" ? "ok" : "idle";
      pvLoad();
      return;
    } else if (a === "ok" || a === "no") {
      pvDecide(x.dataset.id, a === "ok");
      return;
    }
    render();
    return;
  }
  if ((x = t.closest("button[data-un]"))) {
    const v = DB.vehicles.find((z) => z.leanbot_id === x.dataset.un);
    if (!v) return;
    if (
      !confirm(
        "Unregister " +
          v.plate_number +
          " (" +
          (v.robot_name || v.leanbot_id) +
          ")?\n\nPast detections and violations stay on record.",
      )
    )
      return;
    if (MODE !== "live") {
      toast("Backend unreachable. Nothing was changed.");
      return;
    }
    try {
      await call("vehicles/delete", { id: v.leanbot_id });
    } catch (er) {
      toast(er.status === 404 ? "Already removed." : "Could not remove it: " + er.message);
      if (er.status !== 404) return;
    }
    DB.vehicles = DB.vehicles.filter((z) => z.leanbot_id !== v.leanbot_id);
    toast("Unregistered " + v.plate_number + ".");
    render();
    return;
  }
  if ((x = t.closest("tr[data-plate]"))) {
    q = norm(q) === norm(x.dataset.plate) ? "" : x.dataset.plate;
    render();
    return;
  }
  if ((x = t.closest("tr[data-vid]"))) {
    selV = x.dataset.vid;
    vF = "all";
    vq = "";
    if (location.hash !== "#violations") location.hash = "#violations";
    else render();
    return;
  }
  if ((x = t.closest("#feedclr"))) {
    clearFeed();
    return;
  }
  if ((x = t.closest("button[data-cam]"))) {
    camSel = x.dataset.cam;
    render();
    return;
  }
  if ((x = t.closest("button[data-af]"))) {
    actF = x.dataset.af;
    render();
    return;
  }
  if ((x = t.closest("button[data-go]"))) {
    const [k, v] = [x.dataset.go[0], x.dataset.go.slice(2)];
    if (k === "v") {
      selV = v;
      vF = "all";
      vq = "";
      location.hash = "#violations";
    } else {
      q = v;
      location.hash = "#vehicles";
    }
    render();
    return;
  }
  if ((x = t.closest("button[data-f]"))) {
    vF = x.dataset.f;
    selV = null;
    render();
    return;
  }
  if ((x = t.closest("button[data-act]"))) {
    decide(x.dataset.act);
    return;
  }
  if (t.closest("button[data-close]")) {
    q = "";
    selV = null;
    render();
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "vq") {
    vq = e.target.value;
    const p = e.target.selectionStart;
    render();
    const i = $("#vq");
    i.focus();
    i.setSelectionRange(p, p);
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "df") {
    dF = e.target.value;
    render();
  }
  if (e.target.id === "camsel") {
    camSel = e.target.value;
    render();
  }
});
document.addEventListener("submit", (e) => {
  if (e.target.id === "sf") {
    e.preventDefault();
    q = $("#sq").value.trim();
    render();
  }
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#nb").classList.contains("open")) {
    nb(false);
    return;
  }
  if (e.key === "Escape" && !$("#dlg").open && !e.target.closest?.("input,textarea")) {
    q = "";
    selV = null;
    render();
  }
});

/* ==========================================================
   12. SIDEBAR BEHAVIOUR: hover, pin and mobile drawer
   ========================================================== */
const NAV = $("#nav");
let PIN = false,
  HOV = false,
  DRW = false,
  ht;
try {
  PIN = !!localStorage.getItem("veritas_nav_pinned");
} catch (e) {}
const mob = () => matchMedia("(max-width:800px)").matches;
function applyNav() {
  const m = mob();
  document.body.classList.toggle("pin", PIN && !m);
  document.body.classList.toggle("dr", DRW && m);
  NAV.classList.toggle("ex", m ? DRW : PIN || HOV);
  const t = PIN ? "Unpin sidebar" : "Pin sidebar open";
  $("#pin").title = t;
  $("#pin span").textContent = t;
  $("#pin").classList.toggle("on", PIN);
}
NAV.addEventListener("mouseenter", () => {
  if (!matchMedia("(hover:hover)").matches) return;
  clearTimeout(ht);
  ht = setTimeout(() => {
    HOV = true;
    applyNav();
  }, 120);
});
NAV.addEventListener("mouseleave", () => {
  clearTimeout(ht);
  HOV = false;
  applyNav();
});
NAV.addEventListener("focusin", () => {
  HOV = true;
  applyNav();
});
NAV.addEventListener("focusout", () => {
  HOV = false;
  applyNav();
});
$("#pin").onclick = () => {
  PIN = !PIN;
  try {
    localStorage.setItem("veritas_nav_pinned", PIN ? "1" : "");
  } catch (e) {}
  applyNav();
};
$("#ham").onclick = () => {
  DRW = !DRW;
  applyNav();
};
$("#bd").onclick = () => {
  DRW = false;
  applyNav();
};
NAV.addEventListener("click", (e) => {
  if (e.target.closest("a") && DRW) {
    DRW = false;
    applyNav();
  }
});
addEventListener("resize", applyNav);
applyNav();
window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__ = () => ({
  mode: MODE,
  error: ERR,
  syncedAt: SYNC,
  database: DB,
  cameras: CAMERAS.map((camera) => ({ camera, ...camInfo(camera) })),
  streamOK: { ...streamOK },
  localFeedClears: { ...FLOC },
  pedestrianTracks: Object.values(PED).map((track) => ({ ...track })),
  pedestrianHistory: PEDHIST.map((point) => ({ ...point })),
  ai: { reach: AIX.reach, error: AIX.err, state: AIX.state, counts: AIX.counts, events: AIX.events, engines: AIX.engines, at: AIX.at },
  capturedAt: Date.now(),
});
window.__VERITAS_ADMIN_SETTINGS_SNAPSHOT__ = () => ({
  apiUrl: READY ? API_BASE : "",
  cameraStream: STREAM_URL,
  audit: AUD === true ? "available" : AUD === false ? "not-exposed" : "checking",
});
window.__VERITAS_ADMIN_REVIEW_VIOLATION__ = async (id, action, reviewer, remarks) => {
  if (!window.__VERITAS_REACT_ADMIN_VIOLATIONS__) throw new Error("Violation review is not active.");
  if (MODE !== "live") throw new Error("Backend unreachable. Nothing was saved.");
  const violation = DB.violations.find((item) => String(item.violation_id) === String(id));
  if (!violation || st(violation.review_status) !== "pending") throw Object.assign(new Error("This violation is no longer pending review."), { status: 409 });
  if (action !== "approve" && action !== "reject") throw new Error("Unsupported review action.");
  if (action === "reject" && !String(remarks || "").trim()) throw new Error("A remark is required.");
  const result = await call("violations/" + action, { id: violation.violation_id, reviewer: String(reviewer || "").trim() || "Admin", remarks: String(remarks || "").trim() });
  ADMIN = String(reviewer || "").trim() || "Admin";
  try { localStorage.setItem("veritas_reviewer", ADMIN); } catch (e) {}
  REV[violation.violation_id] = new Date().toISOString();
  Object.assign(violation, { review_status: action === "approve" ? "Confirmed" : "Rejected", reviewer: ADMIN, remarks: String(remarks || "").trim() });
  publishAdminOverview();
  return result;
};
window.__VERITAS_ADMIN_MATCH_VIOLATION_PLATE__ = async (id, plateNumber) => {
  if (!window.__VERITAS_REACT_ADMIN_VIOLATIONS__) throw new Error("Violation review is not active.");
  if (MODE !== "live") throw new Error("Backend unreachable. Nothing was saved.");
  const violation = DB.violations.find((item) => String(item.violation_id) === String(id));
  if (!violation || st(violation.review_status) !== "pending") throw Object.assign(new Error("This violation is no longer pending review."), { status: 409 });
  const result = await call("violations/plate-match", { id: violation.violation_id, plate_number: String(plateNumber || "") });
  if (result.plate_number) violation.plate_number = result.plate_number;
  violation.plate_match_status = "Matched";
  publishAdminOverview();
  return result;
};
window.__VERITAS_ADMIN_REFRESH__ = load;
window.__VERITAS_ADMIN_UNREGISTER_VEHICLE__ = async (id) => {
  if (!window.__VERITAS_REACT_ADMIN_VEHICLES__) throw new Error("Vehicle Database is not active.");
  if (MODE !== "live") throw new Error("Backend unreachable. Nothing was changed.");
  const vehicle = DB.vehicles.find((item) => String(item.leanbot_id) === String(id));
  if (!vehicle) throw Object.assign(new Error("Vehicle is no longer in the registry."), { status: 404 });
  try { await call("vehicles/delete", { id: vehicle.leanbot_id }); }
  catch (error) { if (error.status !== 404) throw error; }
  DB.vehicles = DB.vehicles.filter((item) => item.leanbot_id !== vehicle.leanbot_id);
  publishAdminOverview();
  return { plate_number: vehicle.plate_number, robot_name: vehicle.robot_name };
};
window.__VERITAS_ADMIN_DELETE_DETECTION__ = async (ids) => {
  const unique = [...new Set((ids || []).map(String).filter(Boolean))];
  if (!unique.length) throw new Error('No saved detection IDs were found.');
  if (!window.confirm(`Delete ${unique.length} unread detection record${unique.length === 1 ? '' : 's'}? This removes the saved activity record.`)) return;
  if (!useSupabaseAdminData()) {
    for (const id of unique) {
      const response = await fetch(`${AI_URL}/api/detections/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-Admin-Token': ADMIN_TOKEN } });
      if (response.status !== 404 && !response.ok) {
        let message = `Camera database returned HTTP ${response.status}.`;
        try { const detail = await response.json(); message = detail.detail || message; } catch {}
        throw new Error(message);
      }
    }
  }
  await call('detections/delete', { ids: unique });
};
window.__VERITAS_ADMIN_CLEAR_LATEST__ = async () => {
  return await doClear();
};
/* ==========================================================
   13. START THE APP
   ========================================================== */
render();
load();
aiLoad();
aiStream();
const AI_PAGES = ["overview", "live", "peds", "vmon", "reports", "health"];
addEventListener("hashchange", () => {
  if (AI_PAGES.includes((location.hash || "#overview").slice(1))) aiLoad();
});
setInterval(() => {
  if (!document.hidden && AI_PAGES.includes((location.hash || "#overview").slice(1))) aiLoad();
}, 5000);
setInterval(() => {
  if (!document.hidden && AI_PAGES.includes((location.hash || "#overview").slice(1))) aiStateLoad(); /* live detections: twice a second is sent, we read every 2 s */
}, 2000);
setInterval(() => {
  if ((location.hash || "").slice(1) === "live" && !document.hidden && !$("#dlg").open) liveRefresh();
}, 4000);
setInterval(() => {
  if (!document.hidden && !$("#dlg").open && !document.activeElement?.closest?.("textarea,input,select"))
    load();
}, 15000);
setInterval(() => {
  if ((location.hash || "").slice(1) === "vehicles" && !document.hidden && !$("#dlg").open && PV.st === "ok" && !PV.busy)
    pvLoad();
}, 20000);
/* Confirm the administrator session with the server (admin-only route), then reveal the page. */
(async () => {
  if (!ADMIN_TOKEN) return;
  try {
    ME = await pvCall("admin/me", {});
    amInit();
  } catch (e) {
    if (e.code === "auth" || e.code === "forbidden") return authLost("expired=1&to=admin");
  }
  document.documentElement.style.visibility = "";
})();
$("#logout").addEventListener("click", async () => {
  if (!confirm("Log out of the VERITAS administrator dashboard?")) return;
  try {
    await Promise.race([pvCall("logout", {}), new Promise((r) => setTimeout(r, 6000))]); /* the server revokes this token */
  } catch (e) {}
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch (e) {}
  location.replace("portal/index.html?out=1");
});
addEventListener("pageshow", (e) => {
  if (e.persisted && !pvTok()) location.replace("portal/admin-login.html?to=admin");
});
