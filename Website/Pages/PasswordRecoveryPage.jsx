import React, { useState } from 'react';
import { supabaseAuth } from '../Functions/supabaseAuth.js';

export default function PasswordRecoveryForm() {
  const [stage, setStage] = useState(1);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [sentText, setSentText] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function sendCode(event) {
    event.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) { setMessage('Enter your email.'); return; }
    setEmail(cleanEmail);
    setMessage('');
    setBusy(true);
    try {
      if (supabaseAuth.isPortalEnabled()) await supabaseAuth.sendPasswordReset(cleanEmail, new URL('/forgot.html', location.origin).href);
      else await window.V.api('forgot', { email: cleanEmail });
      setSentText(`If ${cleanEmail} has an account, a code is on its way. It expires in 10 minutes.`);
      setStage(2);
    } catch (error) {
      setMessage(error.message);
    } finally { setBusy(false); }
  }

  async function resend() {
    try {
      if (supabaseAuth.isPortalEnabled()) await supabaseAuth.sendPasswordReset(email, new URL('/forgot.html', location.origin).href);
      else await window.V.api('forgot', { email });
      window.V.toast('If the account exists, a new code was sent.');
    } catch (error) { window.V.toast(error.message, true); }
  }

  async function reset(event) {
    event.preventDefault();
    setMessage('');
    if (!/^\d{6}$/.test(code.trim())) { setMessage('Enter the 6-digit code.'); return; }
    if (password !== confirm) { setMessage('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      if (supabaseAuth.isPortalEnabled()) {
        await supabaseAuth.verifyEmail({ email, token: code.trim(), type: 'recovery' });
        await supabaseAuth.updatePassword(password);
        supabaseAuth.clearSession();
        window.V.store.clear();
      } else await window.V.api('reset', { email, code: code.trim(), new_password: password });
      setStage(3);
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  return <div className="pg"><div className="authwrap"><div className="formcard narrow"><div className="panel">
    {stage === 1 && <div id="s1">
      <h1>Forgot your password?</h1><p className="sub">Enter your account email. If it matches an account, we will send a 6-digit code.</p>
      <form id="f1" noValidate onSubmit={sendCode}>
        <label htmlFor="e">Email</label><input type="email" id="e" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} />
        <button className="pri go" id="g1" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button><div className="msg" id="m1" role="alert">{message}</div>
      </form>
    </div>}
    {stage === 2 && <div id="s2">
      <h1>Choose a new password</h1><p className="sub" id="sent">{sentText}</p>
      <form id="f2" noValidate onSubmit={reset}>
        <label htmlFor="c">6-digit code</label><input type="text" id="c" className="codebox" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />
        <label htmlFor="n">New password</label><input type="password" id="n" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
        <div className="hint">At least 8 characters, with a letter and a number.</div>
        <label htmlFor="n2">Confirm new password</label><input type="password" id="n2" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} />
        <button className="pri go" id="g2" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</button><div className="msg" id="m2" role="alert">{message}</div>
        <div className="row"><button type="button" className="ghost sm" id="again" onClick={resend}>Send a new code</button></div>
      </form>
    </div>}
    {stage === 3 && <div id="s3" style={{ textAlign: 'center' }}>
      <div className="tick">&#10003;</div><h1>Password changed</h1><p className="sub">All other devices were signed out.</p>
      <a className="pri go" style={{ display: 'block', textDecoration: 'none', textAlign: 'center', borderRadius: 8 }} href="login.html">Log in</a>
    </div>}
    <p className="foot"><a href="login.html">Back to log in</a></p>
  </div></div></div></div>;
}
