import React, { useEffect, useState } from 'react';
import { supabaseAuth } from '../Functions/supabaseAuth.js';

const defaultSettings = { apiUrl: window.VERITAS_API_URL || '', cameraStream: '', audit: 'checking' };

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState(() => window.__VERITAS_ADMIN_SETTINGS_SNAPSHOT__?.() || defaultSettings);
  const [authorized, setAuthorized] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState('checking');

  useEffect(() => {
    let active = true;
    const receive = () => { if (active) setSettings(window.__VERITAS_ADMIN_SETTINGS_SNAPSHOT__?.() || defaultSettings); };
    window.addEventListener('veritas-admin-overview-update', receive);
    receive();
    supabaseAuth.checkConnection()
      .then(() => { if (active) setSupabaseStatus('online'); })
      .catch(() => { if (active) setSupabaseStatus('offline'); });
    (async () => {
      try {
        await window.V.api('admin/me', {}, { noRedirect: true });
        if (active) setAuthorized(true);
      } catch {
        try { sessionStorage.removeItem('veritas.portal.token'); } catch {}
        if (active) location.replace('/portal.html?page=admin-login&expired=1&to=admin');
      }
    })();
    return () => { active = false; window.removeEventListener('veritas-admin-overview-update', receive); };
  }, []);

  if (!authorized) return <div className="pg"><section className="panel"><h1>Settings</h1><p className="mut">Verifying your administrator session…</p></section></div>;
  const audit = settings.audit === 'available' ? <span className="b b-g">Available</span> : settings.audit === 'checking' ? <span className="b b-n">Checking</span> : <span className="b b-n">Not exposed</span>;
  const supabase = supabaseStatus === 'online' ? <span className="b b-g">Connected</span> : supabaseStatus === 'checking' ? <span className="b b-n">Checking</span> : <span className="b b-r">Offline</span>;
  return <div className="pg"><h1>Settings</h1><p className="sub">Connection values are configured in the website JavaScript configuration. This page reports the values in use; it does not edit secrets or credentials.</p>
    <section className="panel"><div className="kv"><div><small>Apps Script URL</small><code style={{ wordBreak: 'break-all' }}>{settings.apiUrl || 'Not set'}</code></div><div><small>Supabase Auth service</small>{supabase}</div><div><small>Camera stream</small><code style={{ wordBreak: 'break-all' }}>{settings.cameraStream || 'Not set'}</code></div><div><small>Review timestamps from backend</small>{audit}</div></div>
      <p className="mut">Connection values are in <code>Website/public/legacy/assets/js/veritas-config.js</code> and the CONFIG section in <code>admin-inline-01.js</code>. Keep private service credentials out of published files.</p>
      <div className="mut">Endpoints used: <code>GET ?path=all</code> <code>GET ?path=audit</code> (optional) <code>POST vehicles/delete</code> <code>violations/approve</code> <code>violations/reject</code>.</div>
    </section>
    <section className="panel"><h2>Glossary</h2><div className="mut"><p><abbr title="Optical character recognition">OCR</abbr> reads plate text.</p><p><abbr title="The identifier assigned while tracking one vehicle">Track ID</abbr> helps follow the same vehicle through frames.</p><p><abbr title="A periodic signal that a camera service is available">Heartbeat</abbr> shows that a camera program has recently checked in.</p><p><abbr title="A model's estimated probability for a detection">Confidence</abbr> is shown from zero to one hundred percent.</p><p><abbr title="Motion JPEG, the format used for the local video stream">MJPEG</abbr> is the stream format used by the local camera bridge.</p></div></section>
  </div>;
}
