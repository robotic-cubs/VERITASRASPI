import React, { useEffect, useState } from 'react';
import { useConfirmation } from '../Components/ConfirmDialog.jsx';

function plate(value) { return <span className="plate">{value || 'UNREAD'}</span>; }

export default function UnassignedViolationsPage() {
  const [confirm, confirmDialog] = useConfirmation();
  const [violations, setViolations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true); setError('');
    try {
      const result = await window.V.api('admin/unassigned');
      setViolations(Array.isArray(result.violations) ? result.violations : []);
      const overview = await window.V.api('admin/overview').catch(() => null);
      if (overview) {
        for (const [id, count] of [['n-veh', overview.pending_vehicles], ['n-un', overview.unassigned_violations], ['n-pay', overview.payments_to_verify], ['n-dis', overview.open_disputes]]) {
          const node = document.getElementById(id);
          if (node) node.innerHTML = count ? `<span class="b b-warn">${Number(count)}</span>` : '';
        }
      }
    } catch (cause) { setError(cause.message || 'Could not load unassigned violations.'); }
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
  }, [confirm]);

  return <>{confirmDialog}<div className="pg"><h1>Unassigned Violations</h1><p className="sub">Confirmed violations that cannot be shown to any driver. They are <b>not</b> attached to anyone. Follow up by verifying an ownership claim, or contact the registered owner.</p>
    {loading && <section className="panel"><p className="mut">Loading unassigned violations…</p></section>}
    {error && <section className="panel"><h2>Something went wrong</h2><p className="mut">{error}</p><button onClick={load}>Try again</button></section>}
    {!loading && !error && <section className="panel">{violations.length ? <div className="tw"><table><thead><tr><th>Reference</th><th>Plate</th><th>Violation</th><th>When</th><th>Location</th><th>Why it is not assigned</th></tr></thead><tbody>{violations.map((violation) => <tr key={violation.violation_id}>
      <td>{violation.violation_id}</td><td>{plate(violation.plate_number)}</td><td>{violation.violation_type}</td><td>{violation.date} {violation.time}</td><td>{violation.location || '-'}</td><td><span className="b b-warn">{violation.reason}</span></td>
    </tr>)}</tbody></table></div> : <p className="mut">Every confirmed violation is assigned to a verified owner.</p>}</section>}
  </div></>;
}
