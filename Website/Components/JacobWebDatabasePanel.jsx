import React, { useCallback, useEffect, useMemo, useState } from 'react';
import '../Styles/admin-vehicle-database-page.css';

const apiOrigin = () => String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const prettyTime = (value) => {
  if (!value) return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function JacobWebDatabasePanel() {
  const [records, setRecords] = useState([]);
  const [view, setView] = useState('approvals');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${apiOrigin()}/api/database/leanbots`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || `Database returned HTTP ${response.status}`);
      setRecords(Array.isArray(result.records) ? result.records : []);
    } catch (err) {
      setError(err.message || 'Jacob’s database service is unavailable.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return records;
    return records.filter(record => [record.leanbot_id, record.plate, record.last_zone, record.approval]
      .some(value => String(value || '').toLowerCase().includes(q)));
  }, [records, query]);
  const pendingCount = records.filter(record => (record.approval || 'pending') === 'pending').length;

  const setApproval = async (record, approval) => {
    const id = String(record.leanbot_id || '');
    if (!id || busyId) return;
    setBusyId(id);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${apiOrigin()}/api/database/leanbots/${encodeURIComponent(id)}/approval`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approval }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || `Approval update returned HTTP ${response.status}`);
      setRecords(current => current.map(item => String(item.leanbot_id) === id ? { ...item, approval: result.approval } : item));
      setNotice(`${id} marked ${result.approval}.`);
    } catch (err) { setError(err.message || 'Could not update the Jacob database record.'); }
    finally { setBusyId(''); }
  };

  return <section className="jacob-db-panel" aria-labelledby="jacob-db-title">
    <header className="jacob-db-header">
      <div><span className="jacob-db-kicker">SECONDARY DATABASE</span><h2 id="jacob-db-title">Jacob Web Database</h2><p>Independent Leanbot records and review decisions.</p></div>
      <span className="jacob-db-storage">LOCAL SQLITE</span>
    </header>
    <p className="jacob-db-description">Live TOPDOWN records sync into a separate SQLite file. Approvals here do not change the original VERITAS Vehicle Database.</p>
    {error && <div className="jacob-db-message error" role="alert">{error}</div>}
    {notice && <div className="jacob-db-message" role="status">{notice}</div>}
    <div className="jacob-db-toolbar">
      <div className="jacob-db-tabs" role="tablist" aria-label="Jacob database views">
        <button type="button" role="tab" aria-selected={view === 'approvals'} className={view === 'approvals' ? 'active' : ''} onClick={() => setView('approvals')}>Review <b>{pendingCount}</b></button>
        <button type="button" role="tab" aria-selected={view === 'records'} className={view === 'records' ? 'active' : ''} onClick={() => setView('records')}>Records <b>{records.length}</b></button>
      </div>
      <button type="button" className="jacob-db-refresh" onClick={refresh} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
    </div>
    {view === 'records' && <label className="jacob-db-search">Search records<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Leanbot, plate, zone…" /></label>}
    {view === 'approvals' && <div className="jacob-db-review-note"><strong>{pendingCount} pending review</strong><span>Approve or reject a record; the decision is stored in Jacob’s SQLite database.</span></div>}
    <div className="jacob-db-table-wrap">
      <table className="jacob-db-table">
        <thead><tr><th>Leanbot</th><th>Plate</th><th>Last zone</th><th>Approval</th>{view === 'records' ? <th>Last seen</th> : <th>Review action</th>}</tr></thead>
        <tbody>{filtered.map(record => {
          const id = String(record.leanbot_id || record.id || '');
          const approval = record.approval || 'pending';
          return <tr key={id}>
            <td><strong>{id || '–'}</strong></td>
            <td>{record.plate || '–'}</td>
            <td>{record.last_zone || '–'}</td>
            <td><span className={`jacob-db-badge ${approval}`}>{approval}</span></td>
            {view === 'records' ? <td>{prettyTime(record.last_seen)}</td> : <td><div className="jacob-db-actions">
              <button type="button" className="approve" disabled={Boolean(busyId) || approval === 'approved'} onClick={() => setApproval(record, 'approved')}>{busyId === id ? 'Saving…' : 'Approve'}</button>
              <button type="button" className="reject" disabled={Boolean(busyId) || approval === 'rejected'} onClick={() => setApproval(record, 'rejected')}>{busyId === id ? 'Saving…' : 'Reject'}</button>
              {approval !== 'pending' && <button type="button" className="reset" disabled={Boolean(busyId)} onClick={() => setApproval(record, 'pending')}>Reset</button>}
            </div></td>}
          </tr>;
        })}{!filtered.length && <tr><td className="jacob-db-empty" colSpan={5}>{loading ? 'Loading Jacob database…' : error ? 'Records unavailable.' : query ? 'No records match this search.' : 'No Leanbot records yet. They will appear when the TOPDOWN camera sends detections.'}</td></tr>}</tbody>
      </table>
    </div>
    <footer className="jacob-db-footer">Separate file: <code>jacob_veritas.sqlite3</code> · {records.length} stored record{records.length === 1 ? '' : 's'}</footer>
  </section>;
}
