import React, { useEffect, useMemo, useState } from 'react';
import JacobWebDatabasePanel from '../Components/JacobWebDatabasePanel.jsx';
import OwnershipReviewPage from './OwnershipReviewPage.jsx';
import '../Styles/admin-vehicle-database-page.css';

const blank = { mode: 'connecting', error: '', syncedAt: 0, database: { vehicles: [], detections: [], violations: [] } };
const normalize = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const when = (value) => {
  if (!value) return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const ago = (value, now) => {
  const seconds = Math.max(0, Math.floor((now - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return 'never';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
};
const status = (value) => String(value || '').toLowerCase() === 'active' ? <span className="b b-g">Active</span> : <span className="b b-n">{value || '–'}</span>;
const review = (value) => {
  const key = String(value || '').toLowerCase();
  const tone = key === 'confirmed' ? 'r' : key === 'pending' ? 'o' : 'n';
  return <span className={`b b-${tone}`}>{value || '–'}</span>;
};
async function adminPortalApi(path, payload = {}) {
  return window.V.api(path, payload, { noRedirect: true });
}

export default function AdminVehicleDatabasePage() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || blank);
  const [authorized, setAuthorized] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [unregisterTarget, setUnregisterTarget] = useState(null);
  const [manualUnregistered, setManualUnregistered] = useState([]);
  const [selectedManual, setSelectedManual] = useState(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let active = true;
    const receive = (event) => { if (active && event.detail) setSnapshot(event.detail); };
    const timer = setInterval(() => setNow(Date.now()), 30_000);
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
    return () => { active = false; clearInterval(timer); window.removeEventListener('veritas-admin-overview-update', receive); };
  }, []);

  useEffect(() => {
    if (!authorized) return;
    let active = true;
    const loadManualUnregistered = async () => {
      try {
        const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
        const token = window.V?.store?.get?.() || '';
        const response = await fetch(`${base}/api/violations/unregistered`, { cache: 'no-store', headers: { 'X-Admin-Token': token } });
        const rows = await response.json().catch(() => []);
        if (!response.ok) throw new Error(rows.detail || `SQLite reports returned HTTP ${response.status}`);
        if (active) setManualUnregistered(Array.isArray(rows) ? rows : []);
      } catch (error) {
        if (active) setMessage(`Could not load manually unregistered SQLite records: ${error.message}`);
      }
    };
    loadManualUnregistered();
    return () => { active = false; };
  }, [authorized]);

  const db = snapshot.database || blank.database;
  const vehicles = db.vehicles || [];
  const detections = db.detections || [];
  const violations = db.violations || [];
  const filtered = useMemo(() => {
    const q = normalize(query);
    return vehicles.filter((item) => !q || normalize(item.plate_number).includes(q) || String(item.robot_name || '').toLowerCase().includes(query.toLowerCase()));
  }, [vehicles, query]);
  const selected = vehicles.find((item) => String(item.leanbot_id) === String(selectedId));
  const history = selected ? violations.filter((item) => normalize(item.plate_number) === normalize(selected.plate_number)).sort((a, b) => new Date(`${b.date || '1970-01-01'}T${b.time || '00:00:00'}Z`) - new Date(`${a.date || '1970-01-01'}T${a.time || '00:00:00'}Z`)) : [];
  const unregistered = useMemo(() => {
    const registered = new Set(vehicles.map((item) => normalize(item.plate_number)).filter(Boolean));
    const map = new Map();
    detections.forEach((item) => {
      const key = normalize(item.plate_number);
      if (!key || registered.has(key)) return;
      const current = map.get(key) || { plate: item.plate_number, count: 0, last: '' };
      current.count += 1;
      if (new Date(item.timestamp).getTime() > new Date(current.last || 0).getTime()) current.last = item.timestamp;
      map.set(key, current);
    });
    return [...map.values()].sort((a, b) => new Date(b.last) - new Date(a.last));
  }, [vehicles, detections]);

  async function unregister(vehicle) {
    setBusy(true); setMessage('');
    try {
      const result = await window.__VERITAS_ADMIN_UNREGISTER_VEHICLE__(vehicle.leanbot_id);
      setMessage(`Unregistered ${result.plate_number}.`);
      if (String(selectedId) === String(vehicle.leanbot_id)) setSelectedId('');
    } catch (error) { setMessage(error?.status === 404 ? 'Already removed.' : `Could not remove it: ${error.message}`); }
    finally { setBusy(false); setUnregisterTarget(null); }
  }

  if (!authorized) return <div className="pg"><section className="panel"><h1>Vehicle Database</h1><p className="mut">Verifying your administrator session…</p></section></div>;

  return <div className="pg">
    <div className="top"><div><h1>Vehicle Database</h1><p className="sub">Registered vehicles and plates seen by AI that are not registered.</p></div><span className="b b-n">Owner details are not included in this database</span></div>
    {snapshot.mode !== 'live' && <div className="banner" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}><b>{snapshot.mode === 'nourl' ? 'No backend URL.' : snapshot.mode === 'connecting' ? 'Connecting to the Google Sheet…' : 'Google Sheet unreachable.'}</b> {snapshot.error || 'Vehicle records may be empty until data loads.'}</div>}
    {message && <div className="banner" role="status" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}>{message}<button style={{ float: 'right' }} onClick={() => setMessage('')}>Dismiss</button></div>}
    <div className="vehicle-database-columns">
      <section className="vehicle-database-primary" aria-labelledby="veritas-vehicle-db-title">
        <header className="vehicle-database-primary-heading"><div><span>PRIMARY REGISTRY</span><h2 id="veritas-vehicle-db-title">VERITAS Vehicle Database</h2><p>Existing Google Sheet records and ownership reviews.</p></div></header>
        <form className="tools" onSubmit={(event) => event.preventDefault()}><input type="search" aria-label="Search plate or name" placeholder="Search plate or name, e.g. PXR 2418" value={query} onChange={(event) => setQuery(event.target.value)} /><button className="pri">Search</button></form>
    {selected && <section className="panel">
      <div className="top"><h2><span className="plate">{selected.plate_number || 'UNREAD'}</span> {selected.robot_name || ''}</h2><button onClick={() => setSelectedId('')}>Close details</button></div>
      <div className="kv"><div><small>Vehicle ID</small><span>{selected.leanbot_id || '–'}</span></div><div><small>Type</small><span>{selected.vehicle_type || '–'}</span></div><div><small>Registration</small><span className="b b-g">Registered</span></div><div><small>Vehicle status</small><span>{status(selected.status)}</span></div><div><small>Last location</small><span>{selected.last_location || '–'}</span></div><div><small>Last detected</small><span>{selected.last_detection ? when(selected.last_detection) : 'never'}</span></div><div><small>Owner</small><span className="mut">Not stored in this backend dataset</span></div></div>
      <h2>Violation history</h2>{history.length ? <div className="tw"><table><thead><tr><th>ID</th><th>Type</th><th>When</th><th>Status</th></tr></thead><tbody>{history.map((item) => <tr key={item.violation_id}><td><button className="linkbtn" onClick={() => { try { sessionStorage.setItem('veritas.admin.violation.selected', String(item.violation_id)); } catch {} location.assign('/admin.html#violations'); }}>{item.violation_id}</button></td><td>{item.violation_type || '–'}</td><td>{item.date ? when(`${item.date}T${item.time || '00:00:00'}Z`) : when(item.timestamp)}</td><td>{review(item.review_status)}</td></tr>)}</tbody></table></div> : <p className="mut">No violations on record.</p>}
    </section>}
    <section className="panel"><h2>Registered vehicles ({filtered.length})</h2>{filtered.length ? <div className="tw"><table><thead><tr><th>Plate</th><th>ID</th><th>Name</th><th>Type</th><th>Status</th><th>Violations · confirmed / all</th><th>Last detected</th><th /></tr></thead><tbody>{filtered.map((vehicle) => {
      const records = violations.filter((item) => normalize(item.plate_number) === normalize(vehicle.plate_number));
      const confirmed = records.filter((item) => String(item.review_status || '').toLowerCase() === 'confirmed').length;
      return <tr key={vehicle.leanbot_id} aria-selected={String(vehicle.leanbot_id) === String(selectedId)} onClick={() => setSelectedId(String(vehicle.leanbot_id))} style={{ cursor: 'pointer' }}><td><span className="plate">{vehicle.plate_number || 'UNREAD'}</span></td><td>{vehicle.leanbot_id || '–'}</td><td>{vehicle.robot_name || '–'}</td><td>{vehicle.vehicle_type || '–'}</td><td>{status(vehicle.status)}</td><td>{confirmed} / {records.length}</td><td>{vehicle.last_detection ? ago(vehicle.last_detection, now) : 'never'}</td><td><button disabled={busy} onClick={(event) => { event.stopPropagation(); setUnregisterTarget(vehicle); }}>Unregister</button></td></tr>;
    })}</tbody></table></div> : <p className="mut">{vehicles.length ? 'No vehicles match this search.' : 'No vehicles are registered.'}</p>}</section>
    <section className="panel"><h2>Unregistered Plate · seen by AI ({unregistered.length})</h2>{unregistered.length ? <div className="tw"><table><thead><tr><th>Plate</th><th>Times saved</th><th>Last seen</th></tr></thead><tbody>{unregistered.map((item) => <tr key={normalize(item.plate)}><td><span className="plate">{item.plate}</span></td><td>{item.count}</td><td>{when(item.last)}</td></tr>)}</tbody></table></div> : <p className="mut">No unregistered plates appear in the loaded detections.</p>}{detections.length >= 500 && <p className="mut fnote">Unregistered plate counts use the latest 500 detection records returned by the backend.</p>}</section>
    <section className="panel"><h2>Unregistered Plate · manually reviewed ({manualUnregistered.length})</h2><p className="mut">These plate numbers were entered by an administrator and saved in the local SQLite violation database.</p>{manualUnregistered.length ? <div className="tw"><table><thead><tr><th>Plate</th><th>Violation</th><th>Date &amp; time</th><th>Intersection / camera</th><th>Status</th><th>Action</th></tr></thead><tbody>{manualUnregistered.map((item) => <tr key={item.violation_id}><td><span className="plate">{item.plate_number}</span></td><td>{String(item.violation_type || 'Unclassified').replaceAll('_', ' ')}</td><td>{when(item.date ? `${item.date}T${item.time || '00:00:00'}Z` : item.timestamp)}</td><td>{item.location || item.camera_id || '–'}</td><td>{review(item.review_status || 'Unregistered')}</td><td><button onClick={() => setSelectedManual(item)}>View action</button></td></tr>)}</tbody></table></div> : <p className="mut">No manually unregistered plates have been saved.</p>}</section>
    <OwnershipReviewPage api={adminPortalApi} embedded />
      </section>
      <JacobWebDatabasePanel />
    </div>
    {unregisterTarget && <div className="modal admin-vehicle-confirm" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setUnregisterTarget(null); }} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setUnregisterTarget(null); }}><section className="box" role="alertdialog" aria-modal="true" aria-labelledby="unregister-title"><h2 id="unregister-title">Unregister {unregisterTarget.plate_number}?</h2><p className="mut">Removes {unregisterTarget.plate_number} ({unregisterTarget.robot_name || unregisterTarget.leanbot_id}) from the vehicle registry. Past detections and violations stay on record.</p><div className="tools"><button className="dng" disabled={busy} onClick={() => unregister(unregisterTarget)}>{busy ? 'Unregistering…' : 'Unregister vehicle'}</button><button disabled={busy} onClick={() => setUnregisterTarget(null)}>Cancel</button></div></section></div>}
    {selectedManual && <div className="modal admin-vehicle-confirm" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedManual(null); }}><section className="box" role="dialog" aria-modal="true" aria-labelledby="manual-unregistered-title"><h2 id="manual-unregistered-title">{selectedManual.plate_number} · {String(selectedManual.review_status || 'Unregistered')}</h2><p><b>Action:</b> {selectedManual.remarks || 'Saved as an unregistered plate for local reports.'}</p><p><b>Reviewed by:</b> {selectedManual.reviewer || 'Admin'}</p><p><b>Violation:</b> {String(selectedManual.violation_type || 'Unclassified').replaceAll('_', ' ')}</p>{selectedManual.evidence_url && <p><a href={`${String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')}/${String(selectedManual.evidence_url).replace(/^\/+/, '')}`} target="_blank" rel="noreferrer">Open camera evidence</a></p>}<div className="tools"><button onClick={() => setSelectedManual(null)}>Close</button></div></section></div>}
  </div>;
}
