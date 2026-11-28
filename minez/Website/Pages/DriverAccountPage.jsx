import React, { useEffect, useState } from 'react';
import { useConfirmation } from '../Components/ConfirmDialog.jsx';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (value, currency = 'PHP') => window.V?.money ? window.V.money(value, currency) : new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value || 0));
const badge = (value) => <span className="b">{value || 'Unknown'}</span>;
const plate = (value) => <strong className="plate">{value || '—'}</strong>;

export default function DriverAccountPage({ page = 'dashboard' }) {
  const [data, setData] = useState(() => page === 'dashboard' ? window.V?.cached?.('dashboard') || null : null);
  const [vehicles, setVehicles] = useState(() => window.V?.cached?.('vehicles')?.vehicles || []);
  const [loading, setLoading] = useState(() => !(page === 'dashboard' ? window.V?.cached?.('dashboard') : window.V?.cached?.('vehicles')));
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirmation();
  const withConfirmation = (content) => <>{content}{confirmDialog}</>;

  async function load() {
    setError('');
    try {
      if (!window.V.store.get()) { location.replace('/portal.html?page=login'); return; }
      if (page === 'dashboard') {
        const cachedSummary = window.V.cached?.('dashboard');
        if (cachedSummary) { setData(cachedSummary); setLoading(false); }
        else setLoading(true);
        const summaryRequest = window.V.api('dashboard').then(setData);
        const cachedVehicles = window.V.cached?.('vehicles');
        if (cachedVehicles) setVehicles(cachedVehicles.vehicles || []);
        window.V.api('vehicles').then((garage) => setVehicles(garage.vehicles || [])).catch(() => {});
        await summaryRequest;
        setLoading(false);
      } else {
        const cached = window.V.cached?.('vehicles');
        if (cached) { setVehicles(cached.vehicles || []); setLoading(false); }
        else setLoading(true);
        const result = await window.V.api('vehicles'); setVehicles(result.vehicles || []);
        setLoading(false);
      }
    } catch (cause) { setError(cause.message || 'Could not load your account.'); setLoading(false); }
  }
  useEffect(() => { load(); }, [page]);
  useEffect(() => {
    const logout = async (event) => {
      if (!event.target.closest?.('#nav a[data-k="logout"]')) return;
      event.preventDefault();
      if (await confirm({ title: 'Log out?', message: 'Log out of VERITAS on this device?', confirmLabel: 'Log out', danger: true })) await window.V.logout();
    };
    document.addEventListener('click', logout);
    return () => document.removeEventListener('click', logout);
  }, [confirm]);

  async function saveVehicle(event) {
    event.preventDefault(); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      if (dialog?.kind === 'edit') {
        await window.V.api('vehicles/update', { link_id: dialog.vehicle.link_id, color: form.get('color'), registration_expiry: form.get('registration_expiry') });
        window.V.toast('Vehicle updated.');
      } else {
        await window.V.api('vehicles/add', { plate_number: form.get('plate_number'), vehicle_type: form.get('vehicle_type'), color: form.get('color'), make: form.get('make'), model: form.get('model'), year: form.get('year'), or_number: form.get('or_number'), cr_number: form.get('cr_number'), registration_expiry: form.get('registration_expiry') });
        window.V.toast('Vehicle submitted for verification.');
      }
      setDialog(null); await load();
    } catch (cause) { setError(cause.message || 'Could not save the vehicle.'); }
    finally { setBusy(false); }
  }
  async function remove(vehicle) {
    if (!await confirm({ title: `Remove ${vehicle.plate_number}?`, message: 'Remove this vehicle from your account? Future violations for this plate will no longer appear here.', confirmLabel: 'Remove vehicle', danger: true })) return;
    try { await window.V.api('vehicles/remove', { link_id: vehicle.link_id }); window.V.toast('Vehicle removed.'); await load(); }
    catch (cause) { setError(cause.message || 'Could not remove the vehicle.'); }
  }
  function violations(plateNumber) { sessionStorage.setItem('veritas.driver.vehicle.filter', plateNumber || ''); location.hash = '#/violations'; }
  const edit = (v) => setDialog({ kind: 'edit', vehicle: v });
  const add = () => setDialog({ kind: 'add' });
  const vehicleForm = (v) => <div className="modal" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setDialog(null)}><div className="box" role="dialog" aria-modal="true" aria-labelledby="vehicle-dialog-title"><h2 id="vehicle-dialog-title">{v ? `Edit ${v.plate_number}` : 'Register a vehicle'}</h2><form onSubmit={saveVehicle}>
    {v ? <><label htmlFor="color">Color</label><input id="color" name="color" defaultValue={v.color || ''} /><label htmlFor="registration_expiry">Registration valid until</label><input id="registration_expiry" name="registration_expiry" type="date" defaultValue={v.registration_expiry || ''} /><p className="hint">To change the plate number or ownership documents, remove this vehicle and register it again.</p></> : <>
      <label htmlFor="plate_number">Plate number</label><input id="plate_number" name="plate_number" className="big" required placeholder="PXR 2418" autoCapitalize="characters" />
      <div className="grid2"><div><label htmlFor="vehicle_type">Vehicle type</label><select id="vehicle_type" name="vehicle_type">{['Car', 'Motorcycle', 'SUV', 'Van', 'Truck', 'Tricycle'].map((type) => <option key={type}>{type}</option>)}</select></div><div><label htmlFor="color">Color</label><input id="color" name="color" /></div></div>
      <div className="grid3"><div><label htmlFor="make">Make</label><input id="make" name="make" /></div><div><label htmlFor="model">Model</label><input id="model" name="model" /></div><div><label htmlFor="year">Year</label><input id="year" name="year" inputMode="numeric" maxLength="4" /></div></div>
      <div className="grid2"><div><label htmlFor="or_number">Official Receipt (OR) no.</label><input id="or_number" name="or_number" /></div><div><label htmlFor="cr_number">Certificate of Registration (CR) no.</label><input id="cr_number" name="cr_number" /></div></div>
      <label htmlFor="registration_expiry">Registration valid until (optional)</label><input id="registration_expiry" name="registration_expiry" type="date" /><p className="hint">An administrator checks your OR/CR before the vehicle is linked to your account.</p></>}
      <div className="row"><button className="pri" disabled={busy}>{busy ? 'Saving…' : v ? 'Save changes' : 'Register vehicle'}</button><button className="ghost" type="button" onClick={() => setDialog(null)}>Cancel</button></div></form></div></div>;

  if (page === 'dashboard') {
    if (error && !data) return withConfirmation(<div className="pg"><div className="panel"><h1>Dashboard</h1><p className="msg show">{error}</p><button onClick={load}>Try again</button></div></div>);
    if (!data) return withConfirmation(<div className="pg"><div className="panel"><p className="mut">Loading your dashboard…</p></div></div>);
    const recent = data.recent || [];
    const featured = vehicles.find((v) => v.verification_status === 'Verified') || vehicles[0];
    const firstName = (data.user?.full_name || 'driver').split(' ')[0];
    const unpaidCount = data.unpaid?.count ?? 0;
    return withConfirmation(<div className="pg portal-home">
      <header className="portal-welcome"><div><span className="eyebrow">VERITAS · DRIVER ACCOUNT</span><h1>Good to see you, {esc(firstName)}.</h1><p className="sub">Your vehicle records, road activity and account status, together in one place.</p></div><a className="welcome-link" href="/portal.html?page=app#/profile">Account settings <span aria-hidden="true">↗</span></a></header>
      {error && <p className="msg show">{error}</p>}
      {data.vehicles?.pending > 0 && <div className="note info portal-notice"><b>{data.vehicles.pending} vehicle{data.vehicles.pending > 1 ? 's' : ''} awaiting verification.</b> Your ownership documents are being checked. Confirmed vehicles will appear here when approved.</div>}
      <section className="portal-feature" aria-label="Vehicle overview">
        <div className="feature-copy"><span className="eyebrow">YOUR GARAGE · {vehicles.length} VEHICLE{vehicles.length === 1 ? '' : 'S'}</span>
          {featured ? <><h2>{esc([featured.make, featured.model].filter(Boolean).join(' ') || 'Your vehicle')}</h2><p className="feature-meta">{esc(featured.year || featured.vehicle_type || 'Registered vehicle')}{featured.color ? ` · ${esc(featured.color)}` : ''}</p><div className="feature-plate">{plate(featured.plate_number)}<span className={`b ${featured.verification_status === 'Verified' ? 'b-g' : featured.verification_status === 'Rejected' ? 'b-r' : 'b-o'}`}>{esc(featured.verification_status || 'Pending')}</span></div><p className="feature-state">{featured.verification_status === 'Verified' ? `Registration status: ${esc(featured.registry_status || 'recorded')}` : 'Ownership review in progress'}{featured.registration_expiry ? ` · Valid to ${esc(featured.registration_expiry)}` : ''}</p></> : <><h2>Your garage starts here.</h2><p className="feature-meta">Register a vehicle to keep its status and traffic records close at hand.</p><button className="pri" onClick={add}>Register a vehicle <span aria-hidden="true">＋</span></button></>}
          <div className="feature-actions">{featured && <><button className="sm" onClick={() => violations(featured.plate_number)}>View vehicle activity</button><button className="sm" onClick={() => edit(featured)}>Edit details</button></>}{vehicles.length > 1 && <a href="/portal.html?page=app#/vehicles">See all vehicles</a>}</div>
        </div><div className="feature-mark" aria-hidden="true"><div className="road-orbit orbit-one"></div><div className="road-orbit orbit-two"></div><div className="road-core"><span>V</span></div><div className="feature-coordinate">08° 27′ N<br/>124° 38′ E</div><div className="feature-tag">MOBILITY<br/>RECORD / 01</div></div>
      </section>
      <section className="overview-strip" aria-label="Account overview"><div><span>Registered</span><strong>{data.vehicles?.total ?? 0}</strong><small>{data.vehicles?.verified ?? 0} verified{data.vehicles?.pending ? ` · ${data.vehicles.pending} pending` : ''}</small></div><div><span>Violation record</span><strong>{data.violations?.total ?? 0}</strong><small>{data.violations?.disputed ? `${data.violations.disputed} under dispute` : 'Confirmed records'}</small></div><div className={unpaidCount ? 'attention' : ''}><span>Outstanding penalties</span><strong>{money(data.unpaid?.amount, data.currency)}</strong><small>{unpaidCount ? `${unpaidCount} awaiting payment` : 'No unpaid penalties'}</small></div><div><span>Paid to date</span><strong>{money(data.paid?.amount, data.currency)}</strong><small>{data.paid?.count ?? 0} settled record{data.paid?.count === 1 ? '' : 's'}</small></div></section>
      <div className="home-columns"><section className="activity-section"><div className="section-heading"><div><span className="eyebrow">ON THE RECORD</span><h2>Recent activity</h2></div><a href="/portal.html?page=app#/violations">Full history <span aria-hidden="true">→</span></a></div>
        {recent.length ? <ol className="activity-list">{recent.map((v) => <li key={v.violation_id}><button className="activity-entry" onClick={() => violations(v.plate_number)}><span className="activity-date">{window.V?.date?.(v.occurred_at) || v.occurred_at}</span><span className="activity-mark" aria-hidden="true"></span><span className="activity-details"><strong>{esc(v.violation_type || 'Traffic record')}</strong><small>{plate(v.plate_number)} · {esc(v.violation_id)}</small></span><span className="activity-value">{money(v.amount, v.currency)}<small>{esc(v.status || 'Recorded')}</small></span><span className="activity-arrow" aria-hidden="true">↗</span></button></li>)}</ol> : <div className="portal-empty"><span className="empty-symbol" aria-hidden="true">⌁</span><div><strong>A clear road record.</strong><p>No violations have been recorded for your vehicles.</p></div></div>}
      </section><aside className="home-rail"><span className="eyebrow">ACCOUNT PULSE</span><h2>{unpaidCount ? 'A payment needs your attention.' : 'You’re up to date.'}</h2><p>{unpaidCount ? `${unpaidCount} penalty record${unpaidCount === 1 ? '' : 's'} totaling ${money(data.unpaid?.amount, data.currency)} ${unpaidCount === 1 ? 'is' : 'are'} unpaid.` : 'There are no unpaid penalties on your account right now.'}</p>{unpaidCount > 0 && <a className="rail-action" href="/portal.html?page=app#/violations">Review and pay penalties <span aria-hidden="true">→</span></a>}<div className="rail-rule"></div><span className="eyebrow">QUICK ACCESS</span><nav className="quick-links" aria-label="Portal shortcuts"><a href="/portal.html?page=app#/vehicles"><span>01</span>My vehicles <b aria-hidden="true">↗</b></a><a href="/portal.html?page=app#/violations"><span>02</span>Violation history <b aria-hidden="true">↗</b></a><a href="/portal.html?page=app#/payments"><span>03</span>Payment history <b aria-hidden="true">↗</b></a><a href="/portal.html?page=app#/profile"><span>04</span>Profile &amp; settings <b aria-hidden="true">↗</b></a></nav></aside></div>
      {dialog && vehicleForm(dialog.kind === 'edit' ? dialog.vehicle : null)}</div>);
  }

  return withConfirmation(<div className="pg driver-page"><header className="page-intro"><div><span className="eyebrow">YOUR GARAGE</span><h1>My vehicles</h1><p className="sub">Registration status, ownership review and activity for every vehicle linked to your account.</p></div><button className="pri" onClick={add}>Register a vehicle <span aria-hidden="true">＋</span></button></header>{error && <p className="msg show">{error}</p>}
    {vehicles.length ? <div className="vehicle-list">{vehicles.map((v, i) => <article className="vehicle-row" key={v.link_id}><div className="vehicle-index">0{i + 1}</div><div className="vehicle-identity"><span className="eyebrow">{esc(v.vehicle_type || 'REGISTERED VEHICLE')}{v.color ? ` · ${esc(v.color)}` : ''}</span><h2>{esc([v.make, v.model].filter(Boolean).join(' ') || 'Vehicle')}</h2><p>{esc(v.year || 'Year not provided')}{v.registration_expiry ? ` · Valid to ${esc(v.registration_expiry)}` : ''}</p></div><div className="vehicle-plate">{plate(v.plate_number)}</div><div className="vehicle-status"><small>OWNERSHIP REVIEW</small>{badge(v.verification_status)}{v.remarks && <p>{esc(v.remarks)}</p>}</div><div className="vehicle-status"><small>REGISTRATION</small><strong>{esc(v.registry_status || 'Status unavailable')}</strong>{v.registration_expiry && <p>Expires {esc(v.registration_expiry)}</p>}</div><div className="vehicle-count"><strong>{v.violation_count ?? 0}</strong><span>records</span>{v.unpaid_count > 0 && <small>{v.unpaid_count} unpaid</small>}</div><div className="vehicle-actions"><button className="sm" onClick={() => violations(v.plate_number)}>Activity</button><button className="sm" onClick={() => edit(v)}>Edit</button><button className="sm danger" onClick={() => remove(v)}>Remove</button></div></article>)}</div> : <div className="portal-empty large-empty"><span className="empty-symbol" aria-hidden="true">⌁</span><div><strong>{loading ? 'Loading your garage…' : 'Your garage is ready when you are.'}</strong><p>{loading ? 'Vehicle records will appear here.' : 'Add a vehicle to connect its registration status and traffic records to your account.'}</p>{!loading && <button className="pri" onClick={add}>Register your first vehicle</button>}</div></div>}
    <p className="section-footnote">Ownership documents are reviewed before a vehicle is linked. Traffic records appear after registration is confirmed.</p>{dialog && vehicleForm(dialog.kind === 'edit' ? dialog.vehicle : null)}</div>);
}
