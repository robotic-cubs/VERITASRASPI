import React, { useEffect, useMemo, useRef, useState } from 'react';
import RelayCameraFeed from '../Components/RelayCameraFeed.jsx';
import '../Styles/admin-live-monitoring.css';

const empty = { mode: 'connecting', database: { detections: [], feed: {} }, cameras: [], ai: { reach: 'unknown', state: null, events: [], engines: [] }, pedestrianTracks: [] };
const ago = (value) => {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return 'never';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
};
const stateLabel = (state) => state === 'online' ? 'ONLINE' : state === 'offline' ? 'OFFLINE' : 'CHECKING';
const statusTone = (state) => state === 'online' ? 'b-g' : state === 'offline' ? 'b-r' : 'b-n';
const pill = (label, tone) => <span className={`b ${tone}`}>{label}</span>;
const confidence = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? '–' : `${Math.round(Number(value) * 100)}%`;
const normalizePlate = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const evidenceSrc = (value) => {
  if (!value) return '';
  try { return new URL(String(value), `${String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')}/`).href; }
  catch { return ''; }
};

export default function AdminLiveMonitoringPage() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || empty);
  const [authorized, setAuthorized] = useState(false);
  const [selectedCamera, setSelectedCamera] = useState('both');
  const [streamErrors, setStreamErrors] = useState({});
  const [relayLive, setRelayLive] = useState({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const dialog = useRef(null);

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

  const db = snapshot.database || empty.database;
  const detections = db.detections || [];
  const registered = new Set((db.vehicles || []).map((vehicle) => normalizePlate(vehicle.plate_number)));
  const ai = snapshot.ai || empty.ai;
  const aiOnline = ai.reach === 'online' && ai.state?.online === true;
  const cameras = useMemo(() => snapshot.cameras || [], [snapshot.cameras]);
  const visibleCameras = selectedCamera === 'both' ? cameras : cameras.filter(({ camera }) => String(camera.slot) === selectedCamera);
  const tracks = (snapshot.pedestrianTracks || []).filter((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN');
  const currentDetections = useMemo(() => ['leanbot', 'pedestrian', 'plate'].flatMap((engine) => {
    const info = ai.state?.[engine];
    return (info?.detections || []).filter((detection) => engine !== 'pedestrian' || String(detection.camera_id).toUpperCase() === 'TOPDOWN').map((detection) => ({ ...detection, engine }));
  }), [ai.state]);
  const events = ai.reach === 'online' ? [...(ai.events || [])].filter((event) => event.engine !== 'pedestrian' || String(event.camera_id).toUpperCase() === 'TOPDOWN').sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 50) : [];
  const evidenceByTrack = useMemo(() => new Map(currentDetections.filter((item) => item.evidence_url && item.track_id != null)
    .map((item) => [`${item.camera_id}:${item.track_id}`, item.evidence_url])), [currentDetections]);
  const combinedFeed = useMemo(() => {
    const clearAt = (cameraId) => Math.max(new Date(db.feed?.[`cleared:${cameraId}`] || 0).getTime() || 0, Number(snapshot.localFeedClears?.[cameraId]) || 0);
    const saved = detections.filter((item) => new Date(item.timestamp).getTime() > clearAt(item.camera_id));
    const savedTracks = new Set(saved.map((item) => `${item.camera_id}:${item.track_id}`).filter((key) => !key.endsWith(':null')));
    const liveObjects = currentDetections.filter((item) => ['leanbot', 'plate'].includes(item.engine) && new Date(item.timestamp).getTime() > clearAt(item.camera_id)
      && (item.engine !== 'leanbot' || item.track_id == null || !savedTracks.has(`${item.camera_id}:${item.track_id}`)));
    const pedestrians = tracks.filter((item) => String(item.camera_id).toUpperCase() === 'TOPDOWN' && item.last > clearAt(item.camera_id));
    const trackedPedestrians = new Set(pedestrians.map((item) => `${item.camera_id}:${item.track_id}`).filter((key) => !key.endsWith(':null')));
    const livePedestrians = currentDetections.filter((item) => item.engine === 'pedestrian' && String(item.camera_id).toUpperCase() === 'TOPDOWN' && new Date(item.timestamp).getTime() > clearAt(item.camera_id)
      && (item.track_id == null || !trackedPedestrians.has(`${item.camera_id}:${item.track_id}`)));
    return [
      ...saved.map((item) => ({ kind: 'vehicle', key: `vehicle:${item.detection_id}`, cameraId: item.camera_id, at: new Date(item.timestamp).getTime() || 0, item })),
      ...liveObjects.map((item, index) => ({ kind: item.engine, key: `ai:${item.engine}:${item.camera_id}:${item.track_id ?? index}`, cameraId: item.camera_id, at: new Date(item.timestamp).getTime() || 0, item })),
      ...pedestrians.map((track) => ({ kind: 'pedestrian', key: `ped:${track.key}`, cameraId: track.camera_id, at: track.last, track })),
      ...livePedestrians.map((item, index) => ({ kind: 'pedestrian', key: `ai:pedestrian:${item.camera_id}:${item.track_id ?? index}`, cameraId: item.camera_id, at: new Date(item.timestamp).getTime() || Date.now(), track: { ...item, last: new Date(item.timestamp).getTime() || Date.now(), live: true, conf: item.confidence } })),
    ].sort((a, b) => b.at - a.at).slice(0, 100);
  }, [db.feed, snapshot.localFeedClears, detections, currentDetections, tracks]);

  const clearLatest = async () => {
    setBusy(true);
    setMessage('');
    try {
      if (typeof window.__VERITAS_ADMIN_CLEAR_LATEST__ !== 'function') throw new Error('The existing latest-detections action is not ready.');
      const result = await window.__VERITAS_ADMIN_CLEAR_LATEST__();
      if (!result?.ok) throw new Error(result?.error || 'The latest detections were not cleared.');
      setMessage(result.scope === 'backend'
        ? 'Latest detections cleared. Detection history and saved pedestrian events were kept.'
        : 'Latest detections hidden in this browser only; the backend did not confirm. History was kept.');
    } catch (error) {
      setMessage(error.message || 'Could not clear the latest detections.');
    } finally {
      setBusy(false);
    }
  };

  if (!authorized) return <div className="pg"><section className="panel"><h1>Live AI Monitoring</h1><p className="mut">Verifying your administrator session…</p></section></div>;

  return <div className="pg">
    <div className="top"><div><h1>Live AI Monitoring</h1><p className="sub">Camera video, current model detections, and the latest records from the connected VERITAS services.</p></div><span>{pill(stateLabel(ai.reach), statusTone(ai.reach))}</span></div>
    {snapshot.mode !== 'live' && <div className="banner" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}><b>{snapshot.mode === 'nourl' ? 'No backend URL.' : snapshot.mode === 'connecting' ? 'Connecting to the Google Sheet…' : 'Google Sheet unreachable.'}</b> {snapshot.error || ''}</div>}
    <section className="cams" aria-label="AI engine status">
      {(ai.engines || []).map((engine) => <article className="panel" key={engine.engine}>
        <h2>{engine.engine === 'leanbot' ? 'Leanbot vehicle AI' : engine.engine === 'pedestrian' ? 'Pedestrian AI' : engine.engine} {pill(String(engine.status || 'unknown').replaceAll('_', ' ').toUpperCase(), engine.status === 'ok' ? 'b-g' : engine.status === 'never_connected' || engine.status === 'stopped' ? 'b-n' : engine.status === 'degraded' ? 'b-o' : 'b-r')}</h2>
        {!aiOnline ? <p className="mut">{ai.error || (ai.reach === 'unknown' ? 'Contacting the AI service…' : 'The AI service is not reporting. No detections are shown as live.')}</p> : <div className="kv" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(145px,1fr))' }}>
          <div><small>Last heartbeat</small><span>{engine.last_seen ? ago(engine.last_seen) : 'never'}</span></div>
          <div><small>Model</small><span>{engine.instances?.[0]?.model || 'not reported'}</span></div>
          <div><small>AI processing</small><span>{engine.instances?.[0]?.fps == null ? 'not reported' : `${engine.instances[0].fps} runs/s`}</span></div>
          <div><small>Camera capture</small><span>{ai.state?.cameras?.find((camera) => camera.camera_id === engine.instances?.[0]?.camera_ids?.[0])?.camera_fps == null || ai.state.cameras.find((camera) => camera.camera_id === engine.instances?.[0]?.camera_ids?.[0]).camera_fps <= 0 ? 'not reported' : `${ai.state.cameras.find((camera) => camera.camera_id === engine.instances?.[0]?.camera_ids?.[0]).camera_fps} fps`}</span></div>
          <div><small>Last frame</small><span>{engine.instances?.[0]?.last_frame_at ? ago(engine.instances[0].last_frame_at) : 'not reported'}</span></div>
        </div>}
      </article>)}
      {!ai.engines?.length && <article className="panel"><h2>Unified AI pipeline</h2><p className="mut">{aiOnline ? `Model ${ai.state?.model || 'not reported'} · ${ai.state?.fps ?? '–'} AI runs/s · ${ai.state?.inference_ms ?? '–'} ms per run` : ai.error || 'AI service has not reported.'}</p></article>}
    </section>
    <div className="tabs" role="group" aria-label="Choose camera feeds">{[['both', 'Both cameras'], ...cameras.map(({ camera }) => [String(camera.slot), camera.name])].map(([key, label]) => <button key={key} className={selectedCamera === key ? 'on' : ''} aria-pressed={selectedCamera === key} onClick={() => setSelectedCamera(key)}>{label}</button>)}</div>
    <section className="cams camera-feeds" aria-label="Camera feeds">{visibleCameras.map(({ camera, hb, on, state, url, recent }) => {
      const streamError = streamErrors[camera.slot] || snapshot.streamOK?.[camera.slot] === false;
      const camState = streamError ? 'Error' : relayLive[camera.slot] || on ? 'Online' : state;
      const cameraTracks = tracks.filter((track) => track.camera_id === camera.id);
      const aiStateFresh = aiOnline && Number.isFinite(Number(ai.at)) && Date.now() - Number(ai.at) < 10_000;
      const liveDetections = aiStateFresh ? currentDetections.filter((item) => item.camera_id === camera.id && (!item.timestamp || Date.now() - new Date(item.timestamp).getTime() < 15_000)) : [];
      const hasRecentDetection = recent > 0 || liveDetections.length > 0;
      const lastDetection = detections.find((item) => item.camera_id === camera.id)?.timestamp || liveDetections.find((item) => item.timestamp)?.timestamp;
      return <article className="panel" key={camera.id}>
        <div className="ch"><div><b>{camera.name}</b> <span className="mut">{camera.hw}</span></div><div>{pill(camState, `b-${camState === 'Online' ? 'g' : camState === 'Error' ? 'o' : 'r'}`)} {pill(!on && !relayLive[camera.slot] ? 'Not detecting' : hasRecentDetection ? 'AI detections in view' : 'No recent detections', !on && !relayLive[camera.slot] ? 'b-n' : hasRecentDetection ? 'b-g' : 'b-n')}</div></div>
        <div className="cam"><RelayCameraFeed cameraId={camera.id} alt={`${camera.name} live camera feed`} onFrame={() => setRelayLive((old) => old[camera.slot] ? old : ({ ...old, [camera.slot]: true }))} onLoad={() => setStreamErrors((old) => old[camera.slot] === false ? old : ({ ...old, [camera.slot]: false }))} onError={() => setStreamErrors((old) => old[camera.slot] ? old : ({ ...old, [camera.slot]: true }))} />{!relayLive[camera.slot] && !on && <div className="camera-feed-overlay">{hb ? `Connecting. Last heartbeat ${ago(hb.last_seen)}.` : 'Waiting for camera frames.'}</div>}</div>
        <div className="kv" style={{ gridTemplateColumns: '1fr 1fr' }}><div><small>Heartbeat</small><span>{hb ? ago(hb.last_seen) : 'never'}</span></div><div><small>Last detection</small><span>{lastDetection ? ago(lastDetection) : 'never'}</span></div></div>
        <div className="mut fnote">{String(camera.id).toUpperCase() === 'TOPDOWN' ? `Pedestrian AI tracks currently visible: ${cameraTracks.filter((track) => track.live).length}${cameraTracks.some((track) => track.live) ? '' : ' · no active tracks reported'}` : 'Pedestrian AI uses TOPDOWN only.'}</div>
      </article>;
    })}</section>
    <section className="panel"><div className="fh"><h2>Latest detections</h2><button className="clr" onClick={() => dialog.current?.showModal()} disabled={busy}>Clear Latest Detections</button></div>
      <p className="mut">This only clears the latest vehicle and pedestrian lists. Detection history, violations, registered vehicles, saved AI events, and reports stay on record.</p>
      {message && <p role="status" className="mut">{message}</p>}
      {combinedFeed.length ? <div className="tw"><table><thead><tr><th>Camera</th><th>Class</th><th>Detection / evidence</th><th>Registration</th><th>Confidence</th><th>Track</th><th>Last seen</th></tr></thead><tbody>{combinedFeed.map((entry) => {
        const camera = cameras.find(({ camera }) => camera.id === entry.cameraId)?.camera;
        if (entry.kind === 'pedestrian') { const track = entry.track; return <tr key={entry.key}><td>{camera?.name || entry.cameraId}</td><td>Pedestrian</td><td>{track.label || 'Pedestrian'}{Array.isArray(track.box) && <small className="mut">Box {track.box.map(Math.round).join(', ')}</small>}</td><td>–</td><td>{confidence(track.conf)}</td><td>{track.track_id == null ? '–' : `P-${String(track.track_id).padStart(3, '0')}`}</td><td>{ago(track.last)} · {track.live ? 'Tracking' : 'Left view'}</td></tr>; }
        if (entry.kind === 'vehicle') { const item = entry.item; const plate = normalizePlate(item.plate_number); const valid = !!plate && registered.has(plate); const image = evidenceSrc(item.evidence_url || evidenceByTrack.get(`${entry.cameraId}:${item.track_id}`)); const status = !plate ? 'Not verified' : valid ? 'Valid registration' : 'Not valid registration'; return <tr key={entry.key}><td>{camera?.name || entry.cameraId}</td><td>Vehicle / Leanbot</td><td><div className="combined-detection">{image && <img src={image} alt={`Evidence for ${item.plate_number || 'vehicle'}`} loading="lazy" />}<span>{item.plate_number || ''}</span></div></td><td><label className={`registration-check compact ${valid ? 'valid' : 'invalid'}`}><input type="checkbox" checked={valid} disabled aria-label={status} /><span>{status}</span></label></td><td>Vehicle {confidence(item.leanbot_confidence)} · Plate {confidence(item.plate_confidence)}</td><td>{item.track_id || '–'}</td><td>{item.timestamp ? ago(item.timestamp) : '–'} · {Number(item.hits) || 1}×</td></tr>; }
        const item = entry.item; return <tr key={entry.key}><td>{camera?.name || entry.cameraId}</td><td>{entry.kind === 'plate' ? 'Plate' : 'Leanbot'}</td><td>{item.label || (entry.kind === 'plate' ? 'Plate' : 'Leanbot')}</td><td>–</td><td>{confidence(item.confidence)}</td><td>{item.track_id ?? '–'}</td><td>{item.timestamp ? ago(item.timestamp) : 'Now'}</td></tr>;
      })}</tbody></table></div> : <div className="fempty"><b>{aiOnline ? 'No detections yet' : ai.reach === 'unknown' ? 'Contacting the AI service…' : 'AI service is not reporting'}</b><span>{aiOnline ? 'Vehicle and plate detections from both cameras appear here; pedestrian detections come from TOPDOWN.' : ai.error || 'No live AI data is available.'}</span></div>}
      <div className="mut fnote">Vehicle and plate detections combine both cameras. Pedestrian detections and tracks come from TOPDOWN only. Showing the latest 100 rows; clear latest detections affects both cameras.</div>
    </section>
    <section className="panel"><h2>AI event history</h2><p className="mut">Saved Leanbot and pedestrian activity from the unified pipeline, separate from the live detection feed.</p>{ai.reach !== 'online' ? <div className="mut">{ai.error || (ai.reach === 'unknown' ? 'Contacting the AI service…' : 'The AI service is not reachable, so saved events cannot be read.')}</div> : events.length ? <div className="tw"><table><thead><tr><th>Time</th><th>Engine</th><th>Event</th><th>Status</th><th>Camera</th><th>Track</th><th>Confidence</th></tr></thead><tbody>{events.map((event) => <tr key={event.event_id}><td title={event.timestamp}>{ago(event.timestamp)}</td><td>{event.engine === 'leanbot' ? 'Leanbot' : event.engine === 'pedestrian' ? 'Pedestrian' : event.engine}</td><td>{String(event.event_type || 'event').replaceAll('_', ' ')}</td><td>{String(event.status || 'unknown').replaceAll('_', ' ')}</td><td>{event.camera_id || '–'}</td><td>{event.track_id ?? event.payload?.track_id ?? '–'}</td><td>{confidence(event.confidence)}</td></tr>)}</tbody></table></div> : <div className="mut">No events stored yet. Events appear here as soon as an engine sends them.</div>}</section>
    <dialog ref={dialog} className="veritas-confirm"><h2>Clear Latest Detections?</h2><p className="mut">This empties the latest vehicle and pedestrian lists for both cameras. If the service is unavailable, only this browser’s latest list is hidden.</p><p className="mut"><b>Not deleted:</b> detection history, saved pedestrian events, violations, registered vehicles, camera logs, and reports.</p><div className="tools"><button className="pri" disabled={busy} onClick={async () => { dialog.current?.close(); await clearLatest(); }}>Clear latest detections</button><button onClick={() => dialog.current?.close()}>Cancel</button></div></dialog>
  </div>;
}
