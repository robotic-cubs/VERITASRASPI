import React, { useRef, useState } from 'react';
import { supabaseAuth } from '../Functions/supabaseAuth.js';

const INITIAL_FIELDS = {
  email: '', mobile: '', password: '', password2: '',
  first_name: '', middle_name: '', last_name: '', birth_date: '', address: '', city: '', province: '', postal_code: '',
  license_number: '', license_expiry: '', license_type: 'Non-Professional',
  plate_number: '', vehicle_type: 'Car', color: '', make: '', model: '', year: '', or_number: '', cr_number: '', registration_expiry: '',
};

const FIELD_STEP = {
  email: 1, mobile: 1, password: 1, password2: 1,
  first_name: 2, middle_name: 2, last_name: 2, birth_date: 2, address: 2, city: 2, province: 2, postal_code: 2, license_number: 2, license_expiry: 2, license_type: 2,
  plate_number: 3, vehicle_type: 3, make: 3, model: 3, year: 3, color: 3, or_number: 3, cr_number: 3, registration_expiry: 3,
};

const REQUIRED = {
  1: [['email', 'email'], ['mobile', 'mobile number'], ['password', 'password']],
  2: [['first_name', 'first name'], ['last_name', 'last name'], ['birth_date', 'date of birth'], ['address', 'address'], ['city', 'city'], ['province', 'province'], ['license_number', 'license number'], ['license_expiry', 'license expiry']],
  3: [['plate_number', 'plate number'], ['make', 'make'], ['model', 'model'], ['or_number', 'OR number'], ['cr_number', 'CR number']],
};

const VALID_DATE = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

function validateStep(step, fields) {
  const missing = REQUIRED[step].find(([key]) => !String(fields[key] || '').trim());
  if (missing) return { field: missing[0], message: `Please fill in: ${missing[1]}.` };

  if (step === 1) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(fields.email.trim())) return { field: 'email', message: 'Enter a valid email address.' };
    const mobile = fields.mobile.trim().replace(/[\s\-().]/g, '');
    if (!(/^(09\d{9}|639\d{9}|9\d{9}|\+\d{8,15})$/.test(mobile))) return { field: 'mobile', message: 'Enter a valid mobile number, for example 0917 123 4567.' };
    const password = fields.password;
    if (password.length < 8 || password.length > 100 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return { field: 'password', message: 'Password needs 8 or more characters with at least one letter and one number.' };
    if (password.toLowerCase() === fields.email.trim().toLowerCase()) return { field: 'password', message: 'Password cannot be your email address.' };
    if (password !== fields.password2) return { field: 'password2', message: 'The two passwords do not match.' };
  }

  if (step === 2) {
    if (!VALID_DATE(fields.birth_date)) return { field: 'birth_date', message: 'Pick your date of birth from the calendar (format YYYY-MM-DD).' };
    const age = (Date.now() - Date.parse(`${fields.birth_date}T00:00:00Z`)) / 31557600000;
    if (age < 16 || age > 110) return { field: 'birth_date', message: 'Check the date of birth. Drivers must be at least 16.' };
    if (!/^[A-Za-z0-9\- ]{5,30}$/.test(fields.license_number.trim())) return { field: 'license_number', message: "Driver's license number can only use letters, numbers, dashes and spaces (5 to 30 characters)." };
    if (!VALID_DATE(fields.license_expiry)) return { field: 'license_expiry', message: 'Pick the license expiry date from the calendar (format YYYY-MM-DD).' };
  }

  if (step === 3) {
    const plate = fields.plate_number.trim();
    if (!/^[A-Za-z0-9\- ]+$/.test(plate) || plate.replace(/[^A-Za-z0-9]/g, '').length < 4) return { field: 'plate_number', message: 'Enter a valid plate number, for example PXR 2418.' };
    const year = fields.year.trim();
    if (year && (!/^\d{4}$/.test(year) || Number(year) < 1950 || Number(year) > new Date().getFullYear() + 1)) return { field: 'year', message: 'Enter a valid 4-digit model year, or leave it empty.' };
    if (fields.registration_expiry && !VALID_DATE(fields.registration_expiry)) return { field: 'registration_expiry', message: 'Pick the registration date from the calendar, or leave it empty.' };
  }
  return null;
}

export default function SignupPage() {
  const [fields, setFields] = useState(() => ({ ...INITIAL_FIELDS }));
  const [step, setStep] = useState(1);
  const [verification, setVerification] = useState(() => Boolean(window.V?.qs('verify')));
  const [email, setEmail] = useState(() => window.V?.qs('verify') || '');
  const [passwordForLogin, setPasswordForLogin] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [verifyMessage, setVerifyMessage] = useState('');
  const [verifyText, setVerifyText] = useState(() => window.V?.qs('verify') ? `Enter the code we sent to ${window.V.qs('verify')}, or tap “Send a new code”. After verifying, log in with your password.` : '');
  const [busy, setBusy] = useState(false);
  const formRef = useRef(null);

  function update(event) {
    const { id, value } = event.target;
    setFields((previous) => ({ ...previous, [id]: value }));
    if (event.target.hasAttribute('aria-invalid')) event.target.removeAttribute('aria-invalid');
  }

  function showStep(nextStep, error = null) {
    setStep(nextStep);
    setMessage(error?.message || '');
    requestAnimationFrame(() => {
      document.querySelectorAll('[aria-invalid]').forEach((element) => element.removeAttribute('aria-invalid'));
      if (error?.field) {
        const field = document.getElementById(error.field);
        field?.setAttribute('aria-invalid', 'true');
        field?.focus();
      }
      window.scrollTo(0, 0);
    });
  }

  async function createAccount() {
    setMessage('');
    for (const current of [1, 2, 3]) {
      const error = validateStep(current, fields);
      if (error) { showStep(current, error); return; }
    }
    setBusy(true);
    const body = Object.fromEntries(Object.keys(INITIAL_FIELDS).filter((key) => !['password2'].includes(key)).map((key) => [key, String(fields[key] ?? '').trim()]));
    body.password = fields.password;
    body.email = body.email.trim();
    body.plate_number = body.plate_number.toUpperCase();
    try {
      const result = supabaseAuth.isPortalEnabled()
        ? await supabaseAuth.signUp({ email: body.email, password: body.password, metadata: Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'password')) })
        : await window.V.api('signup', body, { noRedirect: true });
      const emailSent = supabaseAuth.isPortalEnabled() ? !result.session : result.email_sent;
      if (supabaseAuth.isPortalEnabled() && result.session?.access_token) {
        await supabaseAuth.completeSignup();
        supabaseAuth.clearSession();
        location.href = '/login.html?registered=1';
        return;
      }
      setEmail(result.email || body.email);
      if (!supabaseAuth.isPortalEnabled()) setPasswordForLogin(body.password);
      setVerifyText(`${emailSent ? `We sent a 6-digit code to ${result.email || body.email}. ` : ''}It expires in 10 minutes. Enter the email code to finish creating your account.`);
      setVerifyMessage(emailSent ? '' : 'We could not send the email code. Tap “Send a new code”.');
      setVerification(true);
      setMessage('');
      requestAnimationFrame(() => document.getElementById('code')?.focus());
    } catch (error) {
      const failedStep = FIELD_STEP[error.field];
      if (failedStep) showStep(failedStep, { field: error.field, message: error.message });
      else setMessage(error.message);
    } finally { setBusy(false); }
  }

  async function resend() {
    setVerifyMessage('');
    setBusy(true);
    try {
      if (supabaseAuth.isPortalEnabled()) await supabaseAuth.resendSignupCode(email);
      else await window.V.api('resend', { email, channel: 'email' }, { noRedirect: true });
      window.V.toast('If a code could be sent, it is on its way.');
    } catch (error) { window.V.toast(error.message, true); }
    finally { setBusy(false); }
  }

  async function verify(event) {
    event.preventDefault();
    setVerifyMessage('');
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) { setVerifyMessage('Enter the 6-digit code.'); return; }
    setBusy(true);
    try {
      if (supabaseAuth.isPortalEnabled()) {
        await supabaseAuth.verifyEmail({ email, token: cleanCode, type: 'signup' });
        await supabaseAuth.completeSignup();
        supabaseAuth.clearSession();
        location.href = '/login.html?registered=1';
      } else {
        await window.V.api('verify', { email, channel: 'email', code: cleanCode }, { noRedirect: true });
      }
      if (!supabaseAuth.isPortalEnabled() && passwordForLogin) {
        const result = await window.V.api('login', { email, password: passwordForLogin }, { noRedirect: true });
        window.V.store.set(result.token);
        location.href = '/portal.html?page=app#/vehicles';
      } else if (!supabaseAuth.isPortalEnabled()) {
        location.href = '/login.html';
      }
    } catch (error) { setVerifyMessage(error.message); }
    finally { setBusy(false); }
  }

  const input = (id, type, autocomplete, extra = {}) => <input id={id} type={type} autoComplete={autocomplete} value={fields[id]} onChange={update} {...extra} />;

  return <div className="pg"><div className="authwrap"><div className="formcard"><div className="panel">
    {!verification ? <form ref={formRef} id="f" noValidate onSubmit={(event) => { event.preventDefault(); if (step < 3) { const error = validateStep(step, fields); if (error) showStep(step, error); else showStep(step + 1); } else createAccount(); }}>
      <div id="wiz">
        <div className="steps"><i className={step >= 1 ? 'on' : ''} /><i className={step >= 2 ? 'on' : ''} /><i className={step >= 3 ? 'on' : ''} /></div>
        {step === 1 && <section data-s="1"><div className="stephead">Step 1 of 3</div><h1>Create your account</h1><p className="sub">You will use your email and password to log in.</p>
          <label htmlFor="email">Email</label>{input('email', 'email', 'email')}
          <label htmlFor="mobile">Mobile number</label>{input('mobile', 'tel', 'tel', { placeholder: '0917 123 4567' })}
          <label htmlFor="password">Password</label>{input('password', 'password', 'new-password')}<div className="hint">At least 8 characters, with a letter and a number.</div>
          <label htmlFor="password2">Confirm password</label>{input('password2', 'password', 'new-password')}
        </section>}
        {step === 2 && <section data-s="2"><div className="stephead">Step 2 of 3</div><h1>Personal and license details</h1><p className="sub">Used only to verify that you own the vehicle. Your license number is never shown in full again.</p>
          <div className="grid3"><div><label htmlFor="first_name">First name</label>{input('first_name', 'text', 'given-name')}</div><div><label htmlFor="middle_name">Middle name</label>{input('middle_name', 'text', 'additional-name')}</div><div><label htmlFor="last_name">Last name</label>{input('last_name', 'text', 'family-name')}</div></div>
          <label htmlFor="birth_date">Date of birth</label>{input('birth_date', 'date', 'bday')}
          <label htmlFor="address">Street address</label>{input('address', 'text', 'street-address')}
          <div className="grid3"><div><label htmlFor="city">City</label>{input('city', 'text', 'address-level2')}</div><div><label htmlFor="province">Province</label>{input('province', 'text', 'address-level1')}</div><div><label htmlFor="postal_code">Postal code</label>{input('postal_code', 'text', 'postal-code')}</div></div>
          <div className="grid2"><div><label htmlFor="license_number">Driver's license number</label>{input('license_number', 'text', 'off', { placeholder: 'N01-12-345678' })}</div><div><label htmlFor="license_expiry">License expiry</label>{input('license_expiry', 'date', undefined)}</div></div>
          <label htmlFor="license_type">License type</label><select id="license_type" value={fields.license_type} onChange={update}><option>Non-Professional</option><option>Professional</option><option>Student</option></select>
        </section>}
        {step === 3 && <section data-s="3"><div className="stephead">Step 3 of 3</div><h1>Your vehicle</h1><p className="sub">You can add more vehicles after you sign up.</p>
          <label htmlFor="plate_number">Plate number</label>{input('plate_number', 'text', 'off', { className: 'big', placeholder: 'PXR 2418', autoCapitalize: 'characters' })}
          <div className="grid2"><div><label htmlFor="vehicle_type">Vehicle type</label><select id="vehicle_type" value={fields.vehicle_type} onChange={update}><option>Car</option><option>Motorcycle</option><option>SUV</option><option>Van</option><option>Truck</option><option>Tricycle</option></select></div><div><label htmlFor="color">Color</label>{input('color', 'text', undefined)}</div></div>
          <div className="grid3"><div><label htmlFor="make">Make</label>{input('make', 'text', undefined, { placeholder: 'Toyota' })}</div><div><label htmlFor="model">Model</label>{input('model', 'text', undefined, { placeholder: 'Vios' })}</div><div><label htmlFor="year">Year</label>{input('year', 'text', undefined, { inputMode: 'numeric', maxLength: 4 })}</div></div>
          <div className="grid2"><div><label htmlFor="or_number">Official Receipt (OR) no.</label>{input('or_number', 'text', 'off')}</div><div><label htmlFor="cr_number">Certificate of Registration (CR) no.</label>{input('cr_number', 'text', 'off')}</div></div>
          <label htmlFor="registration_expiry">Registration valid until (optional)</label>{input('registration_expiry', 'date', undefined)}
          <div className="hint">An administrator checks your OR/CR before this vehicle is linked to your account. Violations only appear after that approval.</div>
        </section>}
        <div className={`msg${message ? ' show' : ''}`} role="alert" aria-live="polite">{message}</div>
        <div className="row"><button type="button" id="back" className="ghost" hidden={step === 1 || busy} onClick={() => showStep(step - 1)}>Back</button><button type="submit" className="pri" id="next" style={{ flex: 1, padding: 14, fontSize: 16 }} disabled={busy}>{busy ? 'Creating…' : step === 3 ? 'Create account' : 'Continue'}</button></div>
      </div>
    </form> : <form id="f" noValidate onSubmit={verify}>
      <div id="ver"><h1>Verify your account</h1><p className="sub" id="vsub">{verifyText}</p>
        <label htmlFor="code">6-digit code</label><input type="text" id="code" className="codebox" inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />
        <button type="submit" className="pri go" id="vgo" disabled={busy}>{busy ? 'Verifying…' : 'Verify and continue'}</button><div className={`msg${verifyMessage ? ' show' : ''}`} id="vmsg" role="alert" aria-live="polite">{verifyMessage}</div>
        <div className="row"><button type="button" className="ghost sm" id="resend" onClick={resend} disabled={busy}>Send a new code</button></div>
      </div>
    </form>}
    <p className="foot">Already have an account? <a href="login.html">Log in</a></p>
  </div></div></div></div>;
}
