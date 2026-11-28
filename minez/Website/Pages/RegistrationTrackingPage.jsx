import React, { useEffect, useMemo, useState } from 'react';
import { reactEntryForHref } from '../Functions/legacyRoutes.js';

const STATUS_NOTE = {
  Pending: 'Awaiting administrator verification.',
  Verified: 'Verified. This vehicle is linked to your account.',
  Rejected: 'Rejected.',
};

export default function RegistrationTrackingPage() {
  const [phase, setPhase] = useState('gate');
  const [vehicles, setVehicles] = useState([]);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), 200);
    return () => clearTimeout(timer);
  }, [query]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await window.V.api('vehicles');
      setVehicles(Array.isArray(result.vehicles) ? result.vehicles : []);
    } catch (cause) {
      setError(cause.message || 'Could not load your registrations.');
    } finally { setLoading(false); }
  }

  useEffect(() => {
    if (!window.V?.store.get()) {
      setPhase('out');
      return;
    }
    setPhase('in');
    load();
  }, []);

  const rows = useMemo(() => vehicles.filter((vehicle) => {
    if (status && vehicle.verification_status !== status) return false;
    if (!debouncedQuery) return true;
    return [vehicle.plate_number, vehicle.link_id, vehicle.make, vehicle.model]
      .join(' ').toLowerCase().includes(debouncedQuery);
  }), [vehicles, status, debouncedQuery]);

  const goToLogin = (event) => {
    const target = reactEntryForHref(event.currentTarget.href, document.baseURI);
    if (!target) return;
    event.preventDefault();
    location.assign(target);
  };

  return <div className="pg">
    <h1>Track your registration</h1>
    <p className="sub">The current status of every vehicle you registered, as recorded by VERITAS staff.</p>
    {phase === 'gate' && <div id="gate" className="panel"><p className="empty" role="status"><span className="spin" />Checking your session…</p></div>}
    {phase === 'out' && <div id="out" className="panel">
      <h2>Log in to see your registrations</h2>
      <p className="mut">For your privacy, status is shown only for vehicles registered under your own account.</p>
      <div className="row"><a className="btn primary" href="/login.html?next=track.html" onClick={goToLogin}>Log in</a><a className="btn" href="/portal.html?page=signup">Create an account</a></div>
    </div>}
    {phase === 'in' && <div id="main2">
      <div className="row" style={{ marginTop: 0 }}>
        <div style={{ flex: 1, minWidth: 200 }}><label htmlFor="q" className="hint" style={{ margin: 0 }}>Search by plate, reference, make or model</label><input type="search" id="q" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        <div><label htmlFor="st" className="hint" style={{ margin: 0 }}>Status</label><select id="st" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All</option><option>Pending</option><option>Verified</option><option>Rejected</option></select></div>
        <button type="button" id="refresh" style={{ alignSelf: 'end' }} onClick={load}>Refresh</button>
      </div>
      <div className="tbl-wrap" style={{ marginTop: 12 }}><div id="list" aria-live="polite">
        {loading ? <p className="empty" role="status"><span className="spin" />Loading…</p>
          : error ? <p className="empty" role="alert">{error}</p>
            : vehicles.length === 0 ? <p className="empty">You have not registered a vehicle yet. <a href="/register.html">Register your vehicle</a>.</p>
              : rows.length === 0 ? <p className="empty">No registrations match your search.</p>
                : <table><thead><tr><th>Reference</th><th>Plate</th><th>Vehicle</th><th>Submitted</th><th>Status</th><th>Decision</th></tr></thead><tbody>
                  {rows.map((vehicle, index) => <tr key={vehicle.link_id || `${vehicle.plate_number}-${index}`}>
                    <td>{window.V.esc(vehicle.link_id)}</td>
                    <td><span dangerouslySetInnerHTML={{ __html: window.V.plate(vehicle.plate_number) }} /></td>
                    <td>{window.V.esc([vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' '))}<br /><small className="mut">{window.V.esc(vehicle.vehicle_type)}{vehicle.color ? ` · ${window.V.esc(vehicle.color)}` : ''}</small></td>
                    <td>{window.V.date(vehicle.added)}</td>
                    <td><span dangerouslySetInnerHTML={{ __html: window.V.badge(vehicle.verification_status) }} /></td>
                    <td>{vehicle.decided_at && <>{window.V.date(vehicle.decided_at)}<br /></>}<small className="mut">{window.V.esc(vehicle.verification_status === 'Rejected' && vehicle.remarks ? vehicle.remarks : STATUS_NOTE[vehicle.verification_status] || '')}</small></td>
                  </tr>)}
                </tbody></table>}
      </div></div>
    </div>}
  </div>;
}
