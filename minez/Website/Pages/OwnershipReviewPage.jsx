import React, { useEffect, useState } from 'react';
import { useConfirmation } from '../Components/ConfirmDialog.jsx';

function plate(value) { return <span className="plate">{value || 'UNREAD'}</span>; }
function status(value) {
  const kind = value === 'Verified' ? 'g' : value === 'Rejected' ? 'r' : value === 'Pending' ? 'o' : 'n';
  return <span className={`b b-${kind}`}>{value}</span>;
}
function person(owner) {
  if (!owner) return '—';
  return <>{owner.name || ''}<br /><small className="mut">{owner.email || ''}{owner.mobile ? ` · ${owner.mobile}` : ''}</small></>;
}
const defaultApi = (...args) => window.V.api(...args);

export default function OwnershipReviewPage({ api = defaultApi, embedded = false }) {
  const [pending, setPending] = useState([]);
  const [all, setAll] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState(null);
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirm, confirmDialog] = useConfirmation();

  async function load() {
    setLoading(true); setError('');
    try {
      const [p, a] = await Promise.all([
        api('admin/vehicles', { status: 'Pending' }),
        api('admin/vehicles', {}),
      ]);
      setPending(Array.isArray(p.vehicles) ? p.vehicles : []);
      setAll(Array.isArray(a.vehicles) ? a.vehicles : []);
      const overview = await api('admin/overview').catch(() => null);
      if (overview) {
        const badge = document.getElementById('n-veh');
        if (badge) badge.innerHTML = overview.pending_vehicles ? `<span class="b b-warn">${Number(overview.pending_vehicles)}</span>` : '';
        for (const [id, count] of [['n-un', overview.unassigned_violations], ['n-pay', overview.payments_to_verify], ['n-dis', overview.open_disputes]]) {
          const node = document.getElementById(id);
          if (node) node.innerHTML = count ? `<span class="b b-warn">${Number(count)}</span>` : '';
        }
      }
    } catch (cause) { setError(cause.message || 'Could not load ownership claims.'); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    load();
    const logout = async (event) => {
      if (!event.target.closest?.('#nav a[data-k="logout"]')) return;
      event.preventDefault();
      if (await confirm({ title: 'Log out?', message: 'Log out of VERITAS on this device?', confirmLabel: 'Log out', danger: true })) await window.V.logout();
    };
    document.addEventListener('click', logout);
    return () => document.removeEventListener('click', logout);
  }, [api, confirm]);

  function openAction(kind, vehicle) {
    setAction({ kind, vehicle }); setRemarks(''); setActionError('');
    setEffectiveFrom((vehicle.effective_from || '').slice(0, 10));
  }
  function closeAction() { if (!busy) setAction(null); }
  async function submitAction(event) {
    event.preventDefault(); if (!action) return;
    const { kind, vehicle } = action;
    if (kind === 'reject' && !remarks.trim()) { setActionError('A rejection reason is required.'); return; }
    setBusy(true); setActionError('');
    try {
      const decision = kind === 'verify' ? 'verify' : kind === 'reject' ? 'reject' : 'end';
      const body = { link_id: vehicle.link_id, decision, remarks };
      if (kind === 'verify') body.effective_from = effectiveFrom;
      await api('admin/vehicles/decide', body);
      setAction(null); window.V.toast('Saved.'); await load();
    } catch (cause) { setActionError(cause.message || 'Could not save this decision.'); }
    finally { setBusy(false); }
  }

  const decided = all.filter((vehicle) => vehicle.verification_status !== 'Pending');
  const modalTitle = action?.kind === 'verify' ? `Verify ownership of ${action.vehicle.plate_number}` : action?.kind === 'reject' ? `Reject claim for ${action?.vehicle.plate_number}` : `End ownership of ${action?.vehicle.plate_number}`;

  return <>{confirmDialog}<div className={embedded ? 'ownership-review-embedded' : 'pg'}>
    {embedded ? <h2>Driver ownership verification</h2> : <h1>Ownership Verification</h1>}<p className="sub">Check the OR/CR and driver's license before approving. Only a verified owner receives that plate's violations.</p>
    {error && <div className="panel"><h2>Something went wrong</h2><p className="mut">{error}</p><button onClick={load}>Try again</button></div>}
    {loading && <div className="panel"><p className="mut">Loading ownership claims…</p></div>}
    {!loading && !error && <>
      <section className="panel"><h2>Waiting for review ({pending.length})</h2>
        {pending.length ? <div className="tw"><table><thead><tr><th>Plate</th><th>Vehicle</th><th>Documents</th><th>Applicant</th><th></th></tr></thead><tbody>{pending.map((vehicle) => <tr key={vehicle.link_id}>
          <td>{plate(vehicle.plate_number)}<br /><small className="mut">{vehicle.registry_status}</small>{vehicle.competing_claims ? <><br /><span className="b b-warn">{vehicle.competing_claims} competing claim{vehicle.competing_claims > 1 ? 's' : ''}</span></> : null}</td>
          <td>{[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ')}<br /><small className="mut">{vehicle.vehicle_type} · {vehicle.color || ''}</small></td>
          <td>OR {vehicle.or_number}<br />CR {vehicle.cr_number}{vehicle.registration_expiry && <><br /><small className="mut">valid to {vehicle.registration_expiry}</small></>}</td>
          <td>{person(vehicle.owner)}<br /><small className="mut">License {vehicle.owner?.license_number || ''} ({vehicle.owner?.license_type || ''}, exp {vehicle.owner?.license_expiry || ''})<br />{vehicle.owner?.address || ''}</small></td>
          <td className="num"><button className="sm pri" onClick={() => openAction('verify', vehicle)}>Verify</button> <button className="sm danger" onClick={() => openAction('reject', vehicle)}>Reject</button></td>
        </tr>)}</tbody></table></div> : <p className="mut">No claims waiting.</p>}
      </section>
      <section className="panel"><h2>Decided claims</h2>
        {decided.length ? <div className="tw"><table><thead><tr><th>Plate</th><th>Owner</th><th>Status</th><th>Ownership period</th><th>Decided by</th><th></th></tr></thead><tbody>{decided.map((vehicle) => <tr key={vehicle.link_id}>
          <td>{plate(vehicle.plate_number)}</td><td>{person(vehicle.owner)}</td><td>{status(vehicle.verification_status)}{vehicle.ended_at && vehicle.verification_status === 'Verified' && <> <span className="b b-n">Ended</span></>}</td>
          <td>{(vehicle.effective_from || '').slice(0, 10)}{vehicle.ended_at ? ` → ${vehicle.ended_at.slice(0, 10)}` : ''}</td><td><small className="mut">{vehicle.decided_by || ''}<br />{vehicle.remarks || ''}</small></td>
          <td className="num">{vehicle.verification_status === 'Verified' && !vehicle.ended_at && <button className="sm danger" onClick={() => openAction('end', vehicle)}>End ownership</button>}</td>
        </tr>)}</tbody></table></div> : <p className="mut">Nothing yet.</p>}
      </section>
    </>}
    {action && <div className="modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeAction(); }}><div className="box" role="dialog" aria-modal="true" aria-labelledby="ownership-dialog-title">
      <h2 id="ownership-dialog-title">{modalTitle}</h2>
      {action.kind === 'verify' && <><p className="mut">Confirm the OR/CR and license match this applicant.{action.vehicle.competing_claims ? ` ${action.vehicle.competing_claims} other pending claim(s) for this plate will be rejected automatically.` : ''}</p><label htmlFor="owner-since">Owner since (violations before this date will not be shown to this driver)</label><input id="owner-since" type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} /><label htmlFor="ownership-remarks">Notes (optional)</label><input id="ownership-remarks" type="text" placeholder="e.g. OR/CR and license checked" value={remarks} onChange={(event) => setRemarks(event.target.value)} /></>}
      {action.kind === 'reject' && <><label htmlFor="ownership-remarks">Reason (the driver will see this)</label><textarea id="ownership-remarks" value={remarks} onChange={(event) => setRemarks(event.target.value)} required /></>}
      {action.kind === 'end' && <><p className="mut">Violations after today will no longer reach this driver. Earlier ones stay with them.</p><label htmlFor="ownership-remarks">Reason</label><input id="ownership-remarks" type="text" placeholder="e.g. vehicle sold" value={remarks} onChange={(event) => setRemarks(event.target.value)} /></>}
      {actionError && <div className="msg show" role="alert">{actionError}</div>}
      <form onSubmit={submitAction}><div className="row"><button className={action.kind === 'reject' || action.kind === 'end' ? 'danger' : 'pri'} disabled={busy}>{busy ? 'Saving…' : action.kind === 'verify' ? 'Verify' : action.kind === 'reject' ? 'Reject' : 'End ownership'}</button><button className="ghost" type="button" onClick={closeAction} disabled={busy}>Cancel</button></div></form>
    </div></div>}
  </div></>;
}
