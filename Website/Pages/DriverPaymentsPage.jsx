import React, { useEffect, useState } from 'react';
import { useConfirmation } from '../Components/ConfirmDialog.jsx';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (v, c) => window.V?.money ? window.V.money(v, c) : (v == null ? 'Pending assessment' : `${c || 'PHP'} ${Number(v).toFixed(2)}`);
const statusClass = (s) => ({ Paid: 'b-g', 'Under Review': 'b-o', Pending: 'b-o', Failed: 'b-r', Cancelled: 'b-n', Expired: 'b-n' }[s] || 'b-n');

export default function DriverPaymentsPage({ returnId = '' }) {
  const [payments, setPayments] = useState([]); const [instructions, setInstructions] = useState(''); const [error, setError] = useState('');
  const [busy, setBusy] = useState(''); const [manual, setManual] = useState(null); const [reference, setReference] = useState(''); const [payer, setPayer] = useState('');
  const [receipt, setReceipt] = useState(null); const [returnStatus, setReturnStatus] = useState(null);
  const [confirm, confirmDialog] = useConfirmation();
  async function load() {
    setError('');
    try { if (!window.V.store.get()) { location.replace('/portal.html?page=login'); return; } const result = await window.V.api('payments'); setPayments(result.payments || []); setInstructions(result.instructions || ''); }
    catch (cause) { setError(cause.message || 'Could not load payments.'); }
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const logout = async (event) => {
      if (!event.target.closest?.('#nav a[data-k="logout"]')) return;
      event.preventDefault();
      if (await confirm({ title: 'Log out?', message: 'Log out of VERITAS on this device?', confirmLabel: 'Log out', danger: true })) await window.V.logout();
    };
    document.addEventListener('click', logout);
    return () => document.removeEventListener('click', logout);
  }, []);
  useEffect(() => {
    if (!returnId) return;
    let cancelled = false; let timer;
    let attempt = 0;
    const check = async () => {
      try {
        const result = (await window.V.api('payments/verify', { payment_id: returnId })).payment;
        if (cancelled) return;
        setReturnStatus(result);
        if (result.status === 'Pending' && attempt < 5) { attempt += 1; timer = setTimeout(check, 3000); }
        else if (result.status === 'Paid') load();
      } catch (cause) { if (!cancelled) setError(cause.message || 'Could not check payment status.'); }
    };
    check(); return () => { cancelled = true; clearTimeout(timer); };
  }, [returnId]);
  async function showReceipt(id) {
    setBusy(id); setError('');
    try { const result = await window.V.api('payments/receipt', { payment_id: id }); setReceipt(result.receipt); }
    catch (cause) { setError(cause.message || 'Could not load the receipt.'); }
    finally { setBusy(''); }
  }
  async function checkStatus(payment) {
    setBusy(payment.payment_id); setError('');
    try { const result = (await window.V.api('payments/verify', { payment_id: payment.payment_id })).payment; window.V.toast(result.status === 'Paid' ? 'Payment confirmed.' : `Payment status: ${result.status}.`); await load(); }
    catch (cause) { setError(cause.message || 'Could not check payment status.'); }
    finally { setBusy(''); }
  }
  async function cancel(payment) {
    if (!await confirm({ title: 'Cancel this payment?', message: 'Only cancel this payment if you have not paid. If you already sent the money, leave it open so an administrator can verify it.', confirmLabel: 'Cancel payment', danger: true })) return;
    setBusy(payment.payment_id); setError('');
    try { const result = await window.V.api('payments/cancel', { payment_id: payment.payment_id }); window.V.toast(result.note || 'Payment cancelled.'); await load(); }
    catch (cause) { setError(cause.message || 'Could not cancel the payment.'); }
    finally { setBusy(''); }
  }
  async function submitReference(event) {
    event.preventDefault(); if (!manual) return; setBusy(manual.payment_id); setError('');
    try { await window.V.api('payments/submit_ref', { payment_id: manual.payment_id, user_ref: reference, payer_name: payer }); setManual(null); setReference(''); window.V.toast('Submitted. An administrator will verify your payment.'); await load(); }
    catch (cause) { setError(cause.message || 'Could not submit the payment reference.'); }
    finally { setBusy(''); }
  }
  const receiptHtml = receipt ? `<div class="receipt"><h3>VERITAS</h3><div>INTELLIGENT TRAFFIC MANAGEMENT SYSTEM · OFFICIAL PAYMENT RECEIPT</div><table><tbody><tr><th>Receipt no.</th><td>${esc(receipt.receipt_no)}</td><th>Date paid</th><td>${esc(window.V?.dt?.(receipt.paid_at))}</td></tr><tr><th>Transaction ref.</th><td>${esc(receipt.txn_ref)}</td><th>Method</th><td>${esc(window.V?.METHOD?.[receipt.method] || receipt.method)}</td></tr><tr><th>Paid by</th><td>${esc(receipt.payer)}</td><th>${receipt.verified_via === 'provider' ? 'Provider ref.' : 'Payer ref.'}</th><td>${esc(receipt.provider_ref || '—')}</td></tr><tr><th>Verified by</th><td colSpan="3">${receipt.verified_via === 'provider' ? 'Payment provider (automatic)' : 'Authorized administrator'}</td></tr></tbody></table><table><thead><tr><th>Reference</th><th>Violation</th><th>Plate</th><th>When</th><th>Amount</th></tr></thead><tbody>${(receipt.items || []).map((item) => `<tr><td>${esc(item.violation_id)}</td><td>${esc(item.violation_type)}</td><td>${esc(item.plate_number)}</td><td>${esc(item.date)} ${esc(item.time)}</td><td>${item.amount == null ? '' : esc(money(item.amount, receipt.currency))}</td></tr>`).join('')}</tbody></table><div class="tot">Total paid: ${esc(money(receipt.amount, receipt.currency))}</div></div>` : '';
  const downloadReceipt = () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>VERITAS receipt ${esc(receipt?.receipt_no)}</title><style>body{font:14px Arial,sans-serif;max-width:800px;margin:24px auto;color:#1b2430}table{width:100%;border-collapse:collapse;margin:16px 0}td,th{padding:8px;border-bottom:1px solid #d6dde2;text-align:left}h3{letter-spacing:.14em}.tot{text-align:right;font-size:20px;font-weight:bold}</style></head><body>${receiptHtml}</body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `VERITAS-receipt-${receipt?.receipt_no || 'payment'}.html`; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const totalPaid = payments.filter((payment) => payment.status === 'Paid').reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const pendingCount = payments.filter((payment) => ['Pending', 'Under Review'].includes(payment.status)).length;
  return <>{confirmDialog}<div className="pg driver-page payments-page"><header className="page-intro"><div><span className="eyebrow">ACCOUNT LEDGER</span><h1>Payments</h1><p className="sub">Review your payment activity, continue a transfer or retrieve a verified receipt.</p></div></header>{error && <div className="msg show" role="alert">{error}<button className="sm" onClick={() => setError('')}>Dismiss</button></div>}
    <section className="ledger-summary"><div><span>Payments recorded</span><strong>{payments.length}</strong></div><div><span>Confirmed total</span><strong>{money(totalPaid)}</strong></div><div><span>Awaiting review</span><strong>{pendingCount}</strong></div><p>Payment records update after confirmation by the payment provider or an administrator.</p></section>
    {returnId && <div className="panel" aria-live="polite">{!returnStatus ? <p>Checking your payment with the provider…</p> : returnStatus.status === 'Paid' ? <><h2>Payment confirmed</h2><p>{money(returnStatus.amount, returnStatus.currency)} · receipt {esc(returnStatus.receipt_no)}</p><button className="pri" onClick={() => showReceipt(returnId)}>View receipt</button></> : returnStatus.status === 'Under Review' ? <><h2>Payment needs a check</h2><p>The provider’s record did not match this payment exactly, so an administrator will review it. You do not need to pay again.</p></> : returnStatus.status === 'Pending' ? <><h2>Not confirmed yet</h2><p>We could not confirm the payment yet. It may take a few minutes to update. You can also check its status below.</p></> : <><h2>Payment {esc(returnStatus.status?.toLowerCase())}</h2><p>No payment was recorded.</p></>}</div>}
    <div className="ledger-surface">{payments.length ? <div className="payment-list">{payments.map((payment) => <article className="payment-row" key={payment.payment_id}><div className="payment-glyph" aria-hidden="true">↗</div><div className="payment-main"><strong>{esc(payment.txn_ref)}</strong><span>{window.V?.dt?.(payment.created_at)} · {esc(window.V?.METHOD?.[payment.method] || payment.method)}</span></div><div className="payment-detail"><strong>{money(payment.amount, payment.currency)}</strong><span>{payment.violation_ids?.length || 0} linked violation{payment.violation_ids?.length === 1 ? '' : 's'}</span></div><div className="payment-state"><span className={`b ${statusClass(payment.status)}`}>{esc(payment.status)}</span><small>{payment.status === 'Under Review' ? 'Awaiting administrator review' : payment.status === 'Paid' ? payment.verified_via === 'provider' ? 'Provider confirmed' : 'Administrator verified' : 'Payment not yet confirmed'}</small></div><div className="payment-actions">{payment.status === 'Paid' && <button className="sm pri" disabled={busy === payment.payment_id} onClick={() => showReceipt(payment.payment_id)}>Receipt</button>}{payment.status === 'Pending' && payment.checkout_url && <a href={payment.checkout_url}><button className="sm pri">Continue</button></a>}{payment.status === 'Pending' && payment.provider === 'manual' && <button className="sm pri" onClick={() => { setManual(payment); setReference(''); setPayer(''); }}>I have paid</button>}{payment.status === 'Pending' && payment.provider !== 'manual' && <button className="sm" disabled={busy === payment.payment_id} onClick={() => checkStatus(payment)}>{busy === payment.payment_id ? 'Checking…' : 'Check status'}</button>}{payment.status === 'Pending' && <button className="sm danger" disabled={busy === payment.payment_id} onClick={() => cancel(payment)}>Cancel</button>}</div></article>)}</div> : <div className="portal-empty large-empty"><span className="empty-symbol" aria-hidden="true">₱</span><div><strong>Your ledger is ready.</strong><p>No payments have been recorded. Start from your violation history when a penalty is ready to pay.</p><a className="inline-action" href="/portal.html?page=app#/violations">Review violation history <span aria-hidden="true">→</span></a></div></div>}</div>
    {manual && <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && setManual(null)}><div className="box" role="dialog" aria-modal="true" aria-labelledby="manual-payment-title"><h2 id="manual-payment-title">Complete your payment</h2><p>Send <b>{money(manual.amount, manual.currency)}</b> using online banking, then enter the actual reference from your bank receipt.</p><div className="panel"><small>VERITAS placeholder transaction number</small><p><b>{esc(manual.txn_ref)}</b></p>{instructions ? <p style={{ whiteSpace: 'pre-wrap' }}>{instructions}</p> : <p className="mut">Bank transfer details will be provided by the administrator.</p>}<p className="hint">Include the VERITAS number in your transfer notes if your bank allows it. Enter the bank’s actual transaction reference below.</p></div><form onSubmit={submitReference}><label htmlFor="payment-user-reference">Bank transfer reference number</label><input id="payment-user-reference" required maxLength="40" value={reference} onChange={(e) => setReference(e.target.value)} /><label htmlFor="payment-payer">Name of the person who paid</label><input id="payment-payer" required value={payer} onChange={(e) => setPayer(e.target.value)} /><p className="note info">An administrator checks the bank reference before marking the payment paid.</p><div className="row"><button className="pri" disabled={!!busy}>{busy ? 'Submitting…' : 'Submit for verification'}</button><button className="ghost" type="button" onClick={() => setManual(null)}>I will do this later</button></div></form></div></div>}
    {receipt && <div className="modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && setReceipt(null)}><div className="box wide" role="dialog" aria-modal="true" aria-labelledby="receipt-title"><h2 id="receipt-title">Payment receipt</h2><div dangerouslySetInnerHTML={{ __html: receiptHtml }} /><div className="row"><button className="pri" onClick={() => window.print()}>Print / Save as PDF</button><button onClick={downloadReceipt}>Download receipt</button><button className="ghost" onClick={() => setReceipt(null)}>Close</button></div></div></div>}
  </div></>;
}


