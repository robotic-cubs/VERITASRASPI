import React, { useEffect, useMemo, useState } from 'react';
import '../Styles/admin-violations-queue.css';

const blank = { mode: 'connecting', error: '', syncedAt: 0, database: { vehicles: [], violations: [] } };
const normalize = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const statusKey = (value) => String(value || '').toLowerCase();
const when = (value) => {
  if (!value) return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
const whenViolation = (item) => when(item?.date ? `${item.date}T${item.time || '00:00:00'}Z` : item?.timestamp);
const reviewerName = () => { try { return localStorage.getItem('veritas_reviewer') || ''; } catch { return ''; } };
const statusTone = (value) => statusKey(value) === 'confirmed' ? 'g' : statusKey(value) === 'rejected' ? 'n' : 'o';
const confidence = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? '' : `${Math.round(Number(value) * 100)}% confidence`;
const evidenceSource = (value) => {
  if (!value) return '';
  try { return new URL(String(value), `${String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')}/`).href; }
  catch { return ''; }
};

function EvidenceThumb({ violation }) {
  const [failed, setFailed] = useState(false);
  const src = evidenceSource(violation.evidence_url);
  return <div className="avq-evidence">
    {src && !failed ? <img src={src} alt={`Camera evidence for ${violation.violation_type || 'traffic violation'}`} loading="lazy" onError={() => setFailed(true)} /> : <div className="avq-no-evidence"><span aria-hidden="true">▧</span><small>{src ? 'Image unavailable' : 'No image attached'}</small></div>}
  </div>;
}

export default function AdminViolationsPage() {
  const [snapshot, setSnapshot] = useState(() => window.__VERITAS_ADMIN_OVERVIEW_SNAPSHOT__?.() || blank);
  const [authorized, setAuthorized] = useState(false);
  const [filter, setFilter] = useState('pending');
  const [query, setQuery] = useState('');
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [approvingId, setApprovingId] = useState('');
  const [plateNumbers, setPlateNumbers] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
  const violations = db.violations || [];
  const vehicles = db.vehicles || [];
  const counts = useMemo(() => ({
    pending: violations.filter((item) => statusKey(item.review_status) === 'pending').length,
    confirmed: violations.filter((item) => statusKey(item.review_status) === 'confirmed').length,
    rejected: violations.filter((item) => statusKey(item.review_status) === 'rejected').length,
    all: violations.length,
  }), [violations]);
  const filtered = useMemo(() => {
    const q = normalize(query);
    return violations.filter((item) => (filter === 'all' || statusKey(item.review_status) === filter)
      && (!q || normalize(item.plate_number).includes(q) || normalize(item.violation_type).includes(q) || normalize(item.violation_id).includes(q) || normalize(item.location).includes(q)))
      .slice().sort((a, b) => new Date(`${b.date || '1970-01-01'}T${b.time || '00:00:00'}Z`) - new Date(`${a.date || '1970-01-01'}T${a.time || '00:00:00'}Z`));
  }, [violations, filter, query]);

  async function approveViolation(item) {
    if (approvingId || statusKey(item.review_status) !== 'pending') return;
    const plate = String(plateNumbers[item.violation_id] || '').trim().toUpperCase();
    if (normalize(plate).length < 4) { setError('Type the exact plate number beside the picture before confirming.'); return; }
    setApprovingId(String(item.violation_id)); setError(''); setNotice('');
    try {
      await window.__VERITAS_ADMIN_REVIEW_VIOLATION__(item.violation_id, 'approve', reviewerName(), 'Confirmed from the violation review queue.', plate);
      setNotice(`Violation ${item.violation_id} confirmed for plate ${plate}. It will appear for the verified owner of that plate.`);
    } catch (cause) {
      setError(cause?.status === 409 ? 'This violation was already reviewed. Refreshing the queue.' : cause?.message || 'Could not confirm this violation.');
      if (cause?.status === 409) window.__VERITAS_ADMIN_REFRESH__?.();
    } finally { setApprovingId(''); }
  }

  async function saveUnregistered(item) {
    if (approvingId || statusKey(item.review_status) !== 'pending') return;
    const plate = String(plateNumbers[item.violation_id] || '').trim().toUpperCase();
    if (normalize(plate).length < 4) { setError('Type the exact plate number beside the picture before saving.'); return; }
    setApprovingId(String(item.violation_id)); setError(''); setNotice('');
    try {
      const apiBase = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
      const token = window.V?.store?.get?.() || '';
      const response = await fetch(`${apiBase}/api/violations/unregistered`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
        body: JSON.stringify({ violation_id: item.violation_id, plate_number: plate, violation_type: item.violation_type || 'Unclassified', date: item.date || '', time: item.time || '', location: item.location || '', camera_id: item.camera_id || '', ai_confidence: item.ai_confidence === '' ? null : item.ai_confidence, evidence_url: item.evidence_url || '', reviewer: reviewerName() || 'Admin', remarks: 'No verified portal vehicle matched; saved in local SQLite for reports.' }),
      });
      const saved = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(saved.detail || saved.error || `SQLite save failed (${response.status}).`);
      await window.__VERITAS_ADMIN_REVIEW_VIOLATION__(item.violation_id, 'reject', reviewerName(), `Unregistered plate ${plate}; saved in local SQLite for reports.`);
      setNotice(`Plate ${plate} was marked unregistered and saved to the Pi’s SQLite violation reports.`);
    } catch (cause) {
      setError(cause?.status === 409 ? 'This violation was already reviewed. Refreshing the queue.' : cause?.message || 'Could not save the unregistered violation.');
      if (cause?.status === 409) window.__VERITAS_ADMIN_REFRESH__?.();
    } finally { setApprovingId(''); }
  }

  async function submitReview() {
    if (!review || busy) return;
    const plate = review.plate_number.trim().toUpperCase();
    const remarks = review.remarks.trim();
    if (review.action === 'reject' && !remarks) { setError('Add a short reason before rejecting this detection.'); return; }
    setBusy(true); setApprovingId(String(review.item.violation_id)); setError(''); setNotice('');
    try {
      await window.__VERITAS_ADMIN_REVIEW_VIOLATION__(review.item.violation_id, 'reject', reviewerName(), remarks);
      setNotice(`Detection ${review.item.violation_id} rejected and saved to the review record.`);
      setReview(null);
    } catch (cause) {
      setError(cause?.status === 409 ? 'This violation was already reviewed. Refreshing the queue.' : cause?.message || 'Could not save this review.');
      if (cause?.status === 409) window.__VERITAS_ADMIN_REFRESH__?.();
    } finally { setBusy(false); setApprovingId(''); }
  }

  if (!authorized) return <div className="pg"><section className="panel"><h1>Violation Review</h1><p className="mut">Verifying your administrator session…</p></section></div>;

  const filterLabels = [['pending', 'Needs review'], ['confirmed', 'Confirmed'], ['rejected', 'Rejected'], ['all', 'All records']];
  return <div className="pg avq-page">
    <header className="avq-head">
      <div><span className="avq-kicker">TRAFFIC RECORDS</span><h1>Violation Review</h1><p className="sub">Review camera detections before they become official driver records.</p></div>
      <div className={`avq-connection ${snapshot.mode === 'live' ? 'is-live' : ''}`}><i />{snapshot.mode === 'live' ? 'Live records connected' : 'Connecting to records'}</div>
    </header>

    {snapshot.mode !== 'live' && <div className="avq-banner" role="status"><b>{snapshot.mode === 'nourl' ? 'Backend URL is not configured.' : snapshot.mode === 'connecting' ? 'Loading violation records…' : 'Could not reach the records service.'}</b>{snapshot.error && <span>{snapshot.error}</span>}<button onClick={() => window.__VERITAS_ADMIN_REFRESH__?.()}>Refresh</button></div>}
    {notice && <div className="avq-message" role="status">{notice}</div>}
    {error && !review && <div className="avq-message is-error" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}

    <section className="avq-summary" aria-label="Violation review counts">
      <div className="avq-summary-copy"><span className="avq-live-dot" /><div><strong>{counts.pending ? `${counts.pending} detection${counts.pending === 1 ? '' : 's'} waiting for review` : 'Review queue is clear'}</strong><small>Check the camera evidence and details before confirming a violation.</small></div></div>
      <div className="avq-counts"><span><b>{counts.pending}</b> pending</span><span><b>{counts.confirmed}</b> confirmed</span><span><b>{counts.rejected}</b> rejected</span></div>
    </section>

    <section className="avq-queue" aria-label="Violation review queue">
      <div className="avq-toolbar"><div className="avq-tabs" role="tablist" aria-label="Violation status">
        {filterLabels.map(([key, label]) => <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? 'is-active' : ''} onClick={() => setFilter(key)}>{label}<span>{counts[key]}</span></button>)}
      </div><label className="avq-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search records" placeholder="Search plate, type, or location" value={query} onChange={(event) => setQuery(event.target.value)} /></label></div>

      {filtered.length ? <>
        <div className="avq-table-head" aria-hidden="true"><span>VEHICLE</span><span>PHOTO + EXACT PLATE</span><span>ZONE / CAMERA</span><span>DETECTED VIOLATION</span><span>REVIEW</span><span>ACTION</span></div>
        <div className="avq-list">{filtered.map((item) => {
          const displayPlate = plateNumbers[item.violation_id] || item.plate_number || '';
          const vehicle = vehicles.find((entry) => normalize(entry.plate_number) === normalize(displayPlate));
          const pending = statusKey(item.review_status) === 'pending';
          return <article className={`avq-row ${pending ? 'is-pending' : ''}`} key={item.violation_id}>
            <div className="avq-vehicle"><span className="avq-vehicle-icon" aria-hidden="true">▰</span><div><strong>{displayPlate || (pending ? 'Plate to be entered' : 'Plate not entered')}</strong><small>{vehicle ? `${vehicle.robot_name || vehicle.leanbot_id || 'Registered vehicle'} · Registered` : 'Vehicle not in registry'}</small></div></div>
            <div className="avq-plate-evidence"><EvidenceThumb violation={item} />{pending && <label className="avq-plate-input"><span>Type exact plate</span><input aria-label={`Exact plate number for ${item.violation_id}`} autoCapitalize="characters" maxLength={16} placeholder="ABC 1234" value={plateNumbers[item.violation_id] || ''} onChange={(event) => setPlateNumbers({ ...plateNumbers, [item.violation_id]: event.target.value.toUpperCase() })} /></label>}{!pending && <span className="avq-confirmed-plate">{displayPlate || 'Plate not entered'}</span>}</div>
            <div className="avq-zone"><strong>{item.location || 'Location unavailable'}</strong><small>{item.camera_id || 'Camera'} · {whenViolation(item)}</small></div>
            <div className="avq-detection"><strong>{String(item.violation_type || 'Unclassified detection').replaceAll('_', ' ')}</strong><small>{confidence(item.ai_confidence)}{item.violation_id ? ` · Ref ${item.violation_id}` : ''}</small></div>
            <div className="avq-status"><span className={`avq-pill tone-${statusTone(item.review_status)}`}><i />{pending ? 'Pending' : item.review_status}</span>{!pending && item.reviewer && <small>Reviewed by {item.reviewer}</small>}</div>
            <div className="avq-actions">{pending ? <><button className="avq-approve" disabled={!!approvingId} onClick={() => approveViolation(item)}>{approvingId === String(item.violation_id) ? 'Saving…' : 'Confirm'}</button><button className="avq-unregistered" disabled={!!approvingId} onClick={() => saveUnregistered(item)}>Unregistered</button><button className="avq-reject" disabled={!!approvingId} onClick={() => { setError(''); setReview({ item, action: 'reject', plate_number: '', remarks: '' }); }}>Reject</button></> : <span className="avq-complete">{statusKey(item.review_status) === 'confirmed' ? 'Recorded' : 'Dismissed'}</span>}</div>
          </article>;
        })}</div>
      </> : <div className="avq-empty"><span aria-hidden="true">✓</span><strong>{snapshot.mode === 'live' ? violations.length ? 'No records match this view' : filter === 'pending' ? 'No detections waiting for review' : 'No violation records yet' : 'Waiting for violation records'}</strong><p>{snapshot.mode === 'live' ? violations.length ? 'Try another status filter or search term.' : 'New camera detections will show here for an administrator to review.' : 'The queue will appear when the records service reconnects.'}</p></div>}
    </section>

    {review && <div className="avq-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setReview(null); }}><section className="avq-modal" role="dialog" aria-modal="true" aria-labelledby="avq-review-title"><span className="avq-kicker">REVIEW DECISION</span><h2 id="avq-review-title">Reject this detection?</h2><p>This will mark the AI detection as rejected. It will not appear in the driver’s violation list.</p><label htmlFor="avq-reject-reason">Reason <span>(required)</span></label><textarea id="avq-reject-reason" rows="4" autoFocus placeholder="For example: false detection" value={review.remarks} onChange={(event) => setReview({ ...review, remarks: event.target.value })} />{error && <p className="avq-modal-error" role="alert">{error}</p>}<div className="avq-modal-actions"><button className="avq-reject" disabled={busy} onClick={submitReview}>{busy ? 'Saving…' : 'Reject detection'}</button><button disabled={busy} onClick={() => { setReview(null); setError(''); }}>Cancel</button></div></section></div>}
  </div>;
}
