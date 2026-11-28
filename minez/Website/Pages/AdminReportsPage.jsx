import React, { useEffect, useMemo, useState } from 'react';
import '../Styles/admin-reports-page.css';

const blank = { mode: 'connecting', error: '', syncedAt: 0, database: { vehicles: [], detections: [], violations: [], cameras: [] }, pedestrianTracks: [], ai: { reach: 'unknown', events: [], counts: null } };
const normalize = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const statusKey = (value) => String(value || '').toLowerCase();
const localDay = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const shortDay = (value) => value.includes('-') ? value.slice(5) : value;

function Bars({ rows, color }) {
  if (!rows.length) return <p className="mut">No data yet.</p>;
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <div className="ar-bars">{rows.map((row) => <div className="ar-bar" key={row.label}>
    <span title={row.label}>{row.label}</span><div className="ar-track" role="img" aria-label={`${row.label}: ${row.value}`}><i style={{ width: `${Math.max(row.value ? 2 : 0, row.value / max * 100)}%`, background: row.color || color }} /></div><b>{row.value}</b>
  </div>)}</div>;
}

function Columns({ rows }) {
  if (!rows.length) return <p className="mut">No data yet.</p>;
  const max = Math.max(1, ...rows.map((row) => row.value));
  return <div className="ar-columns" role="list">{rows.map((row) => <div key={row.label} role="listitem" title={`${row.label}: ${row.value}`}>
    <b>{row.value}</b><i style={{ height: `${Math.max(row.value ? 4 : 0, row.value / max * 100)}%` }} /><span>{row.label}</span>
  </div>)}</div>;
}

export default function AdminReportsPage() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || blank);
  const [authorized, setAuthorized] = useState(false);
  const [localUnregistered, setLocalUnregistered] = useState([]);
  const [clock, setClock] = useState(Date.now());

  useEffect(() => {
    let active = true;
    const receive = (event) => { if (active && event.detail) setSnapshot(event.detail); };
    const timer = setInterval(() => setClock(Date.now()), 60_000);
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
    if (!authorized) return undefined;
    let active = true;
    const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
    const token = window.V?.store?.get?.() || '';
    fetch(`${base}/api/violations/unregistered`, { cache: 'no-store', headers: { 'X-Admin-Token': token } })
      .then(async (response) => { if (!response.ok) throw new Error('Local SQLite reports are unavailable.'); return response.json(); })
      .then((rows) => { if (active && Array.isArray(rows)) setLocalUnregistered(rows); })
      .catch(() => { if (active) setLocalUnregistered([]); });
    return () => { active = false; };
  }, [authorized]);

  const db = snapshot.database || blank.database;
  const vehicles = db.vehicles || [];
  const detections = db.detections || [];
  const sheetViolations = db.violations || [];
  const localViolationIds = new Set(localUnregistered.map((item) => String(item.violation_id)));
  const violations = [...sheetViolations.filter((item) => !localViolationIds.has(String(item.violation_id))), ...localUnregistered];
  const ai = snapshot.ai || blank.ai;
  const registeredPlates = useMemo(() => new Set(vehicles.map((item) => normalize(item.plate_number)).filter(Boolean)), [vehicles]);
  const registrationRows = useMemo(() => {
    const counts = { Registered: 0, Unregistered: 0, 'No plate text detected': 0 };
    detections.forEach((item) => {
      const plate = normalize(item.plate_number);
      if (!plate) counts['No plate text detected'] += 1;
      else if (registeredPlates.has(plate)) counts.Registered += 1;
      else counts.Unregistered += 1;
    });
    return [{ label: 'Registered', value: counts.Registered, color: 'var(--g)' }, { label: 'Unregistered', value: counts.Unregistered, color: 'var(--r)' }, { label: 'No plate text detected', value: counts['No plate text detected'], color: 'var(--mut)' }];
  }, [detections, registeredPlates]);
  const reviewRows = useMemo(() => [
    { label: 'Pending', value: violations.filter((item) => statusKey(item.review_status) === 'pending').length, color: 'var(--o)' },
    { label: 'Confirmed', value: violations.filter((item) => statusKey(item.review_status) === 'confirmed').length, color: 'var(--r)' },
    { label: 'Rejected', value: violations.filter((item) => statusKey(item.review_status) === 'rejected').length, color: 'var(--mut)' },
    { label: 'Unregistered · local SQLite', value: violations.filter((item) => statusKey(item.review_status) === 'unregistered').length, color: 'var(--r)' },
  ], [violations]);
  const typeRows = useMemo(() => {
    const counts = new Map();
    violations.forEach((item) => { const key = item.violation_type || 'Unspecified'; counts.set(key, (counts.get(key) || 0) + 1); });
    return [...counts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  }, [violations]);
  const violationDays = useMemo(() => {
    const counts = new Map();
    violations.forEach((item) => { const day = item.date || ''; if (day) counts.set(day, (counts.get(day) || 0) + 1); });
    return [...counts].sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([label, value]) => ({ label: shortDay(label), value }));
  }, [violations]);
  const detectionDays = useMemo(() => {
    const counts = new Map();
    detections.forEach((item) => { const day = localDay(item.timestamp); if (day) counts.set(day, (counts.get(day) || 0) + 1); });
    return [...counts].sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([label, value]) => ({ label: shortDay(label), value }));
  }, [detections]);
  const cameraRows = useMemo(() => {
    const counts = new Map();
    detections.forEach((item) => {
      const camera = (db.cameras || []).find((entry) => entry.camera_id === item.camera_id);
      const label = camera?.location || item.camera_id || 'Unknown camera';
      counts.set(label, (counts.get(label) || 0) + 1);
    });
    return [...counts].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  }, [db.cameras, detections]);
  const activeTracks = (snapshot.pedestrianTracks || []).filter((item) => item.live).length;
  const pedestrianEvents = (ai.events || []).filter((item) => item.engine === 'pedestrian');
  const pedestrianBuckets = useMemo(() => {
    const period = 5 * 60_000;
    const now = clock;
    const start = now - 60 * 60_000;
    const counts = Array(12).fill(0);
    pedestrianEvents.forEach((event) => {
      const time = new Date(event.timestamp).getTime();
      if (Number.isFinite(time) && time >= start && time <= now) counts[Math.min(11, Math.floor((time - start) / period))] += 1;
    });
    return counts.map((value, index) => ({ label: `${55 - index * 5}m`, value }));
  }, [pedestrianEvents, clock]);
  const oldestEvent = Math.min(...(ai.events || []).map((event) => new Date(event.timestamp).getTime()).filter(Number.isFinite));
  const eventHistoryLimited = (ai.events || []).length >= 100 && oldestEvent > clock - 60 * 60_000;

  if (!authorized) return <div className="pg"><section className="panel"><h1>Reports &amp; Analytics</h1><p className="mut">Verifying your administrator session…</p></section></div>;

  return <div className="pg">
    <div className="top"><div><h1>Reports &amp; Analytics</h1><p className="sub">Summaries include Google Sheet records, AI activity, and locally saved unregistered violations from SQLite.</p></div></div>
    {snapshot.mode !== 'live' && <div className="banner" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}><b>{snapshot.mode === 'nourl' ? 'No backend URL.' : snapshot.mode === 'connecting' ? 'Connecting to the Google Sheet…' : 'Google Sheet unreachable.'}</b> {snapshot.error || 'Reports may be empty until data loads.'}</div>}
    <div className="two">
      <section className="panel"><h2>Registered vs. unregistered detections</h2><Bars rows={registrationRows} /></section>
      <section className="panel"><h2>Violation review outcomes</h2><Bars rows={reviewRows} /></section>
    </div>
    <div className="two">
      <section className="panel"><h2>Violations by type</h2><Bars rows={typeRows} /></section>
      <section className="panel"><h2>Violations over time · daily</h2><Columns rows={violationDays} /></section>
    </div>
    <div className="two">
      <section className="panel"><h2>Saved detections · daily</h2><Columns rows={detectionDays} />{detections.length >= 500 && <p className="mut fnote">Detection totals use the latest 500 records returned by the backend.</p>}</section>
      <section className="panel"><h2>Intersection / camera comparison</h2><Bars rows={cameraRows} /></section>
    </div>
    <section className="panel"><h2>Pedestrian activity</h2>
      <div className="cards"><div className="card"><small>Active tracks</small><strong>{ai.reach === 'online' ? activeTracks : '–'}</strong><em>{ai.reach === 'online' ? 'Tracks currently reported to this dashboard' : 'AI service is not reporting'}</em></div><div className="card"><small>Saved pedestrian events</small><strong>{ai.counts?.pedestrian?.total ?? '–'}</strong><em>{ai.reach === 'online' ? 'Backend total' : 'AI service is not reporting'}</em></div></div>
      <h3>New pedestrian tracks · last hour, per 5 minutes</h3>{ai.reach === 'online' ? <Columns rows={pedestrianBuckets} /> : <p className="mut">No event chart while the AI service is offline.</p>}
      {ai.reach === 'online' && <p className="mut fnote">Buckets use pedestrian events in the latest AI event snapshot ({pedestrianEvents.length} shown).{eventHistoryLimited ? ' The backend returned its event limit within this hour, so earlier buckets may be incomplete.' : ''}</p>}
    </section>
    <p className="mut fnote">This page is read-only. Daily charts show the latest 14 days with records; no data is invented for missing days. {detections.length >= 500 ? 'The source returns up to 500 saved detections.' : ''}</p>
  </div>;
}
