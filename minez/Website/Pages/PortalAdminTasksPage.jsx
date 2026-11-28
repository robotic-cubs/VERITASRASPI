import React, { useEffect, useState } from 'react';
import { useConfirmation } from '../Components/ConfirmDialog.jsx';

const money = (amount, currency) => window.V.money(amount, currency);
const person = (value) => value ? <>{value.name || ''}<br /><small className="mut">{value.email || ''}{value.mobile ? ` · ${value.mobile}` : ''}</small></> : '—';
const badge = (value) => <span className={`b b-${({ Paid: 'g', Verified: 'g', Open: 'g', 'Under Review': 'o', Pending: 'o', Unpaid: 'r', Rejected: 'r', Waived: 'n', Upheld: 'r' })[value] || 'n'}`}>{value}</span>;

export default function PortalAdminTasksPage({ page }) {
  const [confirm, confirmDialog] = useConfirmation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [outcome, setOutcome] = useState('uphold');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [fineValues, setFineValues] = useState({});
  const [newType, setNewType] = useState('');
  const [newAmount, setNewAmount] = useState('');

  async function load() {
    setLoading(true); setError('');
    try {
      const [result, overview] = await Promise.all([
        window.V.api(`admin/${page}`, page === 'payments' ? {} : undefined),
        window.V.api('admin/overview').catch(() => null),
      ]);
      setData(result);
      if (page === 'fines') setFineValues(Object.fromEntries((result.fines || []).map((fine) => [fine.violation_type, fine.amount ?? ''])));
      if (overview) {
        for (const [id, count] of [['n-veh', overview.pending_vehicles], ['n-un', overview.unassigned_violations], ['n-pay', overview.payments_to_verify], ['n-dis', overview.open_disputes]]) {
          const node = document.getElementById(id);
          if (node) node.innerHTML = count ? `<span class="b b-warn">${Number(count)}</span>` : '';
        }
      }
    } catch (cause) { setError(cause.message || 'Could not load the administration page.'); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    load();
    const logout = async (event) => {
      if (!event.target.closest?.('#nav a[data-k="logout"]')) return;
      event.preventDefault();
      if (await confirm({ title: 'Log out?', message: 'Log out of VERITAS on this device?', confirmLabel: 'Log out', danger: true })) await window.V.logout('admin-login.html?out=1');
    };
    document.addEventListener('click', logout);
    const timer = setInterval(() => {
      const tag = document.activeElement?.tagName || '';
      if (!document.hidden && !action && !/input|textarea|select/i.test(tag)) load();
    }, 30000);
    return () => { document.removeEventListener('click', logout); clearInterval(timer); };
  }, [page, action, confirm]);

  async function saveAction(event) {
    event.preventDefault(); if (!action) return;
    setBusy(true); setActionError('');
    try {
      let path, body;
      if (action.kind === 'payment-verify' || action.kind === 'payment-reject') {
        path = 'admin/payments/decide';
        body = { payment_id: action.item.payment_id, decision: action.kind === 'payment-verify' ? 'verify' : 'reject', remarks };
      } else {
        path = 'admin/disputes/resolve';
        body = { dispute_id: action.item.dispute_id, outcome, note: remarks };
      }
      await window.V.api(path, body);
      setAction(null); window.V.toast('Saved.'); await load();
    } catch (cause) { setActionError(cause.message || 'Could not save this decision.'); }
    finally { setBusy(false); }
  }
  function openAction(kind, item) { setAction({ kind, item }); setRemarks(''); setOutcome('uphold'); setActionError(''); }
  async function saveFine(type, amount, add = false) {
    try { await window.V.api('admin/fines/set', { violation_type: type, amount }); window.V.toast('Saved.'); if (add) { setNewType(''); setNewAmount(''); } await load(); }
    catch (cause) { window.V.toast(cause.message, true); }
  }

  const title = ({ overview: 'Overview', payments: 'Payment Verification', disputes: 'Disputes', fines: 'Penalty Amounts' })[page] || 'Portal Administration';
  const modalTitle = action?.kind === 'payment-verify' ? `Verify payment ${money(action.item.amount, action.item.currency)}` : action?.kind === 'payment-reject' ? 'Reject this payment' : `Resolve dispute for ${action?.item.violation_id}`;
  if (loading) return <>{confirmDialog}<div className="pg"><section className="panel"><p className="mut">Loading {title.toLowerCase()}…</p></section></div></>;
  if (error) return <>{confirmDialog}<div className="pg"><section className="panel"><h2>Something went wrong</h2><p className="mut">{error}</p><button onClick={load}>Try again</button></section></div></>;

  return <>{confirmDialog}<div className="pg">
    <h1>{title}</h1>
    {page === 'overview' && <><p className="sub">What needs an administrator's attention.</p><div className="cards">
      <a className="card o" href="#/vehicles" style={{ textDecoration: 'none', color: 'inherit' }}><small>Ownership claims to verify</small><strong>{data.pending_vehicles}</strong></a>
      <a className="card o" href="#/payments" style={{ textDecoration: 'none', color: 'inherit' }}><small>Payments to verify</small><strong>{data.payments_to_verify}</strong></a>
      <a className="card o" href="#/disputes" style={{ textDecoration: 'none', color: 'inherit' }}><small>Open disputes</small><strong>{data.open_disputes}</strong></a>
      <a className="card r" href="#/unassigned" style={{ textDecoration: 'none', color: 'inherit' }}><small>Confirmed violations with no owner</small><strong>{data.unassigned_violations}</strong></a>
      <div className="card"><small>Driver accounts</small><strong>{data.users}</strong></div><div className="card"><small>Online checkouts in progress</small><strong>{data.pending_payments}</strong></div>
    </div><section className="panel"><h2>How violations reach a driver</h2><p className="mut" style={{ margin: 0 }}>A confirmed violation is shown to a driver only when its plate is in the vehicle registry <b>and</b> linked to an ownership claim that you verified, and the violation happened during that ownership period. Everything else stays here, in <a href="#/unassigned">Unassigned Violations</a>, and is never attached to another account.</p></section></>}

    {page === 'payments' && <><p className="sub">Mark a manual payment as paid only after you have matched the reference number to a real GCash, Maya or bank record. A screenshot alone is not proof.</p>
      {(() => { const payments = data.payments || []; const need = payments.filter((p) => p.status === 'Under Review' || (p.status === 'Pending' && p.provider === 'manual' && p.user_ref));
        const renderRows = (items) => items.length ? <div className="tw"><table><thead><tr><th>Transaction</th><th>Driver</th><th>Method</th><th>Amount</th><th>Evidence from driver</th><th>Status</th><th></th></tr></thead><tbody>{items.map((payment) => <tr key={payment.payment_id}>
          <td>{payment.txn_ref}<br /><small className="mut">{window.V.dt(payment.created_at)}</small></td><td>{person(payment.payer)}</td><td>{window.V.METHOD[payment.method] || payment.method}<br /><small className="mut">{payment.provider}</small></td>
          <td className="num"><b>{money(payment.amount, payment.currency)}</b><br /><small className="mut">{payment.violation_ids.length} violation{payment.violation_ids.length > 1 ? 's' : ''}</small></td>
          <td>{payment.user_ref ? <>Ref: <b>{payment.user_ref}</b><br /><small className="mut">Payer: {payment.payer_name || ''}</small></> : <span className="mut">no reference yet</span>}{payment.remarks && <><br /><small className="mut">{payment.remarks}</small></>}</td>
          <td>{badge(payment.status)}{payment.verified_by && <><br /><small className="mut">{payment.verified_by}</small></>}</td><td className="num">
            {!['Paid', 'Failed', 'Cancelled', 'Expired'].includes(payment.status) && <button className="sm pri" onClick={() => openAction('payment-verify', payment)}>Verify</button>}{['Under Review', 'Pending'].includes(payment.status) && <> <button className="sm danger" onClick={() => openAction('payment-reject', payment)}>Reject</button></>}
          </td></tr>)}</tbody></table></div> : <p className="mut">{items === need ? 'Nothing to verify.' : 'No payments yet.'}</p>;
        return <><section className="panel"><h2>Needs verification ({need.length})</h2>{renderRows(need)}</section><section className="panel"><h2>All payments</h2>{renderRows(payments)}</section></>;
      })()}</>}

    {page === 'disputes' && <><p className="sub">Drivers contest violations here. While a dispute is open, the driver cannot pay it.</p><section className="panel">
      {(data.disputes || []).length ? <div className="tw"><table><thead><tr><th>Violation</th><th>Plate</th><th>Driver</th><th>Driver's reason</th><th>Status</th><th></th></tr></thead><tbody>{data.disputes.map((dispute) => <tr key={dispute.dispute_id}>
        <td>{dispute.violation_id}<br /><small className="mut">{window.V.dt(dispute.created_at)}</small></td><td>{dispute.violation.plate_number}<br /><small className="mut">{dispute.violation.violation_type || ''} · {dispute.violation.date || ''} {dispute.violation.time || ''}</small></td><td>{person(dispute.user)}</td>
        <td style={{ maxWidth: 320, whiteSpace: 'pre-wrap' }}>{dispute.reason}{dispute.violation.evidence_url && <><br /><a href={dispute.violation.evidence_url} target="_blank" rel="noopener noreferrer">View evidence</a></>}</td>
        <td>{badge(dispute.status)}{dispute.resolved_by && <><br /><small className="mut">{dispute.resolved_by}<br />{dispute.resolution_note}</small></>}</td><td className="num">{dispute.status === 'Open' && <button className="sm pri" onClick={() => openAction('dispute', dispute)}>Resolve</button>}</td>
      </tr>)}</tbody></table></div> : <p className="mut">No disputes.</p>}
    </section></>}

    {page === 'fines' && <><p className="sub">Unconfigured violation types default to PHP 500. Set a type-specific amount to override it; a zero amount means the violation is not payable.</p><section className="panel">
      {(data.fines || []).length ? <div className="tw"><table><thead><tr><th>Violation type</th><th>Amount</th><th></th></tr></thead><tbody>{data.fines.map((fine) => <tr key={fine.violation_type}><td>{fine.violation_type}</td><td><input type="number" min="0" step="0.01" value={fineValues[fine.violation_type] ?? ''} placeholder="not set" aria-label={`Amount for ${fine.violation_type}`} style={{ maxWidth: 160 }} onChange={(event) => setFineValues((values) => ({ ...values, [fine.violation_type]: event.target.value }))} /></td><td className="num"><button className="sm pri" onClick={() => saveFine(fine.violation_type, fineValues[fine.violation_type])}>Save</button></td></tr>)}</tbody></table></div> : <p className="mut">No violation types yet. They appear here once a violation is recorded, or add one below.</p>}
      <div className="row"><input type="text" value={newType} placeholder="New violation type, e.g. Red-light" aria-label="New violation type" style={{ maxWidth: 280 }} onChange={(event) => setNewType(event.target.value)} /><input type="number" min="0" step="0.01" value={newAmount} placeholder="Amount" aria-label="Amount" style={{ maxWidth: 140 }} onChange={(event) => setNewAmount(event.target.value)} /><button className="pri" onClick={() => saveFine(newType, newAmount, true)}>Add</button></div>
    </section></>}

    {action && <div className="modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setAction(null); }}><div className="box" role="dialog" aria-modal="true" aria-labelledby="admin-action-title"><h2 id="admin-action-title">{modalTitle}</h2>
      {action.kind === 'payment-verify' && <p className="mut">{action.item.user_ref ? <>Driver's reference: <b>{action.item.user_ref}</b>. </> : null}Match it to the real transaction before continuing.</p>}
      {action.kind === 'dispute' && <><label htmlFor="dispute-outcome">Decision</label><select id="dispute-outcome" value={outcome} onChange={(event) => setOutcome(event.target.value)}><option value="uphold">Uphold the violation (driver must pay)</option><option value="waive">Waive the penalty</option></select></>}
      <form onSubmit={saveAction}><label htmlFor="admin-action-remarks">{action.kind === 'payment-verify' ? 'How did you verify it? (required, kept in the audit log)' : action.kind === 'payment-reject' ? 'Reason (required)' : "Explanation (the driver will see this)"}</label><textarea id="admin-action-remarks" placeholder={action.kind === 'payment-verify' ? 'e.g. Matched GCash statement, ref no. …' : action.kind === 'payment-reject' ? 'e.g. No such transfer found' : ''} value={remarks} onChange={(event) => setRemarks(event.target.value)} />
        {actionError && <div className="msg show" role="alert">{actionError}</div>}<div className="row"><button className={action.kind === 'payment-reject' ? 'danger' : 'pri'} disabled={busy}>{busy ? 'Saving…' : action.kind === 'payment-verify' ? 'Mark as paid' : action.kind === 'payment-reject' ? 'Reject' : 'Save decision'}</button><button className="ghost" type="button" onClick={() => setAction(null)} disabled={busy}>Cancel</button></div>
      </form>
    </div></div>}
  </div></>;
}


