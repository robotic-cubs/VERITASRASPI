import React, { useEffect, useRef, useState } from 'react';

const CHIPS = ['How do I create an account?', 'How do I register a vehicle?', 'How do I pay a penalty?', 'Why is my vehicle pending?', 'I forgot my password', 'How do I dispute a violation?'];
const WELCOME = "Hi! I'm the VERITAS Help Assistant. I can explain how to create an account, register vehicles, view and pay violations, dispute them, and reset your password.";
function sessionId() {
  try { let id = sessionStorage.getItem('veritas.chat.sid'); if (id) return id; const bytes = new Uint8Array(18); crypto.getRandomValues(bytes); id = `w${[...bytes].map((byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 28)}`; sessionStorage.setItem('veritas.chat.sid', id); return id; } catch { return `w${Date.now().toString(36)}`; }
}
function restoreLog() { try { const log = JSON.parse(sessionStorage.getItem('veritas.chat.log') || '[]'); return Array.isArray(log) ? log.slice(-24) : []; } catch { return []; } }
function chatRequest(path, sid, message = '', signal) {
  let endpoint = window.VERITAS_API_URL || '';
  let headers = { 'Content-Type': 'text/plain;charset=utf-8' };
  const payload = { path: `portal/${path}`, sid, ...(message ? { message } : {}) };
  if (window.VERITAS_SUPABASE_API_ENABLED === true) {
    const url = String(window.VERITAS_SUPABASE_URL || '').replace(/\/+$/, '');
    const key = String(window.VERITAS_SUPABASE_PUBLISHABLE_KEY || '');
    if (!url || !key) throw new Error('The help assistant is not configured.');
    endpoint = `${url}/functions/v1/veritas-api`;
    headers = { ...headers, apikey: key, Authorization: `Bearer ${key}` };
  }
  return fetch(endpoint, { method: 'POST', signal, headers, body: JSON.stringify(payload) });
}
function Icon() { return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#4cc38a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V5M10 4h4M3 13v2M21 13v2"/><circle cx="9.5" cy="13" r=".6" fill="#4cc38a"/><circle cx="14.5" cy="13" r=".6" fill="#4cc38a"/><path d="M10 16.2h4"/></svg>; }

export default function PublicHelpAssistant() {
  const [opened, setOpened] = useState(false); const [minimized, setMinimized] = useState(false); const [hideChips, setHideChips] = useState(false);
  const [messages, setMessages] = useState(restoreLog); const [input, setInput] = useState(''); const [busy, setBusy] = useState(false);
  const inputRef = useRef(null); const idRef = useRef(''); const messagesRef = useRef(null); const abortRef = useRef(null);
  const requestIdRef = useRef(0);
  if (!idRef.current) idRef.current = sessionId();
  useEffect(() => { try { setHideChips(localStorage.getItem('veritas_nochips') === '1'); } catch {} }, []);
  useEffect(() => { try { sessionStorage.setItem('veritas.chat.log', JSON.stringify(messages.filter((message) => message.persist !== false).slice(-24))); } catch {} }, [messages]);
  useEffect(() => { if (opened && !minimized) inputRef.current?.focus(); }, [opened, minimized]);
  useEffect(() => {
    const open = () => { setOpened(true); setMinimized(false); };
    const click = (event) => { if (event.target.closest?.('[data-k="help"]')) { event.preventDefault(); open(); } };
    const key = (event) => { if (event.key === 'Escape') setOpened(false); };
    document.addEventListener('click', click); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('click', click); document.removeEventListener('keydown', key); abortRef.current?.abort(); };
  }, []);
  useEffect(() => { if (messagesRef.current) messagesRef.current.scrollTop = messagesRef.current.scrollHeight; }, [messages, busy, opened]);
  async function ask(value) {
    const text = String(value || '').trim(); if (!text || busy) return;
    if (text.length > 600) { setMessages((current) => [...current, { r: 'a', t: 'Please keep your question under 600 characters.' }].slice(-24)); return; }
    setInput(''); setBusy(true); setMessages((current) => [...current, { r: 'u', t: text }].slice(-24));
    const controller = new AbortController(); abortRef.current = controller; const requestId = ++requestIdRef.current; const timeout = setTimeout(() => controller.abort(), 45000);
    let reply = ''; let success = true;
    try {
      const response = await chatRequest('chat', idRef.current, text, controller.signal);
      const result = await response.json();
      if (result.error) { success = false; reply = result.status === 429 || result.status === 422 ? String(result.error) : 'Sorry, I could not answer that right now. Please try again in a moment.'; }
      else reply = String(result.reply || '');
    } catch (cause) { success = false; reply = cause.name === 'AbortError' ? 'That took too long. Please try again.' : "I can't reach the system right now. Please check your connection and try again."; }
    clearTimeout(timeout); if (requestId !== requestIdRef.current) return; abortRef.current = null; setBusy(false); setMessages((current) => [...current, { r: 'a', t: reply, persist: success }].slice(-24));
  }
  async function reset() {
    requestIdRef.current += 1; setMessages([]); setBusy(false); abortRef.current?.abort(); abortRef.current = null;
    try { await chatRequest('chat/reset', idRef.current); } catch {}
  }
  useEffect(() => { window.VeritasChat = { open: () => { setOpened(true); setMinimized(false); }, ask: (text) => { setOpened(true); setMinimized(false); void ask(text); } }; return () => { delete window.VeritasChat; }; }, [busy]);
  return <>
    <button id="nbbtn" aria-label="Open VERITAS Help Assistant" title="VERITAS Help Assistant" aria-expanded={opened} onClick={() => { setOpened((value) => !value); setMinimized(false); }}><Icon /><i className="ndot" id="ndot" /></button>
    <div id="nb" role="dialog" aria-label="VERITAS Help Assistant" aria-modal="false" className={`${opened ? 'open' : ''} ${minimized ? 'min' : ''}`}><div className="nh"><div className="bot"><Icon /></div><div style={{ flex: 1, minWidth: 0 }}><b>VERITAS HELP ASSISTANT</b><small id="nbs">Answers about this website</small></div><button id="ncl" title="Clear chat" aria-label="Clear chat" onClick={reset}>♲</button><button id="nmin" title="Minimize" aria-label="Minimize" onClick={() => setMinimized((value) => !value)}>−</button><button id="nx" title="Close" aria-label="Close" onClick={() => setOpened(false)}>×</button></div>
      <div id="msgs" aria-live="polite" ref={messagesRef}><div className="m a">{WELCOME}</div>{messages.map((message, index) => <div className={`m ${message.r === 'u' ? 'u' : 'a'}`} key={`${index}-${message.t}`}>{message.t}</div>)}{busy && <div className="m a t"><span className="think"><i /><i /><i /><span className="tl">Thinking…</span></span></div>}</div>
      <button type="button" id="chtg" aria-expanded={!hideChips} onClick={() => { const next = !hideChips; setHideChips(next); try { localStorage.setItem('veritas_nochips', next ? '1' : '0'); } catch {} }}>{hideChips ? '▴ Show suggestions' : '▾ Hide suggestions'}</button>
      <div id="chips" hidden={hideChips}>{CHIPS.map((chip) => <button key={chip} type="button" data-q={chip} disabled={busy} onClick={() => ask(chip)}>{chip}</button>)}</div>
      <form id="cf" onSubmit={(event) => { event.preventDefault(); void ask(input); }}><input ref={inputRef} type="text" id="ci" placeholder="Ask about this website…" autoComplete="off" maxLength={600} aria-label="Message" value={input} onChange={(event) => setInput(event.target.value)} /><button className="pri" id="csend" disabled={busy || !input.trim()}>Send</button></form>
    </div>
  </>;
}
