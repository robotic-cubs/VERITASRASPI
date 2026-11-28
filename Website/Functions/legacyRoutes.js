export const PORTAL_PAGES = {
  index: 'index.html',
  '3-register': '3-register.html',
  'admin-login': 'admin-login.html',
  app: 'app.html',
  profile: 'app.html',
  forgot: 'forgot.html',
  login: 'login.html',
  'portal-admin': 'portal-admin.html',
  'portal-admin-vehicles': 'portal-admin.html',
  'portal-admin-unassigned': 'portal-admin.html',
  'portal-admin-overview': 'portal-admin.html',
  'portal-admin-payments': 'portal-admin.html',
  'portal-admin-disputes': 'portal-admin.html',
  'portal-admin-fines': 'portal-admin.html',
  privacy: 'privacy.html',
  signup: 'signup.html',
  terms: 'terms.html',
  track: 'track.html',
};

const DIRECT_ENTRIES = {
  index: '/index.html',
  login: '/login.html',
  '3-register': '/register.html',
  forgot: '/forgot.html',
};

export function reactEntryForHref(href, baseUrl) {
  let target;
  try {
    target = new URL(href, baseUrl);
  } catch {
    return null;
  }
  if (target.origin !== window.location.origin) return null;

  if (target.pathname.endsWith('/legacy/admin.html')) {
    const entry = new URL('/admin.html', target.origin);
    entry.search = target.search;
    entry.hash = target.hash;
    return entry.href;
  }

  const match = target.pathname.match(/\/legacy\/portal\/([^/]+)\.html$/);
  if (!match || !Object.hasOwn(PORTAL_PAGES, match[1])) return null;
  const query = new URLSearchParams(target.search);
  const entry = new URL(DIRECT_ENTRIES[match[1]] || '/portal.html', target.origin);
  if (!DIRECT_ENTRIES[match[1]]) query.set('page', match[1]);
  entry.search = query.toString();
  entry.hash = target.hash;
  return entry.href;
}

export function getPortalPage(page) {
  return Object.hasOwn(PORTAL_PAGES, page) ? PORTAL_PAGES[page] : PORTAL_PAGES.index;
}
