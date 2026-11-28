import React, { useEffect, useState } from 'react';
import { useConfirmation } from '../Components/ConfirmDialog.jsx';

const blank = { email: '', mobile: '', address: '', city: '', province: '', postal_code: '' };

function date(value) {
  if (!value) return '—';
  return window.V?.date ? window.V.date(value) : value;
}

export default function DriverProfilePage() {
  const [user, setUser] = useState(null);
  const [contact, setContact] = useState(blank);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState({ contact: '', password: '' });
  const [error, setError] = useState('');
  const [closeDialog, setCloseDialog] = useState(false);
  const [closePassword, setClosePassword] = useState('');
  const [closeError, setCloseError] = useState('');
  const [confirm, confirmDialog] = useConfirmation();
  const withConfirmation = (content) => <>{content}{confirmDialog}</>;

  async function load() {
    const me = await window.V.api('me');
    const next = me.user;
    setUser(next);
    setContact({ email: next.email || '', mobile: next.mobile || '', address: next.address || '', city: next.city || '', province: next.province || '', postal_code: next.postal_code || '' });
  }

  useEffect(() => {
    load().catch((cause) => setError(cause.message || 'Could not load your account.'));
    const logout = async (event) => {
      if (!event.target.closest?.('#nav a[data-k="logout"]')) return;
      event.preventDefault();
      if (await confirm({ title: 'Log out?', message: 'Log out of VERITAS on this device?', confirmLabel: 'Log out', danger: true })) await window.V.logout();
    };
    document.addEventListener('click', logout);
    return () => document.removeEventListener('click', logout);
  }, []);

  const updateField = (key) => (event) => setContact((value) => ({ ...value, [key]: event.target.value }));
  async function saveContact(event) {
    event.preventDefault(); setBusy('contact'); setMessage((m) => ({ ...m, contact: '' }));
    try {
      const body = {};
      if (contact.email.trim() && contact.email.trim().toLowerCase() !== user.email) body.email = contact.email.trim();
      if (contact.mobile.trim() && contact.mobile.trim() !== user.mobile) body.mobile = contact.mobile.trim();
      if (body.email) body.email_redirect_to = new URL('/portal.html?page=app#/profile', location.origin).href;
      ['address', 'city', 'province', 'postal_code'].forEach((key) => { body[key] = contact[key]; });
      const result = await window.V.api('profile/update', body);
      setUser(result.user);
      if (result.codes_sent?.includes('email')) setMessage({ contact: 'Email confirmation instructions were sent. Check your current and new inboxes, follow the confirmation link(s), then return here and refresh.', password: '' });
      else setMessage({ contact: result.codes_sent?.includes('mobile_unverified') ? 'Saved. Your new mobile number is unverified; account verification uses email only.' : 'Saved.', password: '' });
    } catch (cause) { setMessage((m) => ({ ...m, contact: cause.message })); }
    finally { setBusy(''); }
  }
  async function verifyEmail() {
    setBusy('verify');
    try {
      const body = { channel: 'email', email_redirect_to: new URL('/portal.html?page=app#/profile', location.origin).href };
      await window.V.api('contact/resend', body);
      setMessage({ contact: 'Confirmation instructions were sent. Check your inbox and follow the link, then return here and refresh.', password: '' });
    } catch (cause) {
      setMessage((current) => ({ ...current, contact: cause.message || 'Could not resend the confirmation email.' }));
    } finally { setBusy(''); }
  }
  async function savePassword(event) {
    event.preventDefault(); setBusy('password'); setMessage((m) => ({ ...m, password: '' }));
    try {
      const result = await window.V.api('password/change', { current_password: currentPassword, new_password: newPassword });
      window.V.store.set(result.token); setCurrentPassword(''); setNewPassword('');
      setMessage((m) => ({ ...m, password: 'Password changed. Other devices were signed out.' }));
    } catch (cause) { setMessage((m) => ({ ...m, password: cause.message })); }
    finally { setBusy(''); }
  }
  async function signOutEverywhere() {
    if (!await confirm({ title: 'Sign out of every device?', message: 'This signs out every active session, including this device.', confirmLabel: 'Sign out everywhere', danger: true })) return;
    try { await window.V.api('logout/all'); } catch (cause) { window.V.toast(cause.message, true); return; }
    window.V.store.clear(); location.href = 'login.html';
  }
  async function closeAccount() {
    setBusy('close'); setCloseError('');
    try { await window.V.api('account/close', { password: closePassword }); window.V.store.clear(); location.href = 'login.html?closed=1'; }
    catch (cause) { setCloseError(cause.message); }
    finally { setBusy(''); }
  }

  if (error && !user) return withConfirmation(<div className="pg narrow"><div className="panel"><h1>Profile &amp; Settings</h1><p className="msg show">{error}</p><button onClick={() => { setError(''); load().catch((e) => setError(e.message)); }}>Try again</button></div></div>);
  if (!user) return withConfirmation(<div className="pg"><div className="panel"><p className="mut">Loading your profile…</p></div></div>);
  const field = (id, label, key, type = 'text') => <div><label htmlFor={id}>{label}</label><input id={id} type={type} value={contact[key]} onChange={updateField(key)} autoComplete={key === 'email' ? 'email' : key === 'mobile' ? 'tel' : 'off'} /></div>;
  const verifyStatus = (verified) => <div><small>Email: {user.email}</small>{verified ? <span className="b">Verified</span> : <><span className="b b-warn">Not verified</span><button type="button" className="sm" onClick={verifyEmail}>Verify by email</button></>}</div>;

  return withConfirmation(<div className="pg driver-page profile-page">
    <header className="page-intro"><div><span className="eyebrow">IDENTITY · PREFERENCES · SECURITY</span><h1>Profile &amp; settings</h1><p className="sub">Your account details, contact information and sign-in security.</p></div></header>
    {error && <p className="msg show">{error}</p>}
    <section className="panel profile-section"><div className="profile-section-head"><span>01</span><div><span className="eyebrow">CONTACT STATUS</span><h2>Account verification</h2></div></div><div className="prof">{verifyStatus(user.email_verified)}<div><small>Mobile: {user.mobile}</small><span className="b b-warn">Unverified contact detail</span></div></div>
      {user.pending_email && <div className="note info" style={{ marginTop: 12 }}>Waiting to confirm new email {user.pending_email}. Check the confirmation email, or <button className="sm" disabled={busy === 'verify'} onClick={verifyEmail}>Resend confirmation</button></div>}
      {!user.mobile_verified && <p className="hint">Verification uses email only. Mobile numbers are saved as unverified contact details.</p>}
    </section>
    <section className="panel profile-section"><div className="profile-section-head"><span>02</span><div><span className="eyebrow">IDENTITY RECORD</span><h2>Personal details</h2></div></div><div className="prof"><div><small>Name</small>{user.full_name}</div><div><small>Date of birth</small>{user.birth_date || '—'}</div><div><small>Driver's license</small>{user.license_masked} <small className="mut">({user.license_type}, expires {user.license_expiry})</small></div><div><small>Member since</small>{date(user.member_since)}</div></div><p className="hint">Name, date of birth and license number cannot be edited here because they are used to verify vehicle ownership. Contact an administrator to correct them.</p></section>
    <section className="panel profile-section"><div className="profile-section-head"><span>03</span><div><span className="eyebrow">HOW WE REACH YOU</span><h2>Contact information</h2></div></div><form onSubmit={saveContact}>
      <div className="grid2">{field('c_email', 'Email', 'email', 'email')}{field('c_mobile', 'Mobile number', 'mobile', 'tel')}</div>{field('c_address', 'Street address', 'address')}
      <div className="grid3">{field('c_city', 'City', 'city')}{field('c_province', 'Province', 'province')}{field('c_postal', 'Postal code', 'postal_code')}</div>
      <p className="hint">Email verification is sent to your email. Mobile numbers are saved as unverified contact details.</p><div className="row"><button className="pri" disabled={busy === 'contact'}>{busy === 'contact' ? 'Saving…' : 'Save changes'}</button></div>{message.contact && <p className="msg show ok" role="status">{message.contact}</p>}
    </form></section>
    <section className="panel profile-section"><div className="profile-section-head"><span>04</span><div><span className="eyebrow">SIGN-IN SECURITY</span><h2>Change password</h2></div></div><form onSubmit={savePassword}><div className="grid2"><div><label htmlFor="p_cur">Current password</label><input id="p_cur" type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} /></div><div><label htmlFor="p_new">New password</label><input id="p_new" type="password" autoComplete="new-password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div></div><div className="row"><button className="pri" disabled={busy === 'password'}>{busy === 'password' ? 'Saving…' : 'Change password'}</button><button type="button" className="ghost" onClick={signOutEverywhere}>Sign out of all devices</button></div>{message.password && <p className="msg show ok" role="status">{message.password}</p>}</form></section>
    <section className="panel profile-section account-close"><div className="profile-section-head"><span>05</span><div><span className="eyebrow">ACCOUNT CONTROL</span><h2>Close account</h2></div></div><p className="mut">Closing erases your license number, date of birth and address and ends your vehicle links. Payment records are kept as required for accounting. You cannot close your account while penalties are unpaid or disputed.</p><button className="danger" onClick={() => { setClosePassword(''); setCloseError(''); setCloseDialog(true); }}>Close my account…</button></section>
    {closeDialog && <div className="modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCloseDialog(false); }}><div className="box" role="dialog" aria-modal="true" aria-labelledby="close-title"><h2 id="close-title">Close your account?</h2><p className="mut">This cannot be undone. Enter your password to confirm.</p><form onSubmit={(event) => { event.preventDefault(); closeAccount(); }}><label htmlFor="close-password">Password</label><input id="close-password" type="password" autoComplete="current-password" required value={closePassword} onChange={(event) => setClosePassword(event.target.value)} /><div className="msg show" role="alert" hidden={!closeError}>{closeError}</div><div className="row"><button className="danger" disabled={busy === 'close'}>{busy === 'close' ? 'Closing…' : 'Close my account'}</button><button className="ghost" type="button" onClick={() => setCloseDialog(false)}>Keep my account</button></div></form></div></div>}
  </div>);
}
