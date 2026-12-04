import React, { useEffect, useRef, useState } from 'react';
import '../Styles/admin-help-assistant.css';

/** Keep the administrator confirmation bridge for React pages. The chat itself
 * is the original dashboard widget (#nb), preserving its layout and controls. */
export default function AdminHelpAssistant() {
  const [confirmation, setConfirmation] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const resolveConfirmation = useRef(null);

  function finishConfirmation(confirmed) {
    if (!resolveConfirmation.current) return;
    if (confirmed && confirmation?.need && !remarks.trim()) {
      setConfirmError('A reason is required.');
      return;
    }
    const resolve = resolveConfirmation.current;
    resolveConfirmation.current = null;
    setConfirmation(null);
    setConfirmError('');
    resolve?.(confirmed ? { reviewer, remarks: remarks.trim() } : null);
  }

  useEffect(() => {
    window.__VERITAS_ADMIN_REACT_CONFIRM__ = (options, adminName) => new Promise((resolve) => {
      resolveConfirmation.current = resolve;
      setConfirmation(options || {});
      setRemarks('');
      setReviewer(adminName || '');
      setConfirmError('');
    });
    return () => {
      if (window.__VERITAS_ADMIN_REACT_CONFIRM__) delete window.__VERITAS_ADMIN_REACT_CONFIRM__;
      resolveConfirmation.current?.(null);
      resolveConfirmation.current = null;
    };
  }, []);

  useEffect(() => {
    if (!confirmation) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finishConfirmation(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [confirmation, remarks, reviewer]);

  if (!confirmation) return null;
  return <div className="assistant-react-confirm-backdrop" role="presentation"><section className="assistant-react-confirm" role="alertdialog" aria-modal="true" aria-labelledby="assistant-confirm-title">
    <h2 id="assistant-confirm-title" dangerouslySetInnerHTML={{ __html: confirmation.title || 'Confirm action' }} />
    <div className="assistant-confirm-body" dangerouslySetInnerHTML={{ __html: confirmation.body || '' }} />
    {confirmation.need && <><label htmlFor="assistant-confirm-remarks">Remarks (required)</label><textarea id="assistant-confirm-remarks" maxLength={300} value={remarks} onChange={(event) => setRemarks(event.target.value)} autoFocus /></>}
    <label htmlFor="assistant-confirm-reviewer">Reviewer</label>
    <input id="assistant-confirm-reviewer" type="text" value={reviewer} onChange={(event) => setReviewer(event.target.value)} autoFocus={!confirmation.need} />
    {confirmError && <p className="assistant-confirm-error" role="alert">{confirmError}</p>}
    <div className="assistant-confirm-actions"><button className={confirmation.cls || 'pri'} onClick={() => finishConfirmation(true)}>{confirmation.ok || 'Confirm'}</button><button onClick={() => finishConfirmation(false)}>Cancel</button></div>
  </section></div>;
}
