const SESSION_KEY = 'veritas.supabase.session';

function config() {
  const url = String(window.VERITAS_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(window.VERITAS_SUPABASE_PUBLISHABLE_KEY || '');
  if (!url || !key) throw new Error('Supabase is not configured for this website.');
  return { url, key };
}

function readSession() {
  try {
    const value = JSON.parse(sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) || 'null');
    if (value?.access_token && !sessionStorage.getItem(SESSION_KEY)) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
    return value && value.access_token ? value : null;
  } catch {
    return null;
  }
}

function saveSession(session) {
  if (!session?.access_token) return null;
  const saved = {
    access_token: session.access_token,
    refresh_token: session.refresh_token || '',
    expires_at: session.expires_at || (session.expires_in ? Math.floor(Date.now() / 1000) + session.expires_in : null),
    token_type: session.token_type || 'bearer',
    user: session.user || null,
  };
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(saved)); } catch {}
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(saved)); } catch {}
  return saved;
}

function clearSession() {
  try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  try { localStorage.removeItem(SESSION_KEY); } catch {}
}

async function validSession() {
  const session = readSession();
  if (!session) return null;
  if (!session.expires_at || session.expires_at > Math.floor(Date.now() / 1000) + 45) return session;
  if (!session.refresh_token) {
    clearSession();
    return null;
  }
  try {
    return saveSession(await request('token', {
      method: 'POST',
      body: { refresh_token: session.refresh_token },
      query: { grant_type: 'refresh_token' },
    }));
  } catch (error) {
    if (error.status === 400 || error.status === 401) clearSession();
    throw error;
  }
}

async function request(path, { method = 'GET', body, accessToken, query } = {}) {
  const { url, key } = config();
  const target = new URL(`${url}/auth/v1/${path}`);
  if (query) Object.entries(query).forEach(([name, value]) => value != null && target.searchParams.set(name, value));
  const headers = { apikey: key, Authorization: `Bearer ${accessToken || key}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(target, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const error = new Error(data?.msg || data?.message || data?.error_description || data?.error || `Supabase request failed (${response.status}).`);
    error.status = response.status;
    error.code = data?.code || data?.error_code || '';
    throw error;
  }
  return data;
}

async function rest(path, { method = 'GET', body } = {}) {
  const { url, key } = config();
  const session = await validSession();
  if (!session?.access_token) throw new Error('Sign in to your VERITAS account and try again.');
  const headers = {
    apikey: key,
    Authorization: `Bearer ${session.access_token}`,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'return=representation';
  }
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const error = new Error(data?.message || data?.details || `Supabase database request failed (${response.status}).`);
    error.status = response.status;
    error.code = data?.code || '';
    throw error;
  }
  return data;
}

export const supabaseAuth = {
  isEnabled() {
    return Boolean(window.VERITAS_SUPABASE_AUTH_ENABLED);
  },

  isPortalEnabled() {
    return Boolean(window.VERITAS_SUPABASE_AUTH_ENABLED && window.VERITAS_SUPABASE_API_ENABLED);
  },

  async checkConnection() {
    await request('health');
    return { ok: true, projectUrl: config().url };
  },

  getSession: validSession,
  clearSession,

  async signUp({ email, password, metadata = {}, redirectTo } = {}) {
    if (!this.isEnabled()) throw new Error('Supabase sign-up is not enabled for the portal yet.');
    const data = await request('signup', {
      method: 'POST',
      body: { email, password, data: metadata },
      query: redirectTo ? { redirect_to: redirectTo } : undefined,
    });
    saveSession(data);
    return data;
  },

  async signInWithPassword({ email, password } = {}) {
    if (!this.isEnabled()) throw new Error('Supabase sign-in is not enabled for the portal yet.');
    const data = await request('token', { method: 'POST', body: { email, password }, query: { grant_type: 'password' } });
    saveSession(data);
    return data;
  },

  async verifyEmail({ email, token, type = 'signup' } = {}) {
    const data = await request('verify', { method: 'POST', body: { email, token, type } });
    saveSession(data);
    return data;
  },

  async resendSignupCode(email) {
    return request('resend', { method: 'POST', body: { type: 'signup', email } });
  },

  async completeSignup() {
    const session = await validSession();
    if (!session?.access_token) throw new Error('Verify your email before completing registration.');
    const { url, key } = config();
    const response = await fetch(`${url}/functions/v1/veritas-api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ path: 'portal/signup/complete' }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.error) {
      const error = new Error(data?.error || `Could not complete registration (${response.status}).`);
      error.status = response.status;
      error.code = data?.code || '';
      error.field = data?.field || '';
      throw error;
    }
    return data;
  },

  async sendPasswordReset(email, redirectTo) {
    return request('recover', {
      method: 'POST',
      body: { email },
      query: redirectTo ? { redirect_to: redirectTo } : undefined,
    });
  },

  async updatePassword(password) {
    const session = await validSession();
    if (!session?.access_token) throw new Error('Sign in again before changing your password.');
    const data = await request('user', { method: 'PUT', body: { password }, accessToken: session.access_token });
    saveSession({ ...session, user: data });
    return data;
  },

  async getUser() {
    const session = await validSession();
    if (!session?.access_token) return null;
    try {
      return await request('user', { accessToken: session.access_token });
    } catch (error) {
      if (error.status === 401) clearSession();
      throw error;
    }
  },

  async getProfile() {
    const user = await this.getUser();
    if (!user?.id) return null;
    const query = new URLSearchParams({
      select: 'id,email,role,status,admin_permissions,first_name,last_name',
      id: `eq.${user.id}`,
      limit: '1',
    });
    const rows = await rest(`profiles?${query.toString()}`);
    return Array.isArray(rows) ? rows[0] || null : null;
  },

  async requireAdmin() {
    const profile = await this.getProfile();
    if (!profile || profile.status !== 'Active' || !['admin', 'super_admin'].includes(profile.role)) {
      const error = new Error('This account does not have VERITAS administrator access.');
      error.code = 'forbidden';
      throw error;
    }
    return profile;
  },

  async signInAsAdmin({ email, password } = {}) {
    await this.signInWithPassword({ email, password });
    try {
      return await this.requireAdmin();
    } catch (error) {
      try { await this.signOut(); } catch {}
      throw error;
    }
  },

  async signOut() {
    const session = await validSession();
    if (!session?.access_token) return;
    try { await request('logout', { method: 'POST', accessToken: session.access_token }); }
    finally { clearSession(); }
  },
};
