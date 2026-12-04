import React, { useEffect, useState } from 'react';
import { reactEntryForHref } from '../Functions/legacyRoutes.js';
import { supabaseAuth } from '../Functions/supabaseAuth.js';

function navigate(destination, replace = false) {
  const target = reactEntryForHref(destination, document.baseURI) || destination;
  if (replace) location.replace(target);
  else location.href = target;
}

export default function DriverLoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showVerify, setShowVerify] = useState(false);
  const [expired, setExpired] = useState(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const [registered, setRegistered] = useState(false);

  useEffect(() => {
    const V = window.V;
    setExpired(Boolean(V?.qs('expired')));
    setLoggedOut(Boolean(V?.qs('out')));
    setRegistered(Boolean(V?.qs('registered')));
    if (V?.store.get()) {
      V.api('me', {}, { noRedirect: true })
        .then((result) => {
          const destination = V.home(result.user);
          navigate(destination === 'app.html' ? V.safeNext(V.qs('next')) : destination, true);
        })
        .catch(() => V.store.clear());
    }
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage('');
    setShowVerify(false);
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setMessage('Enter your email and password.');
      return;
    }
    setBusy(true);
    try {
      const V = window.V;
      if (supabaseAuth.isPortalEnabled()) {
        const session = await supabaseAuth.signInWithPassword({ email: cleanEmail, password });
        const profile = await supabaseAuth.getProfile();
        if (!profile || profile.status !== 'Active' || !['user', 'admin', 'super_admin'].includes(profile.role)) {
          supabaseAuth.clearSession();
          throw new Error('This VERITAS account is inactive or unavailable.');
        }
        V.store.set(session.access_token);
        navigate(profile.role === 'admin' || profile.role === 'super_admin' ? 'admin.html' : '/portal.html?page=app#/vehicles');
        return;
      }
      const result = await V.api('login', { email: cleanEmail, password }, { noRedirect: true });
      V.store.set(result.token);
      navigate(V.home(result.user) === 'app.html' ? V.safeNext(V.qs('next')) : V.home(result.user));
    } catch (error) {
      setMessage(error.message);
      if (error.code === 'unverified' || error.code === 'email_not_confirmed') setShowVerify(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="pg">
    <div className="authwrap"><div className="formcard narrow"><div className="panel">
      <h1>Driver Portal</h1>
      <p className="sub">Log in to see your vehicles, violations and payments.</p>
      <div className="note" id="exp" style={{ display: expired ? 'block' : 'none' }}>Your session ended. Please log in again.</div>
      <div className="note info" id="outn" style={{ display: loggedOut ? 'block' : 'none' }}>You have been logged out.</div>
      {registered && <div className="note info" role="status">Your account is verified and your vehicle request is pending administrator review. You can now log in.</div>}
      <form id="f" noValidate onSubmit={handleSubmit}>
        <label htmlFor="e">Email</label><input type="email" id="e" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
        <label htmlFor="p">Password</label><input type="password" id="p" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        <button className="pri go" id="go" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <div className="msg" id="msg" role="alert">{message}</div>
        <div className="row" id="vrow" style={{ display: showVerify ? 'flex' : 'none' }}>
          <a href={`signup.html?verify=${encodeURIComponent(email.trim())}`} id="vlink">Enter my verification code</a>
        </div>
      </form>
      <p className="foot"><a href="forgot.html">Forgot your password?</a> &nbsp;·&nbsp; <a href="signup.html">Create an account</a></p>
      <p className="foot hint">Staff member? Use <a href="admin-login.html">Administrator Login</a>.</p>
    </div></div></div>
  </div>;
}
