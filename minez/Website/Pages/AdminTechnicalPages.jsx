import React, { useEffect, useRef, useState } from 'react';
import '../Styles/admin-reports-page.css';
import '../Styles/admin-signal-page.css';

const blank = { mode: 'connecting', error: '', syncedAt: 0, database: { vehicles: [], detections: [], violations: [], cameras: [] }, cameras: [], ai: { reach: 'unknown', error: '', state: null, counts: null, events: [], engines: [] }, pedestrianTracks: [], pedestrianHistory: [] };
const ago = (value) => {
  if (!value) return 'never';
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return 'never';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
};
const statusTone = (value) => /ONLINE|CONNECTED|RUNNING|LOADED/.test(value) ? 'g' : /OFFLINE|ERROR|STOPPED|DISCONNECTED/.test(value) ? 'r' : /WARNING|PARTIAL/.test(value) ? 'o' : 'n';
const pill = (label, tone = statusTone(String(label).toUpperCase())) => <span className={`b b-${tone}`}>{label}</span>;
const portalAdminHeaders = () => ({ 'X-Admin-Token': window.V?.store?.get?.() || '' });

function useAdminData() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || blank);
  const [authorized, setAuthorized] = useState(false);
  useEffect(() => {
    let active = true;
    const receive = (event) => { if (active && event.detail) setSnapshot(event.detail); };
    window.addEventListener('veritas-admin-overview-update', receive);
    if (window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__) setSnapshot(window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__());
    (async () => {
      try {
        await window.V.api('admin/me', {}, { noRedirect: true });
        if (active) setAuthorized(true);
      } catch {
        try { sessionStorage.removeItem('veritas.portal.token'); } catch {}
        if (active) location.replace('/portal.html?page=admin-login&expired=1&to=admin');
      }
    })();
    return () => { active = false; window.removeEventListener('veritas-admin-overview-update', receive); };
  }, []);
  return { snapshot, authorized };
}

function AccessPending({ title }) {
  return <div className="pg"><section className="panel"><h1>{title}</h1><p className="mut">Verifying your administrator session…</p></section></div>;
}

function AIBanner({ snapshot }) {
  return snapshot.mode !== 'live' ? <div className="banner" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}><b>{snapshot.mode === 'nourl' ? 'No backend URL.' : snapshot.mode === 'connecting' ? 'Connecting to the Google Sheet…' : 'Google Sheet unreachable.'}</b> {snapshot.error || ''}</div> : null;
}

export function AdminSystemHealthPage() {
  const { snapshot, authorized } = useAdminData();
  const [localServices, setLocalServices] = useState({ checked: false, health: null, signal: null });
  useEffect(() => {
    if (!authorized) return undefined;
    let active = true;
    const refresh = async () => {
      const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
      const results = await Promise.allSettled([
        fetch(`${base}/api/system/health`, { cache: 'no-store' }).then(async (response) => { if (!response.ok) throw new Error(`API returned ${response.status}`); return response.json(); }),
        fetch(`${base}/api/traffic/road-states`, { cache: 'no-store', headers: portalAdminHeaders() }).then(async (response) => { if (!response.ok) throw new Error(`Traffic broker returned ${response.status}`); return response.json(); }),
      ]);
      if (active) setLocalServices({ checked: true, health: results[0].status === 'fulfilled' ? results[0].value : null, signal: results[1].status === 'fulfilled' ? results[1].value : null });
    };
    refresh();
    const timer = window.setInterval(refresh, 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, [authorized]);
  const db = snapshot.database || blank.database;
  const ai = snapshot.ai || blank.ai;
  const cameras = snapshot.cameras || [];
  const lastDetection = (db.detections || [])[0];
  const rows = [];
  rows.push({ component: 'Website → Google Sheet (Apps Script)', state: snapshot.mode === 'live' ? 'ONLINE' : snapshot.mode === 'nourl' ? 'ERROR' : 'OFFLINE', detail: snapshot.mode === 'live' ? `Last sync ${ago(snapshot.syncedAt)}` : snapshot.error || 'Not reachable' });
  cameras.forEach((item) => {
    const config = item.camera || {};
    const camera = `${config.name || config.id || 'Camera'}${config.hw ? `: ${config.hw}` : ''}`;
    rows.push({ component: camera, state: item.state?.toUpperCase() || 'WARNING', detail: item.hb ? `Last heartbeat ${ago(item.hb.last_seen)}` : 'No heartbeat yet; start the unified camera bridge on the selected camera.' });
    const streamState = snapshot.streamOK?.[config.slot];
    rows.push({ component: `${config.name || config.id || 'Camera'} video stream`, state: !item.url ? 'NOT INTEGRATED' : streamState === false ? 'OFFLINE' : streamState === true ? 'ONLINE' : 'WARNING', detail: item.url || 'No stream address configured' });
  });
  rows.push({ component: 'AI processing (saved detections)', state: lastDetection ? Date.now() - new Date(lastDetection.timestamp).getTime() < 300_000 ? 'ONLINE' : 'WARNING' : 'WARNING', detail: lastDetection ? `Last detection ${ago(lastDetection.timestamp)}` : 'No detections saved yet' });
  const host = localServices.health?.host;
  rows.push({ component: 'Raspberry Pi 5 host', state: !localServices.checked ? 'CHECKING' : !host ? 'OFFLINE' : host.is_raspberry_pi_5 ? 'ONLINE' : host.is_raspberry_pi ? 'OTHER PI' : 'OTHER HOST', detail: host ? `${host.model} · ${host.hostname} (${host.system}/${host.machine})` : 'The FastAPI host has not reported its hardware.' });
  const signal = localServices.signal;
  const roadStates = signal?.traffic_states || {};
  const roadStateText = Object.entries(roadStates).map(([road, state]) => `${road.replaceAll('_', ' ')}: ${state}`).join(' · ');
  rows.push({ component: 'Jacob road signal broker', state: !localServices.checked ? 'CHECKING' : signal?.ok ? signal.gpio_enabled ? 'ONLINE' : 'SOFTWARE MODE' : 'OFFLINE', detail: signal?.ok ? `${roadStateText || 'No road states reported'} · GPIO ${signal.gpio_enabled ? 'enabled' : 'disabled for software testing'}` : 'The Jacob traffic broker is not reachable through FastAPI.' });
  if (ai.reach !== 'online') {
    rows.push({ component: 'AI integration service (FastAPI)', state: ai.reach === 'unknown' ? 'WARNING' : 'OFFLINE', detail: ai.error || 'AI service is not reachable' });
    rows.push({ component: 'Leanbot AI engine', state: 'WARNING', detail: 'Unknown: the AI service is not reachable.' });
    rows.push({ component: 'Pedestrian AI engine', state: 'WARNING', detail: 'Unknown: the AI service is not reachable.' });
  } else {
    rows.push({ component: 'AI integration service (FastAPI)', state: 'ONLINE', detail: `Reachable; checked ${ago(ai.at)}` });
    rows.push({ component: 'Unified AI pipeline (best.pt)', state: ai.state?.online ? 'ONLINE' : 'OFFLINE', detail: `Model ${ai.state?.model_loaded ? 'loaded' : 'not loaded'} · camera ${ai.state?.camera_connected ? 'connected' : 'disconnected'} · inference ${ai.state?.inference_running ? 'running' : 'stopped'}` });
    const statusLabel = { ok: 'ONLINE', degraded: 'WARNING', error: 'ERROR', stopped: 'WARNING', offline: 'OFFLINE', never_connected: 'NOT INTEGRATED' };
    for (const key of ['leanbot', 'pedestrian']) {
      const engine = (ai.engines || []).find((entry) => entry.engine === key);
      const instance = engine?.instances?.[0] || {};
      const label = engine?.status || 'never_connected';
      rows.push({ component: `${key === 'leanbot' ? 'Leanbot' : 'Pedestrian'} AI engine`, state: statusLabel[label] || 'WARNING', detail: label === 'never_connected' ? 'No heartbeat received yet' : `Last heartbeat ${ago(engine?.last_seen)}${instance.model ? ` · model ${instance.model}` : ''}${instance.error ? ` · ${instance.error}` : ''}` });
    }
  }
  let hasToken = false;
  try { hasToken = !!sessionStorage.getItem('veritas.portal.token'); } catch {}
  rows.push({ component: 'Admin protection', state: hasToken ? 'ONLINE' : 'WARNING', detail: hasToken ? 'Administrator session token is present.' : 'No administrator session token is present.' });
  const warnings = rows.filter((row) => /WARNING|ERROR|OFFLINE/.test(row.state));
  if (!authorized) return <AccessPending title="System Health" />;
  return <div className="pg"><h1>System Health</h1><p className="sub">Connection checks from the existing services. Anything that cannot be measured is marked not integrated.</p><AIBanner snapshot={snapshot} />
    <section className="panel"><div className="tw"><table><thead><tr><th>Component</th><th>State</th><th>Detail</th></tr></thead><tbody>{rows.map((row) => <tr key={row.component}><td>{row.component}</td><td>{pill(row.state)}</td><td className="mut">{row.detail}</td></tr>)}</tbody></table></div></section>
    <section className="panel"><h2>Warnings</h2>{warnings.length ? warnings.map((row) => <p key={row.component}>{pill(row.state)} {row.component}: <span className="mut">{row.detail}</span></p>) : <span className="mut">None.</span>}</section>
  </div>;
}

export function AdminSignalStatusPage() {
  const { authorized } = useAdminData();
  const [controller, setController] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const signalQueue = useRef(Promise.resolve());
  const signalQueueCount = useRef(0);
  const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

  useEffect(() => {
    if (!authorized) return undefined;
    let active = true;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch(`${base}/api/traffic/road-states`, { cache: 'no-store', headers: portalAdminHeaders() });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.detail || data.error || `Controller returned HTTP ${response.status}`);
        if (active) { setController(data); setError(''); }
      } catch (err) {
        if (active) { setController(null); setError(err.message || 'Traffic broker is unavailable.'); }
      } finally { busy = false; }
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [authorized, base, refreshKey]);

  const updateState = async (checker, state) => {
    if (!checker || !controller) return;
    signalQueueCount.current += 1;
    setPending(checker.id);
    setNotice('');
    setError('');
    const send = async () => {
      const response = await fetch(`${base}/api/traffic-state`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...portalAdminHeaders() },
        body: JSON.stringify({ checker_id: checker.id, state }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.detail || result.error || `Controller returned HTTP ${response.status}`);
      setNotice(`${checker.label} set to ${result.traffic_state}.`);
    };
    const request = signalQueue.current.catch(() => {}).then(send);
    signalQueue.current = request.catch(() => {});
    try { await request; }
    catch (err) { setError(err.message || 'The controller rejected the change.'); }
    finally {
      signalQueueCount.current = Math.max(0, signalQueueCount.current - 1);
      if (!signalQueueCount.current) { setPending(''); setRefreshKey(value => value + 1); }
    }
  };

  if (!authorized) return <AccessPending title="Smart Traffic Signals" />;
  const checkers = Array.isArray(controller?.traffic_checkers) ? controller.traffic_checkers : [];
  const states = controller?.traffic_states || {};
  const gpio = controller?.gpio_enabled === true;
  return <div className="pg jacob-signal-page">
    <div className="jacob-signal-heading"><div><h1>Smart Traffic Signals</h1><p className="sub">Jacob’s road signal controls · one intersection · live broker and GPIO state</p></div>{pill(controller ? (gpio ? 'GPIO CONNECTED' : 'SOFTWARE MODE') : 'BROKER OFFLINE', controller ? (gpio ? 'g' : 'o') : 'r')}</div>
    {error && <div className="banner" role="alert"><b>Signal controls unavailable.</b> {error}</div>}
    {notice && <div className="banner jacob-signal-notice" role="status">{notice}</div>}
    {controller && !gpio && <div className="banner jacob-signal-software-note"><b>GPIO output is disabled.</b> These states are held by the running broker; no physical lamps are being driven. Raspberry Pi startup enables the configured GPIO outputs.</div>}
    <section className="panel jacob-signal-overview">
      <div className="jacob-signal-overview-head"><div><span className="jacob-signal-eyebrow">INTERSECTION</span><h2>{controller?.intersection_zone || 'Waiting for broker'}</h2><p className="mut">Three road checkers · independent RED/GREEN outputs · state comes from the broker.</p></div>{pill(controller ? 'LIVE BROKER DATA' : 'WAITING FOR BROKER', controller ? 'g' : 'n')}</div>
      {checkers.length ? <div className="jacob-signal-grid">{checkers.map(checker => {
        const state = states[checker.id] || 'UNKNOWN';
        const pins = Array.isArray(checker.gpio_pins) ? checker.gpio_pins : [];
        return <article className="jacob-road-card" key={checker.id}>
          <div className="jacob-road-card-head"><div><h3>{checker.label}</h3><p>{(checker.approach_zones || []).join(' + ')}</p></div><span className={`jacob-road-state is-${state.toLowerCase()}`}>{state}</span></div>
          <div className="jacob-road-lamps" aria-label={`${checker.label} current signal`} role="img"><i className={state === 'RED' ? 'is-lit red' : 'red'} /><i className={state === 'GREEN' ? 'is-lit green' : 'green'} /></div>
          <p className="jacob-road-hardware">LED A / LED B: {state === 'RED' ? '10' : state === 'GREEN' ? '01' : '–'} <span>· BCM GPIO {pins.join(' / ') || 'not reported'}</span></p>
          <div className="jacob-road-actions" role="group" aria-label={`${checker.label} signal controls`}>
            {['RED', 'GREEN'].map(next => <button type="button" key={next} className={`jacob-road-button ${next.toLowerCase()}${state === next ? ' active' : ''}`} disabled={!controller} aria-pressed={state === next} onClick={() => updateState(checker, next)}><i />{pending === checker.id ? `Queue ${next}` : next}</button>)}
          </div>
        </article>;
      })}</div> : <p className="mut">No checker configuration has arrived from the broker.</p>}
    </section>
    <section className="panel jacob-signal-runtime"><div><h2>Controller connection</h2><p className="mut">{controller ? `FastAPI broker responding · ${gpio ? 'six GPIO outputs enabled' : 'GPIO disabled for this computer'}` : 'Waiting for local FastAPI and broker services.'}</p></div>{pill(controller ? 'CONNECTED' : 'OFFLINE', controller ? 'g' : 'r')}</section>
  </div>;
}

export function AdminPedestrianSafetyPage() {
  const { snapshot, authorized } = useAdminData();
  const ai = snapshot.ai || blank.ai;
  const rawData = ai.state?.pedestrian || { supported: false, count: 0, detections: [] };
  const data = { ...rawData, detections: (rawData.detections || []).filter((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN') };
  data.count = data.detections.length;
  const camera = (snapshot.cameras || []).find((item) => String(item.camera?.id).toUpperCase() === 'TOPDOWN');
  const topdown = ai.state?.cameras?.find((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN');
  const tracks = (snapshot.pedestrianTracks || []).filter((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN');
  const events = (ai.events || []).filter((item) => item.engine === 'pedestrian' && String(item.camera_id).toUpperCase() === 'TOPDOWN');
  const points = (snapshot.pedestrianHistory || []).filter((item) => Date.now() - item.t <= 5 * 60_000);
  const live = ai.reach === 'online' && !!topdown?.online && !!topdown?.camera_connected && !!topdown?.inference_running;
  if (!authorized) return <AccessPending title="Pedestrian Safety" />;
  return <div className="pg"><h1>Pedestrian Safety</h1><p className="sub">Pedestrian monitoring uses the TOPDOWN camera with the unified AI model (best.pt). FOOT is reserved for plate and vehicle identity matching.</p>
    <AIBanner snapshot={snapshot} />
    <section className="panel"><div className="top"><h2>TOPDOWN pedestrian AI status</h2>{pill(ai.reach === 'unknown' ? 'CHECKING' : ai.reach !== 'online' ? 'AI SERVICE OFFLINE' : !live ? 'TOPDOWN OFFLINE' : data.supported ? 'AVAILABLE' : 'NOT AVAILABLE')}</div>
      {!live ? <p className="mut">{ai.reach === 'unknown' ? 'Contacting the AI service…' : ai.reach !== 'online' ? ai.error || 'The AI service is not reporting.' : 'TOPDOWN is not connected and running inference. FOOT is not used for pedestrian detection.'}</p> : !data.supported ? <p className="mut">The TOPDOWN model does not report a pedestrian class. No pedestrian results are available.</p> : <div className="cards"><div className="card"><small>Pedestrians in view</small><strong>{data.count ?? 0}</strong><em>TOPDOWN current count</em></div><div className="card"><small>Pedestrian events stored</small><strong>{ai.counts?.pedestrian_topdown_total ?? '–'}</strong><em>TOPDOWN only</em></div><div className="card"><small>Tracks on TOPDOWN</small><strong>{tracks.filter((item) => item.live).length}</strong><em>Tracked in this dashboard session</em></div><div className="card"><small>Average confidence</small><strong>{tracks.filter((item) => item.live).length ? `${Math.round(tracks.filter((item) => item.live).reduce((sum, item) => sum + Number(item.conf || 0), 0) / tracks.filter((item) => item.live).length * 100)}%` : '–'}</strong><em>Active TOPDOWN tracks</em></div></div>}
      {live && <p className="mut fnote">Camera TOPDOWN · model {data.model || '–'}{topdown?.fps == null ? '' : ` · ${topdown.fps} AI runs/s`}{topdown?.inference_ms == null ? '' : ` · ${topdown.inference_ms} ms/inference`}</p>}
    </section>
    <div className="two">
      <section className="panel"><h2>TOPDOWN camera · live feed</h2><div className="cam" style={{ minHeight: 180, display: 'grid', placeItems: 'center', overflow: 'hidden' }}>{camera?.stream && camera.url ? <img src={camera.url} alt="TOPDOWN camera live feed" style={{ width: '100%', height: 'auto' }} /> : <p className="mut">{camera?.hb ? `TOPDOWN stream unavailable. Last heartbeat ${ago(camera.hb.last_seen)}.` : 'TOPDOWN is offline. It has not sent a heartbeat.'}</p>}</div><p className="mut fnote">Pedestrian detection uses TOPDOWN only. FOOT remains the plate and vehicle identity camera.</p></section>
      <section className="panel"><h2>Pedestrians in view · TOPDOWN · last 5 minutes</h2>{live && points.length >= 2 ? <div className="ar-columns">{points.filter((_, index) => index % Math.max(1, Math.ceil(points.length / 12)) === 0).map((point, index) => <div key={`${point.t}-${index}`} title={`${point.n == null ? 'AI not reporting' : `${point.n} pedestrians`} · ${ago(point.t)}`}><b>{point.n ?? '–'}</b><i style={{ height: `${point.n == null ? 0 : Math.max(4, Math.min(100, point.n / Math.max(1, ...points.map((item) => item.n || 0)) * 100))}%` }} /><span>{Math.round((Date.now() - point.t) / 60_000)}m</span></div>)}</div> : <p className="mut">Collecting samples while TOPDOWN is connected.</p>}<p className="mut fnote">Samples are collected only while this dashboard session is open.</p></section>
    </div>
    <section className="panel"><h2>Current pedestrian detections</h2>{live && data.supported && data.detections?.length ? <div className="tw"><table><thead><tr><th>Label</th><th>Confidence</th><th>Track ID</th><th>Box</th><th>Camera</th><th>Seen</th></tr></thead><tbody>{data.detections.map((item, index) => <tr key={`${item.camera_id}-${item.track_id ?? index}`}><td>{item.label || 'Pedestrian'}</td><td>{Number.isFinite(Number(item.confidence)) ? `${Math.round(item.confidence * 100)}%` : '–'}</td><td>{item.track_id ?? '–'}</td><td>{Array.isArray(item.box) ? item.box.map(Math.round).join(', ') : '–'}</td><td>{item.camera_id || '–'}</td><td>{item.timestamp ? ago(item.timestamp) : 'Now'}</td></tr>)}</tbody></table></div> : <p className="mut">{live && data.supported ? 'No pedestrians detected right now.' : 'No live detections are available.'}</p>}</section>
    <section className="panel"><h2>Tracked pedestrians</h2>{tracks.length ? <div className="tw"><table><thead><tr><th>Track ID</th><th>Confidence</th><th>Box</th><th>State</th><th>Duration</th><th>Last seen</th></tr></thead><tbody>{tracks.slice().sort((a, b) => b.last - a.last).slice(0, 40).map((item) => <tr key={`${item.camera_id}-${item.track_id}`}><td>{item.track_id == null ? 'Untracked' : `P-${String(item.track_id).padStart(3, '0')}`}</td><td>{Number.isFinite(Number(item.conf)) ? `${Math.round(item.conf * 100)}%` : '–'}</td><td>{Array.isArray(item.box) ? item.box.map(Math.round).join(', ') : '–'}</td><td>{item.live ? pill('Tracking') : 'Left view'}</td><td>{Number.isFinite(item.first) && Number.isFinite(item.last) ? `${Math.max(0, Math.round((item.last - item.first) / 1000))} s` : '–'}</td><td>{ago(item.last)}</td></tr>)}</tbody></table></div> : <p className="mut">No pedestrian tracks have been collected in this dashboard session.</p>}</section>
    <section className="panel"><h2>Crosswalk and signal safety</h2><div className="chain"><div><b>Crosswalk status</b>{pill('NOT CONNECTED')}<span className="mut">No calibrated crosswalk zone is configured.</span></div><div><b>Traffic signal state</b>{pill('NOT CONNECTED')}<span className="mut">No signal controller feed is available.</span></div><div><b>Crossing extension</b>{pill('NOT ACTIVE')}<span className="mut">No timing control is connected. Nothing is extended.</span></div></div></section>
    <section className="panel"><h2>TOPDOWN pedestrian events</h2>{events.length ? <div className="tw"><table><thead><tr><th>Event</th><th>When</th><th>Camera</th><th>Track</th><th>Zone / rule</th></tr></thead><tbody>{events.map((event, index) => <tr key={event.event_id || `${event.timestamp}-${index}`}><td>{String(event.event_type || 'EVENT').replaceAll('_', ' ')}</td><td>{event.timestamp ? new Date(event.timestamp).toLocaleString() : '–'}</td><td>{event.camera_id || '–'}</td><td>{event.track_id ?? '–'}</td><td>{[event.zone_id && `Zone ${event.zone_id}`, event.payload?.rule_id && `Rule ${event.payload.rule_id}`].filter(Boolean).join(' · ') || '–'}</td></tr>)}</tbody></table></div> : <p className="mut">{live ? 'No TOPDOWN pedestrian events returned by the backend.' : 'No TOPDOWN event data while the AI service is offline.'}</p>}{events.length >= 100 && <p className="mut fnote">Showing the latest 100 TOPDOWN pedestrian events returned by the backend.</p>}</section>
  </div>;
}
