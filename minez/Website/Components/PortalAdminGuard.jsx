import React, { useEffect, useState } from 'react';

export default function PortalAdminGuard({ children }) {
  const [state, setState] = useState({ mode: 'checking', setup: false, error: '' });
  const [setupCode, setSetupCode] = useState('');
  const [busy, setBusy] = useState(false);

  async function check() {
    if (!window.V?.store?.get()) {
      location.replace(new URL('admin-login.html?to=verify', document.baseURI).href);
      return;
    }
    setState({ mode: 'checking', setup: false, error: '' });
    try {
      const result = await window.V.api('me');
      if (result.user?.role === 'admin' || result.user?.role === 'super_admin') setState({ mode: 'admin', setup: false, error: '' });
      else setState({ mode: 'denied', setup: !!result.admin_setup, error: '' });
    } catch (cause) {
      setState({ mode: 'error', setup: false, error: cause.message || 'Could not verify administrator access.' });
    }
  }

  useEffect(() => { check(); }, []);

  async function claim(event) {
    event.preventDefault(); setBusy(true); setState((current) => ({ ...current, error: '' }));
    try { await window.V.api('admin/claim', { code: setupCode }); location.reload(); }
    catch (cause) {
      setState((current) => ({ ...current, error: cause.message || 'Could not claim administrator access.' }));
      if (cause.code === 'closed' || cause.code === 'disabled') setSetupCode('');
    } finally { setBusy(false); }
  }

  if (state.mode === 'admin') return children;
  if (state.mode === 'checking') return <div className="pg"><section className="panel"><p className="mut">Checking administrator access…</p></section></div>;
  if (state.mode === 'error') return <div className="pg"><section className="panel"><h2>Something went wrong</h2><p className="mut">{state.error}</p><button onClick={check}>Try again</button></section></div>;
  return <div className="pg"><section className="panel"><h2>Administrator access required</h2><p className="mut">Your account is not an administrator. <a href="app.html">Go to your driver account</a>.</p></section>
    {state.setup && <section className="panel"><h2>Administrator setup</h2><p className="mut">No administrator exists yet. If you own this system, enter the setup code you saved as <code>ADMIN_SETUP_CODE</code> in your Apps Script project settings. It works once, then it is deleted.</p>
      <form onSubmit={claim}><label htmlFor="admin-setup-code">Setup code</label><input id="admin-setup-code" type="password" autoComplete="off" value={setupCode} onChange={(event) => setSetupCode(event.target.value)} /><div className="msg show" role="alert" hidden={!state.error}>{state.error}</div><div className="row"><button className="pri" disabled={busy}>{busy ? 'Checking…' : 'Make my account the administrator'}</button></div></form>
    </section>}
  </div>;
}
