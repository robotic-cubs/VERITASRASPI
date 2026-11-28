import React, { useEffect, useState } from 'react';
import { supabaseAuth } from '../Functions/supabaseAuth.js';

export default function AdminLoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const forceLogin = window.V.qs('force') === '1' || window.V.qs('expired') === '1';
    if (window.V.qs('expired')) setMessage('Your administrator session ended. Please sign in again.');
    if (window.V.qs('denied')) setMessage('That account does not have administrator access. You have been signed out.');
    if (forceLogin) {
      supabaseAuth.clearSession();
      window.V.store.clear();
      return;
    }

    let active = true;
    async function verifyExistingAdmin() {
      // Admin pages use the Supabase data adapter as well as Supabase Auth.
      // Keep both switches paired so auth cannot send staff into Apps Script
      // with a Supabase access token.
      if (supabaseAuth.isPortalEnabled()) {
        try {
          if (!(await supabaseAuth.getSession())) return;
          await supabaseAuth.requireAdmin();
          if (!active) return;
          setMessage('You are already signed in as an administrator. Redirecting…');
          setSuccess(true);
          location.replace('/admin.html');
        } catch {
          if (active) await supabaseAuth.signOut().catch(() => {});
        }
        return;
      }
      if (!window.V.store.get()) return;
      try {
        await window.V.api('admin/overview', {}, { noRedirect: true });
        if (!active) return;
        setMessage('You are already signed in as an administrator. Redirecting…');
        setSuccess(true);
        location.replace('/admin.html');
      } catch {
        window.V.store.clear();
      }
    }
    verifyExistingAdmin();
    return () => { active = false; };
  }, []);

  async function submit(event) {
    event.preventDefault();
    setMessage('');
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) { setMessage('Enter your email and password.'); return; }
    setBusy(true);
    try {
      if (supabaseAuth.isPortalEnabled()) {
        await supabaseAuth.signInAsAdmin({ email: cleanEmail, password });
        setMessage('Signed in. Redirecting…');
        setSuccess(true);
        location.replace('/admin.html');
        return;
      }
      if (needCode) {
        if (!code.trim()) { setMessage('Enter the 6-digit code we emailed you.'); return; }
        await window.V.api('verify', { email: cleanEmail, code: code.trim(), channel: 'email' }, { noRedirect: true });
        setNeedCode(false);
      }
      const result = await window.V.api('login', { email: cleanEmail, password }, { noRedirect: true });
      window.V.store.set(result.token);
      // The login role is only an initial hint. The admin-only endpoint rechecks the role server-side.
      if (!['admin', 'super_admin'].includes(result.user?.role) || !(await isAdmin())) {
        await window.V.logout('/portal.html?page=admin-login&denied=1');
        return;
      }
      setMessage('Signed in. Redirecting…');
      setSuccess(true);
      location.replace('/admin.html');
    } catch (error) {
      if (error.code === 'unverified' && !needCode) {
        setNeedCode(true);
        try { await window.V.api('resend', { email: cleanEmail, channel: 'email' }, { noRedirect: true }); } catch { /* Preserve the original first-sign-in prompt even if delivery needs retry. */ }
        setMessage(`First sign-in: we emailed a 6-digit code to ${cleanEmail}. Enter it below and press Sign in again.`);
        requestAnimationFrame(() => document.getElementById('c')?.focus());
      } else setMessage(error.message);
    } finally { setBusy(false); }
  }

  async function isAdmin() {
    if (supabaseAuth.isPortalEnabled()) {
      try { await supabaseAuth.requireAdmin(); return true; } catch { return false; }
    }
    try {
      await window.V.api('admin/overview', {}, { noRedirect: true });
      return true;
    } catch { return false; }
  }

  return <div className="pg"><div className="authwrap"><div className="formcard narrow"><div className="panel">
    <span className="eyebrow">Authorised staff only</span>
    <h1>Administrator Login</h1>
    <p className="sub">Sign in with your VERITAS administrator account. Access is checked by the server, not by this page.</p>
    <form id="f" noValidate onSubmit={submit}>
      <label htmlFor="e">Email</label><input type="email" id="e" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
      <label htmlFor="p">Password</label><input type="password" id="p" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
      {needCode && <div id="cbox"><label htmlFor="c">Email verification code</label><input type="text" id="c" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} /></div>}
      <button className="pri go" id="go" disabled={busy || success}>{busy ? 'Signing in…' : 'Sign in as administrator'}</button>
      <div className={`msg${message ? ' show' : ''}${success ? ' ok' : ''}`} id="msg" role="alert" aria-live="polite">{message}</div>
    </form>
    <p className="foot hint">Not a staff member? <a href="login.html">Driver login</a></p>
  </div></div></div></div>;
}
