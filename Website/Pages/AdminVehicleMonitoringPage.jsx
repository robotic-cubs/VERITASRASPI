import React, { useEffect, useMemo, useState } from 'react';
import '../Styles/admin-vehicle-monitoring.css';

const blank = { mode: 'connecting', error: '', syncedAt: 0, database: { vehicles: [], detections: [], violations: [] }, ai: { reach: 'unknown', error: '', state: null, counts: null, events: [], engines: [] } };
const normalize = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const pill = (label, tone) => <span className={`b b-${tone}`}>{label}</span>;
const when = (value) => {
  if (!value) return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
};
const ago = (value) => {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return 'never';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
};
const confidence = (value) => value == null || value === '' ? '–' : `${Math.round(Number(value) * 100)}%`;
const tone = (status) => status === 'ok' ? 'g' : status === 'degraded' ? 'o' : status === 'error' || status === 'offline' ? 'r' : 'n';
const evidenceSource = (value) => {
  if (!value) return '';
  try { return new URL(String(value), `${String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')}/`).href; }
  catch { return ''; }
};

function PlateEvidence({ detection }) {
  const [failed, setFailed] = useState(false);
  const src = evidenceSource(detection.evidence_url);
  return <div className="vmon-plate-evidence">
    {src && !failed ? <img src={src} alt="Cropped license plate evidence" loading="lazy" onError={() => setFailed(true)} /> : <div className="vmon-no-plate"><span aria-hidden="true">▧</span><small>No plate image available</small></div>}
  </div>;
}

export default function AdminVehicleMonitoringPage() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || blank);
  const [authorized, setAuthorized] = useState(false);
  const [query, setQuery] = useState('');
  const [registration, setRegistration] = useState('all');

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

  const db = snapshot.database || blank.database;
  const detections = db.detections || [];
  const vehicles = db.vehicles || [];
  const violations = db.violations || [];
  const ai = snapshot.ai || blank.ai;
  const liveAI = ai.reach === 'online' && ai.state?.online === true;
  const aiLabel = ai.reach === 'unknown' ? 'CHECKING AI SERVICE' : ai.reach !== 'online' ? 'AI SERVICE OFFLINE' : liveAI ? 'UNIFIED AI ONLINE' : 'UNIFIED AI OFFLINE';
  const aiTone = ai.reach === 'unknown' ? 'b-n' : liveAI ? 'b-g' : 'b-r';
  const registeredPlates = useMemo(() => new Set(vehicles.map((vehicle) => normalize(vehicle.plate_number))), [vehicles]);
  const readPlates = detections.filter((item) => item.plate_text_source && item.plate_text_source !== 'none').length;
  const evidence = violations.filter((item) => item.evidence_url).length;
  const tracked = detections.some((item) => item.track_id !== '' && item.track_id != null);
  const pipeline = [
    ['Camera detects vehicle', detections.length ? `Working · ${detections.length} saved` : 'No data yet', detections.length ? 'g' : 'n'],
    ['AI tracks it', tracked ? 'Working · tracked records saved' : 'No track IDs saved', tracked ? 'g' : 'n'],
    ['Plate OCR', readPlates ? `Working · ${readPlates} reads` : 'No text read yet', readPlates ? 'g' : 'o'],
    ['Registration check (Sheet)', vehicles.length ? `Working · ${vehicles.length} vehicles` : 'No vehicles registered', vehicles.length ? 'g' : 'o'],
    ['Detect violation candidates', violations.length ? `Working · ${violations.length} records` : 'Waiting for a candidate', violations.length ? 'g' : 'o'],
    ['Capture plate evidence', evidence ? `Working · ${evidence} attached` : 'Waiting for plate crops', evidence ? 'g' : 'o'],
    ['Create violation record', 'Supported', 'g'],
    ['Admin match, confirm or reject', 'Supported', 'g'],
  ];
  const filtered = useMemo(() => detections.filter((item) => {
    const plate = normalize(item.plate_number);
    const status = !plate ? 'unread' : registeredPlates.has(plate) ? 'registered' : 'unregistered';
    return (registration === 'all' || status === registration) && (!normalize(query) || plate.includes(normalize(query)));
  }).slice(0, 100), [detections, registeredPlates, query, registration]);
  const leanbotEngine = (ai.engines || []).find((engine) => engine.engine === 'leanbot');
  const engineInstance = leanbotEngine?.instances?.[0] || {};
  const leanbot = ai.state?.leanbot;

  if (!authorized) return <div className="pg"><section className="panel"><h1>Vehicle Monitoring</h1><p className="mut">Verifying your administrator session…</p></section></div>;

  return <div className="pg">
    <div className="top"><div><h1>Vehicle Monitoring</h1><p className="sub">Module 1: how a camera detection becomes a violation record.</p></div>{pill(aiLabel, aiTone)}</div>
    {snapshot.mode !== 'live' && <div className="banner" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}><b>{snapshot.mode === 'nourl' ? 'No backend URL.' : snapshot.mode === 'connecting' ? 'Connecting to the Google Sheet…' : 'Google Sheet unreachable.'}</b> {snapshot.error || ''}</div>}
    <section className="panel"><h2>Leanbot AI engine {pill(String(leanbotEngine?.status || 'unknown').replaceAll('_', ' ').toUpperCase(), tone(leanbotEngine?.status))}</h2>{!liveAI ? <p className="mut">{ai.error || (ai.reach === 'unknown' ? 'Contacting the AI service…' : 'The AI service is not reporting. No current detections are shown as live.')}</p> : <><div className="kv" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))' }}><div><small>Last heartbeat</small><span>{leanbotEngine?.last_seen ? ago(leanbotEngine.last_seen) : 'never'}</span></div><div><small>Model</small><span>{engineInstance.model || 'not reported'}</span></div><div><small>Frame rate</small><span>{engineInstance.fps == null ? 'not reported' : `${engineInstance.fps} fps`}</span></div><div><small>Last frame</small><span>{engineInstance.last_frame_at ? ago(engineInstance.last_frame_at) : 'not reported'}</span></div></div>
      {leanbot?.supported ? <><h2>Live Leanbot detections {pill(`${leanbot.count || 0} in view`, leanbot.count ? 'b-g' : 'b-n')}</h2><div className="kv" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))' }}><div><small>Model</small><span>{ai.state?.model || '–'}</span></div><div><small>Camera</small><span>{ai.state?.camera_connected ? 'Connected' : 'Disconnected'}</span></div><div><small>Inference</small><span>{ai.state?.inference_running ? 'Running' : 'Stopped'}</span></div><div><small>AI runs</small><span>{ai.state?.fps == null ? '–' : `${ai.state.fps}/s`}</span></div><div><small>Inference time</small><span>{ai.state?.inference_ms == null ? '–' : `${ai.state.inference_ms} ms`}</span></div></div>{leanbot.detections?.length ? <div className="tw"><table><thead><tr><th>Label</th><th>Confidence</th><th>Track ID</th><th>Box (x1, y1, x2, y2)</th><th>Camera</th><th>Seen</th></tr></thead><tbody>{leanbot.detections.map((item, index) => <tr key={`${item.camera_id}-${item.track_id ?? index}`}><td>{item.label || 'Leanbot'}</td><td>{confidence(item.confidence)}</td><td>{item.track_id ?? '–'}</td><td className="pbox">{Array.isArray(item.box) ? item.box.map(Math.round).join(', ') : '–'}</td><td>{item.camera_id || '–'}</td><td title={item.timestamp}>{item.timestamp ? ago(item.timestamp) : 'Now'}</td></tr>)}</tbody></table></div> : <p className="mut">No Leanbots in view right now.</p>}<p className="mut fnote">Model classes: {(ai.state?.classes || []).join(', ') || 'not reported'}</p></> : <div className="mut">The loaded model has no Leanbot class. Leanbot detection is unavailable; no results are simulated.</div>}</>}
    </section>
    <section className="panel"><h2>Pipeline status</h2><div className="chain">{pipeline.map(([label, result, color], index) => <div key={label}><b>{index + 1}. {label}</b>{pill(result, `b-${color}`)}</div>)}</div></section>
    <section className="panel"><h2>Detected vehicles</h2><div className="tools admin-vmon-filters"><input type="search" aria-label="Search plate" placeholder="Search plate" value={query} onChange={(event) => setQuery(event.target.value)} /><select aria-label="Filter by registration" value={registration} onChange={(event) => setRegistration(event.target.value)}><option value="all">All registrations</option><option value="registered">Registered</option><option value="unregistered">Unregistered</option><option value="unread">Unread</option></select><span className="mut">{filtered.length} shown · {detections.length} saved records</span></div>
      {filtered.length ? <div className="tw"><table><thead><tr><th>Plate evidence</th><th>Registration</th><th>Vehicle confidence</th><th>Plate confidence</th><th>Track ID</th><th>Camera</th><th>Time</th><th>Status</th></tr></thead><tbody>{filtered.map((item) => { const plate = normalize(item.plate_number); const status = !plate ? 'unread' : registeredPlates.has(plate) ? 'registered' : 'unregistered'; const state = item.status === 'resolved' ? ['Resolved', 'b-g'] : item.status === 'dismissed' ? ['Dismissed', 'b-n'] : ['Open', 'b-n']; return <tr key={item.detection_id}><td><PlateEvidence detection={item} /></td><td>{pill(status === 'registered' ? 'Registered' : status === 'unregistered' ? 'Unregistered' : 'Plate unread', status === 'registered' ? 'b-g' : status === 'unregistered' ? 'b-r' : 'b-n')}</td><td>{confidence(item.leanbot_confidence)}</td><td>{confidence(item.plate_confidence)}</td><td>{item.track_id == null || item.track_id === '' ? '–' : item.track_id}</td><td>{item.camera_id || '–'}</td><td>{when(item.timestamp)}</td><td>{pill(state[0], state[1])}</td></tr>; })}</tbody></table></div> : <div className="mut" style={{ padding: '8px 0' }}>{detections.length ? 'No matching detections.' : 'No detections saved yet.'}</div>}
      {detections.length > filtered.length && <div className="mut fnote">Showing the first {filtered.length} matching saved detections. The Google Sheet response contains up to 500 latest records.</div>}
    </section>
    <p className="mut fnote">Detection candidates and cropped plate evidence are retained for review. An administrator must match the exact plate, then confirm or reject the violation in Violation Management.</p>
  </div>;
}
