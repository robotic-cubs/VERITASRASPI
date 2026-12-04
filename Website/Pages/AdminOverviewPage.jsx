import React, { useEffect, useMemo, useState } from 'react';
import RelayCameraFeed from '../Components/RelayCameraFeed.jsx';
import { supabaseAuth } from '../Functions/supabaseAuth.js';

const blank = { mode: 'connecting', error: '', syncedAt: 0, database: { vehicles: [], detections: [], violations: [], cameras: [] }, cameras: [], ai: { reach: 'unknown', state: null, counts: null, events: [] } };
const normalizePlate = (plate = '') => String(plate).toUpperCase().replace(/[^A-Z0-9]/g, '');
const formatWhen = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const ago = (value) => {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return 'never';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
};
const pill = (label, state) => <span className={`b ${String(state).startsWith('b-') ? state : `b-${state}`}`}>{label}</span>;

export default function AdminOverviewPage() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || blank);
  const [authorized, setAuthorized] = useState(false);
  const [authError, setAuthError] = useState('');
  const [activityFilter, setActivityFilter] = useState('all');
  const [clock, setClock] = useState(() => new Date());
  const [relayLive, setRelayLive] = useState({});
  const [cameraDetections, setCameraDetections] = useState([]);
  const [manualRegistration, setManualRegistration] = useState({});
  const [deleting, setDeleting] = useState({});
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    let active = true;
    const receive = (event) => {
      if (!active || !event.detail) return;
      const next = event.detail;
      setSnapshot((previous) => ({
        ...previous,
        ...next,
        database: next.database ? { ...previous.database, ...next.database } : previous.database,
        ai: next.ai ? { ...previous.ai, ...next.ai } : previous.ai,
      }));
    };
    const timer = setInterval(() => setClock(new Date()), 1000);
    window.addEventListener('veritas-admin-overview-update', receive);
    if (window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__) setSnapshot(window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__());
    (async () => {
      try {
        // Login already establishes a Supabase session. Check the same profile
        // role here instead of making a second Edge Function overview request;
        // the dashboard data itself is loaded independently by the runtime.
        if (supabaseAuth.isPortalEnabled()) await supabaseAuth.requireAdmin();
        else await window.V.api('admin/overview', {}, { noRedirect: true });
        if (active) setAuthorized(true);
      } catch (cause) {
        if (!active) return;
        setAuthError(cause.message || 'Could not verify administrator access.');
        if (!supabaseAuth.isPortalEnabled() && (cause.code === 'auth' || cause.code === 'forbidden')) {
          try { sessionStorage.removeItem('veritas.portal.token'); } catch {}
          const reason = cause.code === 'forbidden' ? 'denied=1' : 'expired=1';
          location.replace(`/portal.html?page=admin-login&${reason}&to=admin`);
        }
      }
    })();
    return () => { active = false; clearInterval(timer); window.removeEventListener('veritas-admin-overview-update', receive); };
  }, []);

  useEffect(() => {
    let active = true;
    let request;
    const refresh = async () => {
      request?.abort();
      request = new AbortController();
      try {
        const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
        const response = await fetch(`${base}/api/detections`, { signal: request.signal });
        if (!response.ok) throw new Error(`Camera records returned HTTP ${response.status}`);
        const rows = await response.json();
        if (active && Array.isArray(rows)) setCameraDetections(rows);
      } catch (error) {
        if (error.name !== 'AbortError') console.info('Camera detection history is not available yet.');
      }
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { active = false; clearInterval(timer); request?.abort(); };
  }, []);

  const db = snapshot.database || blank.database;
  const vehicles = db.vehicles || [];
  const detections = useMemo(() => {
    const merged = new Map();
    [...(db.detections || []), ...cameraDetections].forEach((item) => {
      const time = new Date(item.timestamp).getTime();
      const trackKey = item.track_id != null && item.track_id !== '' && Number.isFinite(time)
        ? `${item.camera_id || ''}|${item.track_id}|${Math.floor(time / 30_000)}`
        : `${item.camera_id || ''}|${item.detection_id || `${time}|${item.plate_number || ''}`}`;
      const previous = merged.get(trackKey);
      merged.set(trackKey, previous ? {
        ...previous,
        ...item,
        detection_id: previous.detection_id || item.detection_id,
        _sourceIds: [...new Set([...(previous._sourceIds || [previous.detection_id].filter(Boolean)), ...(item._sourceIds || [item.detection_id].filter(Boolean))])],
        plate_number: String(item.plate_number || '').trim() ? item.plate_number : previous.plate_number || '',
        evidence_url: item.evidence_url || previous.evidence_url || '',
        plate_confidence: item.plate_confidence ?? previous.plate_confidence,
        timestamp: Math.max(new Date(previous.timestamp).getTime() || 0, time || 0) || item.timestamp,
      } : { ...item, _sourceIds: [item.detection_id].filter(Boolean) });
    });
    return [...merged.values()];
  }, [db.detections, cameraDetections]);
  const violations = db.violations || [];
  const cameraStates = snapshot.cameras || [];
  const registered = useMemo(() => new Set(vehicles.map((vehicle) => normalizePlate(vehicle.plate_number))), [vehicles]);
  const registrationCounts = detections.reduce((counts, detection) => {
    const plate = normalizePlate(detection.plate_number);
    counts[!plate ? 'unread' : registered.has(plate) ? 'registered' : 'unregistered'] += 1;
    return counts;
  }, { registered: 0, unregistered: 0, unread: 0 });
  const statusCounts = violations.reduce((counts, item) => {
    const status = String(item.review_status || '').toLowerCase();
    if (status in counts) counts[status] += 1;
    return counts;
  }, { pending: 0, confirmed: 0, rejected: 0 });
  const today = new Date().toLocaleDateString();
  const todaysDetections = detections.filter((item) => new Date(item.timestamp).toLocaleDateString() === today).length;
  const todaysViolations = violations.filter((item) => new Date(`${item.date}T${item.time || '00:00:00'}Z`).toLocaleDateString() === today).length;
  const onlineCameras = cameraStates.filter((item) => item.state === 'Online').length;
  const serviceUp = snapshot.ai?.reach === 'online' && snapshot.ai?.state?.online === true;
  const pedestrianRaw = snapshot.ai?.state?.pedestrian;
  const pedestrianDetections = (pedestrianRaw?.detections || []).filter((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN');
  const pedestrian = pedestrianRaw ? { ...pedestrianRaw, detections: pedestrianDetections, count: pedestrianDetections.length } : null;
  const topdownCamera = snapshot.ai?.state?.cameras?.find((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN');
  const topdownPedestrianLive = !!topdownCamera?.online && !!topdownCamera?.camera_connected && !!topdownCamera?.inference_running;
  const aiState = snapshot.ai?.state;
  const aiStateFresh = serviceUp && Number.isFinite(Number(snapshot.ai?.at)) && Date.now() - Number(snapshot.ai.at) < 10_000;
  const liveDetections = aiStateFresh ? ['leanbot', 'plate', 'pedestrian'].flatMap((category) => (aiState?.[category]?.detections || []).filter((item) => category !== 'pedestrian' || String(item.camera_id).toUpperCase() === 'TOPDOWN')) : [];
  const liveEvidenceByTrack = useMemo(() => new Map(['leanbot', 'pedestrian', 'plate'].flatMap((category) =>
    (aiState?.[category]?.detections || []).filter((item) => item.evidence_url && item.track_id != null)
      .map((item) => [`${item.camera_id}:${item.track_id}`, item.evidence_url]))), [aiState]);
  const cameraOverall = snapshot.mode !== 'live' ? ['OFFLINE', 'r'] : onlineCameras === cameraStates.length && cameraStates.length ? ['ONLINE', 'g'] : ['WARNING', 'o'];

  const activity = useMemo(() => {
    const grouped = new Map();
    detections.forEach((detection) => {
      const time = new Date(detection.timestamp).getTime();
      if (!Number.isFinite(time)) return;
      const plate = String(detection.plate_number || '').trim();
      const key = plate ? `d|${new Date(time).toLocaleDateString()}|${plate}|${detection.camera_id}` : `d|${detection.detection_id || time}`;
      const old = grouped.get(key);
      if (old) {
        old.count += 1; old.latest = Math.max(old.latest, time); old.first = Math.min(old.first, time);
        old.sourceIds = [...new Set([...old.sourceIds, ...(detection._sourceIds || [detection.detection_id].filter(Boolean)).map(String)])];
        if (time >= old.timestamp) { old.timestamp = time; old.evidenceUrl = detection.evidence_url || liveEvidenceByTrack.get(`${detection.camera_id}:${detection.track_id}`) || ''; old.plateValid = !!plate && registered.has(normalizePlate(plate)); }
      } else grouped.set(key, { key, type: 'detection', title: 'Vehicle detected', plate, timestamp: time, first: time, latest: time, count: 1, sourceIds: (detection._sourceIds || [detection.detection_id].filter(Boolean)).map(String), important: false, evidenceUrl: detection.evidence_url || liveEvidenceByTrack.get(`${detection.camera_id}:${detection.track_id}`) || '', plateValid: !!plate && registered.has(normalizePlate(plate)) });
    });
    return [...grouped.values()].sort((a, b) => b.timestamp - a.timestamp);
  }, [detections, registered, liveEvidenceByTrack]);
  const visibleActivity = activity.filter((item) => activityFilter === 'all' || (activityFilter === 'important' ? item.important : !item.important)).slice(0, 150);
  const activityCounts = { all: activity.length, important: activity.filter((item) => item.important).length, detection: activity.filter((item) => !item.important).length };

  const go = (hash) => {
    if (window.__VERITAS_ADMIN_NAVIGATE__) window.__VERITAS_ADMIN_NAVIGATE__(hash);
    else location.hash = hash;
  };
  const deleteActivity = async (item) => {
    if (item.plate || !item.sourceIds?.length) return;
    setDeleteError('');
    setDeleting((current) => ({ ...current, [item.key]: true }));
    try {
      if (typeof window.__VERITAS_ADMIN_DELETE_DETECTION__ !== 'function') throw new Error('Delete service is unavailable.');
      const deleted = await window.__VERITAS_ADMIN_DELETE_DETECTION__(item.sourceIds);
      if (deleted === false) return;
      setCameraDetections((rows) => rows.filter((row) => !item.sourceIds.includes(String(row.detection_id))));
      setSnapshot((current) => ({ ...current, database: { ...current.database, detections: (current.database?.detections || []).filter((row) => !item.sourceIds.includes(String(row.detection_id))) } }));
    } catch (error) {
      setDeleteError(error.message || 'Could not delete this detection.');
    } finally { setDeleting((current) => ({ ...current, [item.key]: false })); }
  };
  const evidenceSrc = (value) => {
    if (!value) return '';
    try { return new URL(String(value), `${String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')}/`).href; }
    catch { return ''; }
  };
  if (!authorized) return <div className="pg"><section className="panel"><h1>Dashboard Overview</h1><p className="mut">{authError || 'Verifying your administrator session…'}</p></section></div>;

  return <div className="pg">
    {snapshot.mode !== 'live' && <div className="banner" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}><b>{snapshot.mode === 'nourl' ? 'No backend URL.' : snapshot.mode === 'connecting' ? 'Connecting to the Google Sheet…' : 'Google Sheet unreachable.'}</b>{snapshot.error ? ` ${snapshot.error}.` : ''} {snapshot.syncedAt ? `Showing data from the last successful sync (${ago(snapshot.syncedAt)}).` : 'No data has been loaded, so lists are empty.'}</div>}
    <div className="top"><div><h1>Dashboard Overview</h1><p className="sub">Project V.E.R.I.T.A.S.: vehicle enforcement, pedestrian safety and live signal monitoring.</p></div><div style={{ textAlign: 'right' }}><b>{clock.toLocaleTimeString()}</b><br /><span className="mut">{snapshot.syncedAt ? `Synced ${ago(snapshot.syncedAt)}` : 'Not synced'}</span></div></div>
    <div className="sbar">
      <span className="sc"><i className={`dot ${cameraOverall[1]}`} />Overall: <b>{cameraOverall[0]}</b></span>
      <span className="sc"><i className="dot" />Raspberry Pi 5: <b>Not reported</b></span>
      {cameraStates.map(({ camera, state }) => <span className="sc" key={camera.id}><i className={`dot ${{ Online: 'g', Offline: 'r', Error: 'o' }[state] || ''}`} />{camera.name}: <b>{state.toUpperCase()}</b></span>)}
      <span className="sc"><i className={`dot ${snapshot.mode === 'live' ? 'g' : 'r'}`} />Google Sheet: <b>{snapshot.mode === 'live' ? 'ONLINE' : 'OFFLINE'}</b></span>
      <span className="sc"><i className={`dot ${serviceUp ? 'g' : 'r'}`} />AI service: <b>{serviceUp ? 'ONLINE' : snapshot.ai?.reach === 'unknown' ? 'CHECKING' : 'OFFLINE'}</b></span>
    </div>
    <div className="grp">
      <section className="panel"><h2>Vehicle Monitoring</h2><div className="srow"><span className="mut">Vehicle detections saved</span><b>{detections.length}</b></div><div className="srow"><span className="mut">Registered</span><b style={{ color: 'var(--g)' }}>{registrationCounts.registered}</b></div><div className="srow"><span className="mut">Unregistered</span><b style={{ color: 'var(--r)' }}>{registrationCounts.unregistered}</b></div><div className="srow"><span className="mut">No plate text detected</span><b>{registrationCounts.unread}</b></div></section>
      <section className="panel"><h2>Violation Monitoring</h2><div className="srow"><span className="mut">Total detected</span><b>{violations.length}</b></div><div className="srow"><span className="mut">Pending review</span><b style={{ color: 'var(--o)' }}>{statusCounts.pending}</b></div><div className="srow"><span className="mut">Confirmed</span><b style={{ color: 'var(--r)' }}>{statusCounts.confirmed}</b></div><div className="srow"><span className="mut">Rejected</span><b>{statusCounts.rejected}</b></div></section>
      <section className="panel"><h2>Pedestrian Safety · TOPDOWN</h2>{serviceUp && pedestrian ? topdownPedestrianLive ? pedestrian.supported ? <><div className="srow"><span className="mut">TOPDOWN detection</span><b>{pedestrian.count ? `${pedestrian.count} in view` : 'No pedestrians in view'}</b></div><div className="srow"><span className="mut">TOPDOWN events stored</span><b>{snapshot.ai?.counts?.pedestrian_topdown_total ?? '—'}</b></div><div className="srow"><span className="mut">Crosswalk occupancy and signal</span><b className="mut">not available</b></div></> : <><div>{pill('NOT AVAILABLE', 'b-n')}</div><p className="mut">The TOPDOWN model does not report a Pedestrian class.</p></> : <><div>{pill('TOPDOWN OFFLINE', 'b-o')}</div><p className="mut">Pedestrian AI uses TOPDOWN only. FOOT is not used for pedestrian detection.</p></> : <><div>{pill(snapshot.ai?.reach === 'unknown' ? 'CHECKING' : 'AI SERVICE OFFLINE', snapshot.ai?.reach === 'unknown' ? 'b-n' : 'b-r')}</div><p className="mut">{snapshot.ai?.error || 'The AI service is not reporting.'}</p></>}</section>
    </div>
    <div className="ov"><div className="col">
      <section className="panel"><h2>Live monitoring <a className="lk" href="#live">Open Live AI Monitoring →</a></h2><div className="cams2">{cameraStates.map(({ camera, hb, on, state, url, recent }) => {
        const aiDetections = liveDetections.filter((item) => item.camera_id === camera.id && (!item.timestamp || Date.now() - new Date(item.timestamp).getTime() < 15_000));
        const hasRecentDetection = recent > 0 || aiDetections.length > 0;
        return <div key={camera.id}>
        <div className="ch"><div><b>{camera.name}</b> <span className="mut">{camera.hw}</span></div><div>{pill(relayLive[camera.slot] ? 'Online' : state, `b-${relayLive[camera.slot] ? 'g' : { Online: 'g', Offline: 'r', Error: 'o' }[state] || 'n'}`)} {pill(!on && !relayLive[camera.slot] ? 'Not detecting' : hasRecentDetection ? 'AI detections in view' : 'No recent detections', !on && !relayLive[camera.slot] ? 'b-n' : hasRecentDetection ? 'b-g' : 'b-n')}</div></div>
        <div className="cam"><RelayCameraFeed cameraId={camera.id} alt={`${camera.name} live camera feed`} onFrame={() => setRelayLive((old) => old[camera.slot] ? old : ({ ...old, [camera.slot]: true }))} onError={() => {}} />{!relayLive[camera.slot] && <div className="camera-feed-overlay" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', minHeight: 0, padding: 18, color: 'var(--mut)', textAlign: 'center', background: 'rgb(5 7 8 / 70%)', pointerEvents: 'none' }}>{hb ? `Connecting. Last heartbeat ${ago(hb.last_seen)}.` : 'Waiting for camera frames.'}</div>}</div>
      </div>})}</div></section>
      <section className="panel"><h2>Recent violations <a className="lk" href="#violations">View all violation records →</a></h2>{violations.length ? <div className="tw"><table><thead><tr><th>Plate</th><th>Violation</th><th>Date &amp; time</th><th>Intersection</th><th>Status</th><th>Action</th></tr></thead><tbody>{violations.slice(0, 6).map((item) => <tr key={item.violation_id} className="click" onClick={() => go('#violations')}><td>{item.plate_number ? <span className="plate">{item.plate_number}</span> : ''}</td><td>{item.violation_type}</td><td>{formatWhen(`${item.date}T${item.time || '00:00:00'}Z`)}</td><td>{item.location || '–'}</td><td>{pill(item.review_status || '—', `b-${String(item.review_status).toLowerCase() === 'pending' ? 'o' : String(item.review_status).toLowerCase() === 'confirmed' ? 'r' : 'n'}`)}</td><td><button onClick={(event) => { event.stopPropagation(); go('#violations'); }}>{String(item.review_status).toLowerCase() === 'pending' ? 'Review' : 'View'}</button></td></tr>)}</tbody></table></div> : <div className="mut" style={{ padding: '8px 0' }}>No violations recorded.</div>}</section>
    </div><div className="col">
      <section className="panel"><h2>Intersection cameras</h2><div className="srow"><span className="mut">Camera unit</span><b>{snapshot.mode !== 'live' ? pill('Unknown', 'b-n') : onlineCameras === cameraStates.length && cameraStates.length ? pill('Online', 'b-g') : onlineCameras ? pill('Partial', 'b-o') : pill('Offline', 'b-r')}</b></div>{cameraStates.map(({ camera, state }) => <div className="srow" key={camera.id}><span className="mut">{camera.name}</span><b>{snapshot.mode !== 'live' ? pill('Unknown', 'b-n') : pill(state, `b-${{ Online: 'g', Offline: 'r', Error: 'o' }[state] || 'n'}`)}</b></div>)}<div className="srow"><span className="mut">Signal controller</span><b><a className="lk" href="/admin.html#signals">Open live status →</a></b></div></section>
      <section className="panel"><h2>Today</h2><div className="srow"><span className="mut">Detections</span><b>{todaysDetections}</b></div><div className="srow"><span className="mut">Violations recorded</span><b>{todaysViolations}</b></div></section>
    </div></div>
    <section className="panel"><h2>Recent system activity</h2><div className="tabs">{[['all', 'All'], ['important', 'Important'], ['detection', 'Routine detections']].map(([key, label]) => <button key={key} className={activityFilter === key ? 'on' : ''} onClick={() => setActivityFilter(key)}>{label} <span className="mut">{activityCounts[key]}</span></button>)}</div>{deleteError && <div className="banner" role="alert">{deleteError}</div>}<div className="actw">{visibleActivity.length ? visibleActivity.map((item) => { const image = evidenceSrc(item.evidenceUrl); const manualChecked = !!manualRegistration[item.key]; const registeredStatus = item.plate ? item.plateValid : manualChecked; const registrationLabel = item.plate ? (registeredStatus ? 'Registered' : 'Not registered') : `Manual · ${registeredStatus ? 'Registered' : 'Not registered'}`; return <div className="acti with-evidence" key={item.key}><span className="at" title={new Date(item.first).toLocaleString()}>{new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><span className="ai">◇</span><div className="activity-evidence">{image ? <><img src={image} alt={item.plate ? `Captured plate image ${item.plate}` : 'Captured plate image'} loading="lazy" onError={(event) => { event.currentTarget.hidden = true; const fallback = event.currentTarget.parentElement?.querySelector('[data-evidence-fallback]'); if (fallback) fallback.hidden = false; }} /><span data-evidence-fallback hidden>Image unavailable</span></> : <span>Image unavailable</span>}</div><span className="ab"><b>{item.title}</b>{item.plate ? ` ${item.plate}` : ''}</span><span className="ar"><label className={`registration-check compact ${registeredStatus ? 'valid' : 'invalid'}`} title={item.plate ? 'Registration status is matched against the vehicle database.' : 'Manual status only; OCR did not identify a plate, so this is not database-verified.'}><input type="checkbox" checked={registeredStatus} disabled={!!item.plate} onChange={(event) => setManualRegistration((previous) => ({ ...previous, [item.key]: event.target.checked }))} aria-label={item.plate ? registrationLabel : `${registrationLabel}; not database-verified`} /><span>{registrationLabel}</span></label>{item.count > 1 && <span className="ax" title={`Seen ${item.count} times`}>×{item.count}</span>}{!item.plate && !registeredStatus && <button className="detection-delete" disabled={!!deleting[item.key] || !item.sourceIds?.length} onClick={() => deleteActivity(item)}>{deleting[item.key] ? 'Deleting…' : 'Delete'}</button>}</span></div>; }) : <div className="mut" style={{ padding: '8px 0' }}>{activityFilter === 'all' ? 'Nothing recorded yet.' : 'No entries in this view.'}</div>}</div><div className="actn">{detections.length} saved vehicle records, grouped into {activity.length} entries. Unread detections can be removed here; registered and violation records remain in their management pages.</div></section>
  </div>;
}
