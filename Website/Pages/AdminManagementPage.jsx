import React, { useCallback, useEffect, useState } from 'react';
import '../Styles/admin-management-page.css';

const blankForm = { email: '', first_name: '', last_name: '', password: '' };
const when = (value) => {
  if (!value) return '–';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric' });
};
const roleLabel = (role) => role === 'super_admin' ? 'Super administrator' : role === 'admin' ? 'Administrator' : role || '–';

export default function AdminManagementPage() {
  const [me, setMe] = useState(null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(blankForm);
  const [confirmation, setConfirmation] = useState(null);

  const api = useCallback(async (path, body = {}) => {
    return window.V.api(path, body, { noRedirect: true });
  }, []);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    setError('');
    try {
      const [identity, result] = await Promise.all([api('admin/me'), api('admin/admins')]);
      setMe(identity);
      setRows(result.admins || []);
      if (identity.must_change_pw) setNotice('You are still using an initial password. Change it in your driver profile.');
    } catch (cause) {
      if (cause.code === 'auth' || cause.code === 'forbidden' || cause.status === 401 || cause.status === 403) {
        try { sessionStorage.removeItem('veritas.portal.token'); } catch {}
        location.replace('/portal.html?page=admin-login&expired=1&to=admin');
      } else setError(cause.message || 'Could not load administrator accounts.');
    } finally { setLoading(false); }
  }, [api]);

  useEffect(() => {
    load(true);
    const timer = setInterval(() => {
      if (document.hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
      load(false);
    }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  async function create(event) {
    event.preventDefault();
    if (busy || !form.email.trim() || !form.first_name.trim() || !form.last_name.trim()) return;
    setConfirmation({ type: 'create', title: `Create administrator account for ${form.email}?`, body: form.password ? 'The new account will be created with the initial password you entered.' : 'A temporary password will be emailed to this address. The new administrator must verify their email and change that password at first sign-in.', confirmLabel: 'Create administrator', tone: 'pri' });
  }

  async function confirmCreate() {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api('admin/admins/create', { email: form.email.trim(), first_name: form.first_name.trim(), last_name: form.last_name.trim(), password: form.password });
      setNotice(result.emailed ? 'Administrator created. A temporary password was emailed.' : 'Administrator created. Give them the password you set; they must verify their email at first sign-in.');
      setForm(blankForm);
      await load(false);
    } catch (cause) {
      if (cause.code === 'auth' || cause.code === 'forbidden') location.replace('/portal.html?page=admin-login&expired=1&to=admin');
      else setError(`Not created: ${cause.message}`);
    } finally { setBusy(false); }
  }

  async function change(kind, user) {
    const permission = kind === 'grant' || kind === 'revoke';
    const active = kind === 'on';
    const title = permission
      ? `${kind === 'grant' ? 'Allow' : 'Remove ability of'} ${user.email} to manage administrators?`
      : `${active ? 'Activate' : 'Deactivate'} ${user.email}?`;
    const body = permission
      ? kind === 'grant' ? 'They can create administrators and activate or deactivate ordinary administrators. They can never change the super administrator.' : 'They keep normal administrator access but lose the ability to manage administrators.'
      : active ? 'They will be able to sign in and use the dashboard again.' : 'They are signed out immediately and cannot use the dashboard until activated again.';
    setConfirmation({ type: 'change', kind, user, title, body, confirmLabel: permission ? kind === 'grant' ? 'Allow access' : 'Remove permission' : active ? 'Activate' : 'Deactivate', tone: active || kind === 'grant' ? 'pri' : 'dng' });
  }

  async function confirmChange(action) {
    setBusy(true); setError(''); setNotice('');
    try {
      const { kind, user } = action;
      const permission = kind === 'grant' || kind === 'revoke';
      const active = kind === 'on';
      if (permission) await api('admin/admins/perms', { user_id: user.user_id, manage_admins: kind === 'grant' });
      else await api('admin/admins/status', { user_id: user.user_id, active });
      setNotice('Saved.');
      await load(false);
    } catch (cause) {
      if (cause.code === 'auth' || cause.code === 'forbidden') location.replace('/portal.html?page=admin-login&expired=1&to=admin');
      else setError(`Not changed: ${cause.message}`);
    } finally { setBusy(false); }
  }

  async function confirmAction() {
    const action = confirmation;
    if (!action || busy) return;
    setConfirmation(null);
    if (action.type === 'create') await confirmCreate();
    else await confirmChange(action);
  }

  const canManage = !!me?.can_manage;
  const isSuper = !!me?.is_super || me?.role === 'super_admin';
  if (loading) return <div className="pg"><section className="panel"><p className="mut">Loading administrator management…</p></section></div>;
  if (error && !me) return <div className="pg"><section className="panel"><h1>Admin Management</h1><h2>Could not load administrator access</h2><p className="mut">{error}</p><button onClick={() => load(true)}>Try again</button></section></div>;
  if (!canManage) return <div className="pg"><h1>Admin Management</h1><section className="panel"><p className="mut">Your account is not allowed to manage administrators.</p></section></div>;

  return <div className="pg">
    <h1>Admin Management</h1><p className="sub">Create administrator accounts and control which administrators can use this dashboard. Rules are enforced by the backend.</p>
    <p className="mut">Signed in as <b>{me.email}</b> ({roleLabel(me.role)}).</p>
    {notice && <div className="banner" role="status" style={{ borderColor: 'var(--line)', color: 'var(--mut)' }}>{notice}<button style={{ float: 'right' }} onClick={() => setNotice('')}>Dismiss</button></div>}
    {error && <div className="banner" role="alert">{error}<button style={{ float: 'right' }} onClick={() => setError('')}>Dismiss</button></div>}
    <section className="panel"><h2>Create administrator</h2><form onSubmit={create} autoComplete="off"><div className="tools" style={{ flexWrap: 'wrap' }}>
      <input type="email" placeholder="Email address" aria-label="Email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required />
      <input type="text" placeholder="First name" aria-label="First name" value={form.first_name} onChange={(event) => setForm({ ...form, first_name: event.target.value })} required />
      <input type="text" placeholder="Last name" aria-label="Last name" value={form.last_name} onChange={(event) => setForm({ ...form, last_name: event.target.value })} required />
      <input type="password" placeholder="Initial password (optional)" aria-label="Initial password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} autoComplete="new-password" />
      <button className="pri" disabled={busy}>{busy ? 'Saving…' : 'Create administrator'}</button>
    </div></form><p className="mut">New accounts get the Administrator role. Leave the password empty to email a temporary one. Passwords need 8+ characters with a letter and a number. New administrators verify their email at first sign-in and are asked to change their initial password. Existing passwords are never shown.</p></section>
    <section className="panel"><div className="top"><h2>Administrators</h2><button disabled={busy} onClick={() => load(false)}>Refresh</button></div>
      {rows.length ? <div className="tw"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th>Manages admins</th><th>Email verified</th><th>Created</th><th>Actions</th></tr></thead><tbody>{rows.map((user) => {
        const protectedUser = user.role === 'super_admin' || user.email === me.email;
        return <tr key={user.user_id}><td>{user.email}</td><td>{user.name || '–'}</td><td>{roleLabel(user.role)}</td><td>{user.status === 'Active' ? <span className="b b-g">Active</span> : <span className="b b-n">Deactivated</span>}</td><td>{user.can_manage_admins ? 'Yes' : 'No'}</td><td>{user.email_verified ? 'Yes' : 'Not yet'}</td><td>{when(user.created_at)}</td><td style={{ minWidth: 170 }}>{protectedUser ? <span className="mut">–</span> : <><button disabled={busy} className={user.status === 'Active' ? 'dng' : 'pri'} onClick={() => change(user.status === 'Active' ? 'off' : 'on', user)}>{user.status === 'Active' ? 'Deactivate' : 'Activate'}</button>{isSuper && <> <button disabled={busy} onClick={() => change(user.can_manage_admins ? 'revoke' : 'grant', user)}>{user.can_manage_admins ? 'Remove admin-management right' : 'Allow managing admins'}</button></>}</>}</td></tr>;
      })}</tbody></table></div> : <p className="mut">No administrators.</p>}
    </section>
    {confirmation && <div className="modal admin-management-modal" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setConfirmation(null); }} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setConfirmation(null); }}><section className="box" role="alertdialog" aria-modal="true" aria-labelledby="admin-confirm-title"><h2 id="admin-confirm-title">{confirmation.title}</h2><p className="mut">{confirmation.body}</p><div className="tools"><button className={confirmation.tone} disabled={busy} onClick={confirmAction}>{busy ? 'Saving…' : confirmation.confirmLabel}</button><button disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button></div></section></div>}
  </div>;
}
