import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../Styles/confirm-dialog.css';

export function useConfirmation() {
  const [dialog, setDialog] = useState(null);
  const resolver = useRef(null);
  const previousFocus = useRef(null);
  const confirm = useCallback((options) => new Promise((resolve) => {
    resolver.current?.(false);
    previousFocus.current = document.activeElement;
    resolver.current = resolve;
    setDialog(options);
  }), []);
  const finish = useCallback((value) => {
    const resolve = resolver.current;
    resolver.current = null;
    setDialog(null);
    resolve?.(value);
    requestAnimationFrame(() => {
      if (previousFocus.current?.isConnected) previousFocus.current.focus();
      previousFocus.current = null;
    });
  }, []);
  useEffect(() => () => { resolver.current?.(false); resolver.current = null; previousFocus.current = null; }, []);
  return [confirm, dialog ? <ConfirmDialog key={dialog.title} {...dialog} onResolve={finish} /> : null];
}

function ConfirmDialog({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false, onResolve }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); onResolve(false); return; }
      if (event.key !== 'Tab') return;
      const controls = dialogRef.current?.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])');
      if (!controls?.length) { event.preventDefault(); return; }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onResolve]);
  return <div className="react-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onResolve(false); }}>
    <section ref={dialogRef} className="react-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="react-confirm-title">
      <h2 id="react-confirm-title">{title}</h2><p>{message}</p>
      <div className="react-confirm-actions"><button className={danger ? 'danger' : 'pri'} autoFocus onClick={() => onResolve(true)}>{confirmLabel}</button><button className="ghost" onClick={() => onResolve(false)}>{cancelLabel}</button></div>
    </section>
  </div>;
}
