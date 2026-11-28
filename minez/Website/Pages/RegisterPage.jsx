import React, { useEffect, useState } from 'react';

const EMPTY = {
  plate_number: '', vehicle_type: 'Car', color: '', make: '', model: '', year: '',
  or_number: '', cr_number: '', registration_expiry: '',
};

const REQUIRED = [
  ['plate_number', 'plate number'], ['make', 'make'], ['model', 'model'],
  ['or_number', 'OR number'], ['cr_number', 'CR number'],
];

export default function VehicleRegistrationForm() {
  const [phase, setPhase] = useState('gate');
  const [fields, setFields] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(null);

  useEffect(() => {
    let active = true;
    const V = window.V;
    async function checkSession() {
      if (!V?.store.get()) { if (active) setPhase('out'); return; }
      try {
        await V.api('me', {}, { noRedirect: true });
        if (active) setPhase('form');
      } catch {
        V.store.clear();
        if (active) setPhase('out');
      }
    }
    checkSession();
    return () => { active = false; };
  }, []);

  function update(event) {
    const { name, value } = event.target;
    setFields((previous) => ({ ...previous, [name]: value }));
    setErrors((previous) => ({ ...previous, [name]: false }));
  }

  async function submit(event) {
    event.preventDefault();
    setMessage('');
    setErrors({});
    const body = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.trim()]));
    body.plate_number = body.plate_number.toUpperCase();
    const missing = REQUIRED.find(([key]) => !body[key]);
    if (missing) {
      const [key, label] = missing;
      setErrors({ [key]: true });
      document.getElementById(key)?.focus();
      setMessage(`Please fill in: ${label}.`);
      return;
    }

    setBusy(true);
    try {
      const result = await window.V.api('vehicles/add', body, { noRedirect: false });
      setSubmitted(result.vehicle);
      setPhase('done');
    } catch (error) {
      if (error.field) {
        setErrors({ [error.field]: true });
        document.getElementById(error.field)?.focus();
      }
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  function registerAnother() {
    setFields((previous) => ({ ...previous, plate_number: '', color: '', make: '', model: '', year: '', or_number: '', cr_number: '', registration_expiry: '' }));
    setErrors({});
    setMessage('');
    setPhase('form');
    requestAnimationFrame(() => document.getElementById('plate_number')?.focus());
  }

  const field = (name, props = {}) => <input
    id={name} name={name} value={fields[name]} onChange={update} aria-invalid={errors[name] || undefined} {...props}
  />;

  return <div className="pg"><div className="authwrap"><div className="formcard">
    <div className="panel" hidden={phase !== 'gate'}><p className="empty" role="status"><span className="spin" />Checking your session…</p></div>
    <div className="panel" hidden={phase !== 'out'}>
      <h1>Register your vehicle</h1>
      <p className="sub">Vehicle registrations are submitted from a VERITAS account, so that staff can verify the owner before the vehicle is linked.</p>
      <div className="row"><a className="btn primary" href="login.html?next=3-register.html">Log in</a><a className="btn" href="signup.html">Create an account</a></div>
    </div>
    <div className="panel" hidden={phase !== 'form'}>
      <h1>Register your vehicle</h1>
      <p className="sub">Your registration is sent to VERITAS staff for verification. Until they decide it shows as <b>Pending</b>.</p>
      <form id="f" noValidate onSubmit={submit}>
        <label htmlFor="plate_number">Plate number</label>{field('plate_number', { type: 'text', className: 'big', placeholder: 'PXR 2418', autoComplete: 'off', autoCapitalize: 'characters', required: true })}
        <div className="grid2"><div><label htmlFor="vehicle_type">Vehicle type</label><select id="vehicle_type" name="vehicle_type" value={fields.vehicle_type} onChange={update}><option>Car</option><option>Motorcycle</option><option>SUV</option><option>Van</option><option>Truck</option><option>Tricycle</option></select></div><div><label htmlFor="color">Color</label>{field('color', { type: 'text', autoComplete: 'off' })}</div></div>
        <div className="grid3"><div><label htmlFor="make">Make</label>{field('make', { type: 'text', placeholder: 'Toyota', required: true })}</div><div><label htmlFor="model">Model</label>{field('model', { type: 'text', placeholder: 'Vios', required: true })}</div><div><label htmlFor="year">Year</label>{field('year', { type: 'text', inputMode: 'numeric', maxLength: 4 })}</div></div>
        <div className="grid2"><div><label htmlFor="or_number">OR number</label>{field('or_number', { type: 'text', autoComplete: 'off', required: true })}</div><div><label htmlFor="cr_number">CR number</label>{field('cr_number', { type: 'text', autoComplete: 'off', required: true })}</div></div>
        <label htmlFor="registration_expiry">Registration expiry (optional)</label>{field('registration_expiry', { type: 'date' })}
        <p className="hint">Scanned document upload is not available yet. Staff check the OR/CR numbers and your license details.</p>
        <button type="submit" className="pri go" id="go" disabled={busy}>{busy ? 'Submitting…' : 'Submit registration'}</button>
        <div className="msg" role="alert" aria-live="polite">{message}</div>
      </form>
    </div>
    <div className="panel fade" hidden={phase !== 'done'} style={{ textAlign: 'center' }}>
      <div className="tick">&#10003;</div><h1>Registration submitted</h1>
      <p><span className="plate">{submitted?.plate_number || ''}</span></p>
      <p className="mut">Reference <b>{submitted?.link_id || ''}</b><br />Status: <span className="b b-o">Pending</span> &mdash; awaiting administrator verification.</p>
      <div className="row" style={{ justifyContent: 'center' }}><a className="btn primary" href="track.html">Track this registration</a><button type="button" onClick={registerAnother}>Register another vehicle</button></div>
    </div>
  </div></div></div>;
}
