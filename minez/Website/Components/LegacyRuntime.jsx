import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { reactEntryForHref } from '../Functions/legacyRoutes.js';

function resolveAsset(value, pageUrl) {
  if (!value || value.startsWith('#') || value.startsWith('data:') || value.startsWith('blob:') || value.startsWith('javascript:')) return value;
  try { return new URL(value, pageUrl).href; } catch { return value; }
}

export default function LegacyRuntime({ src }) {
  const mountRef = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const addedHeadNodes = [];
    const addedScripts = [];
    const childRoots = [];
    let navigationHandler = null;
    let driverRouteHandler = null;
    const originalTitle = document.title;
    const originalBodyClass = document.body.className;
    const originalReactRoute = window.__VERITAS_REACT_ROUTE__;
    const originalAdminNavigate = window.__VERITAS_ADMIN_NAVIGATE__;
    const originalAdminOverview = window.__VERITAS_REACT_ADMIN_OVERVIEW__;
    const originalAdminLive = window.__VERITAS_REACT_ADMIN_LIVE__;
    const originalAdminVmon = window.__VERITAS_REACT_ADMIN_VMON__;
    const originalAdminViolations = window.__VERITAS_REACT_ADMIN_VIOLATIONS__;
    const originalAdminReports = window.__VERITAS_REACT_ADMIN_REPORTS__;
    const originalAdminVehicles = window.__VERITAS_REACT_ADMIN_VEHICLES__;
    const originalAdminPeds = window.__VERITAS_REACT_ADMIN_PEDS__;
    const originalAdminSignals = window.__VERITAS_REACT_ADMIN_SIGNALS__;
    const originalAdminHealth = window.__VERITAS_REACT_ADMIN_HEALTH__;
    const originalAdminAdmins = window.__VERITAS_REACT_ADMIN_ADMINS__;
    const originalAdminSettings = window.__VERITAS_REACT_ADMIN_SETTINGS__;

    async function start() {
      try {
        const pageUrl = new URL(src, document.baseURI);
        window.__VERITAS_REACT_ROUTE__ = (href) => reactEntryForHref(href, pageUrl);
        const response = await fetch(pageUrl.href);
        if (!response.ok) throw new Error(`Page request failed (${response.status})`);
        const html = await response.text();
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        if (!active || !mountRef.current) return;
        const isPublicChatbot = [...parsed.body.querySelectorAll('script[src]')].some((node) => new URL(node.getAttribute('src'), pageUrl).pathname.endsWith('/chatbot.js'));

        const isAdminPage = pageUrl.pathname.endsWith('/legacy/admin.html');
        const isAdminOverview = isAdminPage && (!location.hash || location.hash === '#overview');
        const isAdminLive = isAdminPage && location.hash === '#live';
        const isAdminVmon = isAdminPage && location.hash === '#vmon';
        const isAdminViolations = isAdminPage && location.hash === '#violations';
        const isAdminReports = isAdminPage && location.hash === '#reports';
        const isAdminVehicles = isAdminPage && location.hash === '#vehicles';
        const isAdminPeds = isAdminPage && location.hash === '#peds';
        const isAdminSignals = isAdminPage && location.hash === '#signals';
        const isAdminHealth = isAdminPage && location.hash === '#health';
        const isAdminAdmins = isAdminPage && location.hash === '#admins';
        const isAdminSettings = isAdminPage && location.hash === '#settings';
        const isPortalHome = pageUrl.pathname.endsWith('/legacy/portal/index.html');
        const isPortalPrivacy = pageUrl.pathname.endsWith('/legacy/portal/privacy.html');
        const isPortalTerms = pageUrl.pathname.endsWith('/legacy/portal/terms.html');
        const isPortalLegal = isPortalPrivacy || isPortalTerms;
        if (isAdminPage) {
          // Every admin tab is rendered by AdminRouteView in this same runtime.
          // Keep the legacy script's fallback renderer from replacing that React tree.
          window.__VERITAS_REACT_ADMIN_OVERVIEW__ = true;
          window.__VERITAS_REACT_ADMIN_LIVE__ = true;
          window.__VERITAS_REACT_ADMIN_VMON__ = true;
          window.__VERITAS_REACT_ADMIN_VIOLATIONS__ = true;
          window.__VERITAS_REACT_ADMIN_REPORTS__ = true;
          window.__VERITAS_REACT_ADMIN_VEHICLES__ = true;
          window.__VERITAS_REACT_ADMIN_PEDS__ = true;
          window.__VERITAS_REACT_ADMIN_SIGNALS__ = true;
          window.__VERITAS_REACT_ADMIN_HEALTH__ = true;
          window.__VERITAS_REACT_ADMIN_ADMINS__ = true;
          window.__VERITAS_REACT_ADMIN_SETTINGS__ = true;
          window.__VERITAS_ADMIN_NAVIGATE__ = (hash) => {
            if (location.hash !== hash) location.hash = hash;
            else window.dispatchEvent(new Event('veritas-admin-route-request'));
          };
        }
        if (isAdminPage) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-admin-route-root"></div>';
        }
        if (isPortalHome) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-public-home-root"></div>';
        }
        if (isPortalLegal) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-public-legal-root"></div>';
        }
        const isDriverLogin = pageUrl.pathname.endsWith('/legacy/portal/login.html');
        const isVehicleRegistration = pageUrl.pathname.endsWith('/legacy/portal/3-register.html');
        const isPasswordRecovery = pageUrl.pathname.endsWith('/legacy/portal/forgot.html');
        const isSignup = pageUrl.pathname.endsWith('/legacy/portal/signup.html');
        const isTrack = pageUrl.pathname.endsWith('/legacy/portal/track.html');
        const isAdminLogin = pageUrl.pathname.endsWith('/legacy/portal/admin-login.html');
        const isDriverApp = pageUrl.pathname.endsWith('/legacy/portal/app.html');
        const isDriverProfile = isDriverApp && (new URLSearchParams(location.search).get('page') === 'profile' || location.hash.startsWith('#/profile'));
        const driverHashPage = (location.hash || '#/dashboard').slice(2).split('/')[0];
        const isDriverAccount = isDriverApp && (isDriverProfile || ['dashboard', 'vehicles', 'violations', 'payments', 'pay-return'].includes(driverHashPage));
        const activeDriverPage = isDriverProfile ? 'profile' : driverHashPage === 'pay-return' ? 'payments' : driverHashPage;
        const isPortalAdmin = pageUrl.pathname.endsWith('/legacy/portal/portal-admin.html');
        const isPortalAdminVehicles = isPortalAdmin && (new URLSearchParams(location.search).get('page') === 'portal-admin-vehicles' || location.hash.startsWith('#/vehicles'));
        const isPortalAdminUnassigned = isPortalAdmin && (new URLSearchParams(location.search).get('page') === 'portal-admin-unassigned' || location.hash.startsWith('#/unassigned'));
        const portalAdminTaskPages = ['overview', 'payments', 'disputes', 'fines'];
        const requestedAdminTask = (new URLSearchParams(location.search).get('page') || '').replace(/^portal-admin-/, '');
        const isPortalAdminTasks = isPortalAdmin && (portalAdminTaskPages.includes(requestedAdminTask) || portalAdminTaskPages.some((name) => location.hash.startsWith(`#/${name}`)));
        const isPortalAdminReact = isPortalAdminVehicles || isPortalAdminUnassigned || isPortalAdminTasks;
        if (isDriverAccount) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = isDriverProfile ? '<div id="react-driver-profile-root"></div>' : '<div id="react-driver-account-root"></div>';
        }
        if (isPortalAdminTasks) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-portal-admin-tasks-root"></div>';
        }
        if (isPortalAdminVehicles || isPortalAdminUnassigned) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = isPortalAdminVehicles ? '<div id="react-ownership-review-root"></div>' : '<div id="react-unassigned-violations-root"></div>';
        }
        if (isAdminPage) parsed.body.querySelector('#nav')?.replaceChildren();
        if (isDriverLogin) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-driver-login-root"></div>';
          for (const script of parsed.body.querySelectorAll('script[src]')) {
            if (new URL(script.getAttribute('src'), pageUrl).pathname.endsWith('/login-inline-02.js')) script.remove();
          }
        }
        if (isVehicleRegistration) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-vehicle-registration-root"></div>';
        }
        if (isPasswordRecovery) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-password-recovery-root"></div>';
        }
        if (isSignup) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-signup-root"></div>';
        }
        if (isTrack) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-track-root"></div>';
        }
        if (isAdminLogin) {
          const main = parsed.body.querySelector('#main');
          if (main) main.innerHTML = '<div id="react-admin-login-root"></div>';
        }

        document.title = parsed.title || originalTitle;
        document.body.className = parsed.body.className;
        if (isAdminPage) document.body.classList.add('veritas-lite-admin-dashboard');
        if (isDriverApp || isPortalAdmin) document.body.classList.add('veritas-lite-portal-dashboard');
        const base = document.createElement('base');
        base.href = pageUrl.href;
        document.head.appendChild(base);
        addedHeadNodes.push(base);
        for (const node of parsed.head.querySelectorAll('link[rel="stylesheet"], link[rel="icon"], style')) {
          const copy = node.cloneNode(true);
          if (copy instanceof HTMLLinkElement) copy.href = resolveAsset(copy.getAttribute('href'), pageUrl);
          document.head.appendChild(copy);
          addedHeadNodes.push(copy);
        }
        if (isPublicChatbot && ![...parsed.head.querySelectorAll('link[rel="stylesheet"]')].some((node) => new URL(node.getAttribute('href'), pageUrl).pathname.endsWith('/chatbot.css'))) {
          const style = document.createElement('link');
          style.rel = 'stylesheet'; style.href = resolveAsset('assets/css/chatbot.css', pageUrl);
          document.head.appendChild(style); addedHeadNodes.push(style);
        }
        for (const node of parsed.body.querySelectorAll('[src], [href]')) {
          if (node.hasAttribute('src')) node.setAttribute('src', resolveAsset(node.getAttribute('src'), pageUrl));
          if (node.hasAttribute('href')) {
            const rawHref = node.getAttribute('href');
            const resolved = resolveAsset(rawHref, pageUrl);
            node.setAttribute('href', rawHref.startsWith('#') ? rawHref : (reactEntryForHref(resolved, pageUrl) || resolved));
          }
        }
        const scriptNodes = [...parsed.body.querySelectorAll('script')];
        scriptNodes.forEach((node) => node.remove());
        mountRef.current.innerHTML = parsed.body.innerHTML;
        const runtimeScripts = [...parsed.head.querySelectorAll('script'), ...scriptNodes];
        const preloadedRuntimeScripts = new Set();
        const preloadRuntimeScript = async (suffix) => {
          const original = runtimeScripts.find((node) => node.getAttribute('src') && new URL(node.getAttribute('src'), pageUrl).pathname.endsWith(suffix));
          if (!original) throw new Error(`Required page script was not found: ${suffix}`);
          const script = document.createElement('script');
          script.src = resolveAsset(original.getAttribute('src'), pageUrl);
          script.async = false;
          await new Promise((resolve, reject) => {
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Could not load ${script.src}`));
            document.body.appendChild(script);
            addedScripts.push(script);
          });
          preloadedRuntimeScripts.add(original);
        };
        const preloadRuntimeModule = async (url) => {
          const script = document.createElement('script');
          script.type = 'module';
          script.src = url;
          await new Promise((resolve, reject) => {
            script.onload = resolve;
            script.onerror = () => reject(new Error(`Could not load ${script.src}`));
            document.body.appendChild(script);
            addedScripts.push(script);
          });
        };
        const isPortalRuntimePage = pageUrl.pathname.includes('/legacy/portal/');
        const needsPublicShell = isVehicleRegistration || isPasswordRecovery || isSignup || isTrack || isAdminLogin || isPortalHome || isPortalLegal;
        if (isAdminPage || isPortalRuntimePage) await preloadRuntimeScript('/veritas-config.js');
        // React admin pages share the portal API/session client. Load it as a
        // module so its top-level `V` binding cannot collide with the legacy
        // admin script's own `const V` binding.
        if (isAdminPage) await preloadRuntimeModule(new URL('./portal/assets/js/api.js', pageUrl).href);
        if (isPortalRuntimePage) {
          await Promise.all([
            preloadRuntimeScript('/portal/assets/js/api.js'),
            ...((isDriverAccount || isPortalAdminReact) ? [
              preloadRuntimeScript('/portal/assets/js/car-nav.js'),
              preloadRuntimeScript('/portal/assets/js/ui.js'),
            ] : []),
          ]);
        }
        if (needsPublicShell) {
          await preloadRuntimeScript('/portal/assets/js/car-nav.js');
          await preloadRuntimeScript('/portal/assets/js/site.js');
        }
        if ((isDriverAccount || isPortalAdminReact) && !isPortalRuntimePage) {
          await preloadRuntimeScript('/portal/assets/js/car-nav.js');
          await preloadRuntimeScript('/portal/assets/js/ui.js');
        }
        if (isAdminPage) {
          mountRef.current.insertAdjacentHTML('beforeend', '<div id="react-admin-assistant-root"></div>');
        }
        if (isPublicChatbot) mountRef.current.insertAdjacentHTML('beforeend', '<div id="react-public-help-root"></div>');
        navigationHandler = (event) => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const anchor = event.target.closest?.('a[href]');
          if (!anchor) return;
          const rawHref = anchor.getAttribute('href');
          if (isDriverApp && rawHref.startsWith('/portal.html')) {
            const target = new URL(rawHref, location.href);
            if (target.searchParams.get('page') === 'app' && target.hash.startsWith('#/')) {
              event.preventDefault();
              if (location.hash !== target.hash) location.hash = target.hash;
              else driverRouteHandler?.();
              return;
            }
          }
          if (rawHref.startsWith('#')) {
            if (isAdminPage && ['#overview', '#live', '#vmon', '#violations', '#reports', '#vehicles', '#peds', '#signals', '#health', '#admins', '#settings'].includes(rawHref)) {
              event.preventDefault();
              window.__VERITAS_ADMIN_NAVIGATE__?.(rawHref);
              return;
            }
            if (isPortalAdmin && (isPortalAdminReact || ['vehicles', 'unassigned', ...portalAdminTaskPages].some((name) => rawHref.startsWith(`#/${name}`)))) {
              if (rawHref === '#logout') {
                event.preventDefault();
                return;
              }
              event.preventDefault();
              const target = new URL('/portal.html', window.location.origin);
              const routeKey = rawHref.slice(2).split('/')[0];
              const reactPage = ['vehicles', 'unassigned', ...portalAdminTaskPages].includes(routeKey);
              target.searchParams.set('page', reactPage ? `portal-admin-${routeKey}` : 'portal-admin');
              target.hash = rawHref;
              location.assign(target.href);
              return;
            }
            if (isDriverAccount && rawHref === '#logout') {
              event.preventDefault();
              return;
            }
            if (isDriverApp && (isDriverAccount || ['#/dashboard', '#/vehicles', '#/violations', '#/payments', '#/profile'].some((href) => rawHref.startsWith(href)))) {
              event.preventDefault();
              if (location.hash !== rawHref) location.hash = rawHref;
              else driverRouteHandler?.();
              return;
            }
            event.preventDefault();
            if (location.hash !== rawHref) location.hash = rawHref;
            else if (rawHref.length > 1) document.getElementById(decodeURIComponent(rawHref.slice(1)))?.scrollIntoView();
            return;
          }
          if (isAdminPage) {
            try {
              const targetUrl = new URL(rawHref, window.location.href);
              const hash = targetUrl.hash;
              if (targetUrl.pathname.endsWith('/admin.html') && hash && ['#overview', '#live', '#vmon', '#violations', '#reports', '#vehicles', '#peds', '#signals', '#health', '#admins', '#settings'].includes(hash)) {
                event.preventDefault();
                window.__VERITAS_ADMIN_NAVIGATE__?.(hash);
                return;
              }
            } catch {}
          }
          const target = reactEntryForHref(rawHref, pageUrl);
          if (target && target !== anchor.href) {
            event.preventDefault();
            location.assign(target);
          }
        };
        document.body.addEventListener('click', navigationHandler);

        if (isAdminPage) {
          const target = mountRef.current.querySelector('#nav');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminSidebar } = await import('./AdminSidebar.jsx');
            flushSync(() => root.render(<AdminSidebar />));
          }
        }
        if (isAdminPage) {
          const target = mountRef.current.querySelector('#react-admin-route-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminRouteView } = await import('./AdminRouteView.jsx');
            flushSync(() => root.render(<AdminRouteView />));
          }
        }
        if (isAdminLive) {
          const target = mountRef.current.querySelector('#react-admin-live-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminLiveMonitoringPage } = await import('../Pages/AdminLiveMonitoringPage.jsx');
            flushSync(() => root.render(<AdminLiveMonitoringPage />));
          }
        }
        if (isAdminVmon) {
          const target = mountRef.current.querySelector('#react-admin-vmon-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminVehicleMonitoringPage } = await import('../Pages/AdminVehicleMonitoringPage.jsx');
            flushSync(() => root.render(<AdminVehicleMonitoringPage />));
          }
        }
        if (isAdminViolations) {
          const target = mountRef.current.querySelector('#react-admin-violations-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminViolationsPage } = await import('../Pages/AdminViolationsPage.jsx');
            flushSync(() => root.render(<AdminViolationsPage />));
          }
        }
        if (isAdminReports) {
          const target = mountRef.current.querySelector('#react-admin-reports-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminReportsPage } = await import('../Pages/AdminReportsPage.jsx');
            flushSync(() => root.render(<AdminReportsPage />));
          }
        }
        if (isAdminVehicles) {
          const target = mountRef.current.querySelector('#react-admin-vehicles-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminVehicleDatabasePage } = await import('../Pages/AdminVehicleDatabasePage.jsx');
            flushSync(() => root.render(<AdminVehicleDatabasePage />));
          }
        }
        if (isAdminPeds || isAdminSignals || isAdminHealth) {
          const targetId = isAdminPeds ? 'react-admin-peds-root' : isAdminSignals ? 'react-admin-signals-root' : 'react-admin-health-root';
          const target = mountRef.current.querySelector(`#${targetId}`);
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { AdminPedestrianSafetyPage, AdminSignalStatusPage, AdminSystemHealthPage } = await import('../Pages/AdminTechnicalPages.jsx');
            const Page = isAdminPeds ? AdminPedestrianSafetyPage : isAdminSignals ? AdminSignalStatusPage : AdminSystemHealthPage;
            flushSync(() => root.render(<Page />));
          }
        }
        if (isAdminAdmins) {
          const target = mountRef.current.querySelector('#react-admin-admins-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminManagementPage } = await import('../Pages/AdminManagementPage.jsx');
            flushSync(() => root.render(<AdminManagementPage />));
          }
        }
        if (isAdminSettings) {
          const target = mountRef.current.querySelector('#react-admin-settings-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminSettingsPage } = await import('../Pages/AdminSettingsPage.jsx');
            flushSync(() => root.render(<AdminSettingsPage />));
          }
        }

        if (isAdminPage) {
          const target = mountRef.current.querySelector('#react-admin-assistant-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminHelpAssistant } = await import('../Pages/AdminHelpAssistant.jsx');
            flushSync(() => root.render(<AdminHelpAssistant />));
          }
        }

        for (const original of [...parsed.head.querySelectorAll('script'), ...scriptNodes]) {
          if (!active) return;
          if (preloadedRuntimeScripts.has(original)) continue;
          if (isVehicleRegistration && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/3-register-inline-01.js')) continue;
          if (isPasswordRecovery && original.getAttribute('src') && /\/forgot-inline-0[12]\.js$/.test(new URL(original.getAttribute('src'), pageUrl).pathname)) continue;
          if (isSignup && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/signup-inline-02.js')) continue;
          if (isSignup && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/signup-inline-01.js')) continue;
          if (isTrack && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/track-inline-01.js')) continue;
          if (isAdminLogin && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/admin-login-inline-01.js')) continue;
          if (isPortalHome && original.getAttribute('src') && /\/(index-inline-02|home)\.js$/.test(new URL(original.getAttribute('src'), pageUrl).pathname)) continue;
          if (isPublicChatbot && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/chatbot.js')) continue;
          if ((isPortalPrivacy && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/privacy-inline-01.js')) || (isPortalTerms && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/terms-inline-01.js'))) continue;
          if (isDriverAccount && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/app-inline-01.js')) continue;
          if (isPortalAdminReact && original.getAttribute('src') && new URL(original.getAttribute('src'), pageUrl).pathname.endsWith('/portal-admin-inline-01.js')) continue;
          const script = document.createElement('script');
          for (const attr of original.attributes) script.setAttribute(attr.name, attr.value);
          if (script.src) script.src = resolveAsset(original.getAttribute('src'), pageUrl);
          if (isPortalAdminReact && script.src && new URL(script.src).pathname.endsWith('/portal-admin.js')) {
            const clientUrl = new URL(script.src);
            clientUrl.searchParams.set('react', 'ownership-review');
            script.src = clientUrl.href;
          }
          else script.textContent = original.textContent;
          if (script.src) {
            script.async = false;
            await new Promise((resolve, reject) => {
              script.onload = resolve;
              script.onerror = () => reject(new Error(`Could not load ${script.src}`));
              document.body.appendChild(script);
              addedScripts.push(script);
            });
          } else {
            document.body.appendChild(script);
            addedScripts.push(script);
          }
        }
        if (isDriverLogin) {
          const target = mountRef.current.querySelector('#react-driver-login-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: DriverLoginForm } = await import('../Pages/LoginPage.jsx');
            flushSync(() => root.render(<DriverLoginForm />));
          }
        }
        if (isVehicleRegistration) {
          window.SITE?.mount({ active: 'register', rise: true });
          const target = mountRef.current.querySelector('#react-vehicle-registration-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: VehicleRegistrationForm } = await import('../Pages/RegisterPage.jsx');
            flushSync(() => root.render(<VehicleRegistrationForm />));
          }
        }
        if (isPasswordRecovery) {
          window.SITE?.mount({ active: 'login' });
          const target = mountRef.current.querySelector('#react-password-recovery-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PasswordRecoveryForm } = await import('../Pages/PasswordRecoveryPage.jsx');
            flushSync(() => root.render(<PasswordRecoveryForm />));
          }
        }
        if (isSignup) {
          window.SITE?.mount({ active: 'signup' });
          const target = mountRef.current.querySelector('#react-signup-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: SignupPage } = await import('../Pages/SignupPage.jsx');
            flushSync(() => root.render(<SignupPage />));
          }
        }
        if (isTrack) {
          window.SITE?.mount({ active: 'track', rise: true });
          const target = mountRef.current.querySelector('#react-track-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: RegistrationTrackingPage } = await import('../Pages/RegistrationTrackingPage.jsx');
            flushSync(() => root.render(<RegistrationTrackingPage />));
          }
        }
        if (isAdminLogin) {
          window.SITE?.mount({ active: 'admin' });
          const target = mountRef.current.querySelector('#react-admin-login-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: AdminLoginPage } = await import('../Pages/AdminLoginPage.jsx');
            flushSync(() => root.render(<AdminLoginPage />));
          }
        }
        if (isPortalHome) {
          window.SITE?.mount({ active: 'home' });
          const target = mountRef.current.querySelector('#react-public-home-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PublicHomePage } = await import('../Pages/PublicHomePage.jsx');
            flushSync(() => root.render(<PublicHomePage />));
          }
        }
        if (isPortalLegal) {
          window.SITE?.mount({ active: isPortalPrivacy ? 'privacy' : 'terms' });
          const target = mountRef.current.querySelector('#react-public-legal-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PublicLegalPage } = await import('../Pages/PublicLegalPage.jsx');
            flushSync(() => root.render(<PublicLegalPage page={isPortalPrivacy ? 'privacy' : 'terms'} />));
          }
        }
        if (isPublicChatbot) {
          const target = mountRef.current.querySelector('#react-public-help-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PublicHelpAssistant } = await import('../Pages/PublicHelpAssistant.jsx');
            flushSync(() => root.render(<PublicHelpAssistant />));
          }
        }
        if (isDriverAccount) {
          window.VUI?.shell({ active: activeDriverPage, foot: '<span class="dot"></span><span>VERITAS</span>', nav: [
            { h: 'MY ACCOUNT' },
            { k: 'dashboard', href: '#/dashboard', label: 'Dashboard', icon: 'grid' },
            { k: 'vehicles', href: '#/vehicles', label: 'My Vehicles', icon: 'car' },
            { k: 'violations', href: '#/violations', label: 'Violations', icon: 'warn' },
            { k: 'payments', href: '#/payments', label: 'Payments', icon: 'card' },
            { k: 'profile', href: '#/profile', label: 'Profile & Settings', icon: 'user' },
            { h: 'PORTAL' }, { k: 'home', href: 'index.html', label: 'Portal home', icon: 'home' },
            { h: 'SESSION' }, { k: 'logout', href: '#logout', label: 'Log out', icon: 'out' },
          ] });
          const target = mountRef.current.querySelector(isDriverProfile ? '#react-driver-profile-root' : '#react-driver-account-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            let routeVersion = 0;
            driverRouteHandler = async () => {
              const routeName = location.hash === '#help' || (!location.hash && new URLSearchParams(location.search).get('page') === 'profile') ? 'profile' : ((location.hash || '#/dashboard').slice(2).split('/')[0] || 'dashboard');
              const page = routeName === 'pay-return' || routeName === 'pay-cancel' ? 'payments' : routeName;
              const currentVersion = ++routeVersion;
              window.VUI?.setActive(page);
              let content;
              if (page === 'profile') {
                const { default: DriverProfilePage } = await import('../Pages/DriverProfilePage.jsx');
                content = <DriverProfilePage />;
              } else if (page === 'violations') {
                const { default: DriverViolationsPage } = await import('../Pages/DriverViolationsPage.jsx');
                content = <DriverViolationsPage />;
              } else if (page === 'payments') {
                const { default: DriverPaymentsPage } = await import('../Pages/DriverPaymentsPage.jsx');
                const returnId = routeName === 'pay-return' ? decodeURIComponent(location.hash.split('/')[2] || '') : '';
                content = <DriverPaymentsPage returnId={returnId} />;
              } else {
                const { default: DriverAccountPage } = await import('../Pages/DriverAccountPage.jsx');
                content = <DriverAccountPage page={page === 'vehicles' ? 'vehicles' : 'dashboard'} />;
              }
              if (currentVersion === routeVersion && active) flushSync(() => root.render(content));
            };
            addEventListener('hashchange', driverRouteHandler);
            await driverRouteHandler();
          }
        }
        if (isPortalAdminVehicles) {
          window.VUI?.shell({ active: 'vehicles', foot: '<span class="dot"></span><span>Portal administration</span>', nav: [
            { h: 'PORTAL ADMINISTRATION' },
            { k: 'overview', href: '#/overview', label: 'Overview', icon: 'grid' },
            { k: 'vehicles', href: '#/vehicles', label: 'Ownership Verification', icon: 'check' },
            { k: 'unassigned', href: '#/unassigned', label: 'Unassigned Violations', icon: 'warn' },
            { k: 'payments', href: '#/payments', label: 'Payment Verification', icon: 'card' },
            { k: 'disputes', href: '#/disputes', label: 'Disputes', icon: 'chat' },
            { k: 'fines', href: '#/fines', label: 'Penalty Amounts', icon: 'coin' },
            { h: 'SYSTEM' }, { k: 'admindash', href: '../admin.html', label: 'Traffic dashboard', icon: 'dash' },
            { k: 'driver', href: 'app.html', label: 'My driver account', icon: 'user' },
            { k: 'logout', href: '#logout', label: 'Log out', icon: 'out' },
          ] });
          const target = mountRef.current.querySelector('#react-ownership-review-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PortalAdminGuard } = await import('./PortalAdminGuard.jsx');
            const { default: OwnershipReviewPage } = await import('../Pages/OwnershipReviewPage.jsx');
            flushSync(() => root.render(<PortalAdminGuard><OwnershipReviewPage /></PortalAdminGuard>));
          }
        }
        if (isPortalAdminUnassigned) {
          window.VUI?.shell({ active: 'unassigned', foot: '<span class="dot"></span><span>Portal administration</span>', nav: [
            { h: 'PORTAL ADMINISTRATION' },
            { k: 'overview', href: '#/overview', label: 'Overview', icon: 'grid' },
            { k: 'vehicles', href: '#/vehicles', label: 'Ownership Verification', icon: 'check' },
            { k: 'unassigned', href: '#/unassigned', label: 'Unassigned Violations', icon: 'warn' },
            { k: 'payments', href: '#/payments', label: 'Payment Verification', icon: 'card' },
            { k: 'disputes', href: '#/disputes', label: 'Disputes', icon: 'chat' },
            { k: 'fines', href: '#/fines', label: 'Penalty Amounts', icon: 'coin' },
            { h: 'SYSTEM' }, { k: 'admindash', href: '../admin.html', label: 'Traffic dashboard', icon: 'dash' },
            { k: 'driver', href: 'app.html', label: 'My driver account', icon: 'user' },
            { k: 'logout', href: '#logout', label: 'Log out', icon: 'out' },
          ] });
          const target = mountRef.current.querySelector('#react-unassigned-violations-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PortalAdminGuard } = await import('./PortalAdminGuard.jsx');
            const { default: UnassignedViolationsPage } = await import('../Pages/UnassignedViolationsPage.jsx');
            flushSync(() => root.render(<PortalAdminGuard><UnassignedViolationsPage /></PortalAdminGuard>));
          }
        }
        if (isPortalAdminTasks) {
          const active = requestedAdminTask || location.hash.slice(2).split('/')[0] || 'overview';
          window.VUI?.shell({ active, foot: '<span class="dot"></span><span>Portal administration</span>', nav: [
            { h: 'PORTAL ADMINISTRATION' },
            { k: 'overview', href: '#/overview', label: 'Overview', icon: 'grid' },
            { k: 'vehicles', href: '#/vehicles', label: 'Ownership Verification', icon: 'check' },
            { k: 'unassigned', href: '#/unassigned', label: 'Unassigned Violations', icon: 'warn' },
            { k: 'payments', href: '#/payments', label: 'Payment Verification', icon: 'card' },
            { k: 'disputes', href: '#/disputes', label: 'Disputes', icon: 'chat' },
            { k: 'fines', href: '#/fines', label: 'Penalty Amounts', icon: 'coin' },
            { h: 'SYSTEM' }, { k: 'admindash', href: '../admin.html', label: 'Traffic dashboard', icon: 'dash' },
            { k: 'driver', href: 'app.html', label: 'My driver account', icon: 'user' },
            { k: 'logout', href: '#logout', label: 'Log out', icon: 'out' },
          ] });
          const target = mountRef.current.querySelector('#react-portal-admin-tasks-root');
          if (target) {
            const root = createRoot(target);
            childRoots.push(root);
            const { default: PortalAdminGuard } = await import('./PortalAdminGuard.jsx');
            const { default: PortalAdminTasksPage } = await import('../Pages/PortalAdminTasksPage.jsx');
            flushSync(() => root.render(<PortalAdminGuard><PortalAdminTasksPage page={active} /></PortalAdminGuard>));
          }
        }
        // The original pages used standalone documents. Replay load handlers after their
        // scripts are installed so their existing startup hooks still run in this mount.
        window.dispatchEvent(new Event('load'));
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      }
    }

    start();
    return () => {
      active = false;
      childRoots.forEach((root) => root.unmount());
      if (navigationHandler) document.body.removeEventListener('click', navigationHandler);
      if (driverRouteHandler) removeEventListener('hashchange', driverRouteHandler);
      addedScripts.forEach((node) => node.remove());
      addedHeadNodes.forEach((node) => node.remove());
      if (mountRef.current) mountRef.current.replaceChildren();
      document.title = originalTitle;
      document.body.className = originalBodyClass;
      if (window.__VERITAS_REACT_ROUTE__) {
        if (originalReactRoute === undefined) delete window.__VERITAS_REACT_ROUTE__;
        else window.__VERITAS_REACT_ROUTE__ = originalReactRoute;
      }
      if (originalAdminNavigate === undefined) delete window.__VERITAS_ADMIN_NAVIGATE__;
      else window.__VERITAS_ADMIN_NAVIGATE__ = originalAdminNavigate;
      if (originalAdminOverview === undefined) delete window.__VERITAS_REACT_ADMIN_OVERVIEW__;
      else window.__VERITAS_REACT_ADMIN_OVERVIEW__ = originalAdminOverview;
      if (originalAdminLive === undefined) delete window.__VERITAS_REACT_ADMIN_LIVE__;
      else window.__VERITAS_REACT_ADMIN_LIVE__ = originalAdminLive;
      if (originalAdminVmon === undefined) delete window.__VERITAS_REACT_ADMIN_VMON__;
      else window.__VERITAS_REACT_ADMIN_VMON__ = originalAdminVmon;
      if (originalAdminViolations === undefined) delete window.__VERITAS_REACT_ADMIN_VIOLATIONS__;
      else window.__VERITAS_REACT_ADMIN_VIOLATIONS__ = originalAdminViolations;
      if (originalAdminReports === undefined) delete window.__VERITAS_REACT_ADMIN_REPORTS__;
      else window.__VERITAS_REACT_ADMIN_REPORTS__ = originalAdminReports;
      if (originalAdminVehicles === undefined) delete window.__VERITAS_REACT_ADMIN_VEHICLES__;
      else window.__VERITAS_REACT_ADMIN_VEHICLES__ = originalAdminVehicles;
      if (originalAdminPeds === undefined) delete window.__VERITAS_REACT_ADMIN_PEDS__;
      else window.__VERITAS_REACT_ADMIN_PEDS__ = originalAdminPeds;
      if (originalAdminSignals === undefined) delete window.__VERITAS_REACT_ADMIN_SIGNALS__;
      else window.__VERITAS_REACT_ADMIN_SIGNALS__ = originalAdminSignals;
      if (originalAdminHealth === undefined) delete window.__VERITAS_REACT_ADMIN_HEALTH__;
      else window.__VERITAS_REACT_ADMIN_HEALTH__ = originalAdminHealth;
      if (originalAdminAdmins === undefined) delete window.__VERITAS_REACT_ADMIN_ADMINS__;
      else window.__VERITAS_REACT_ADMIN_ADMINS__ = originalAdminAdmins;
      if (originalAdminSettings === undefined) delete window.__VERITAS_REACT_ADMIN_SETTINGS__;
      else window.__VERITAS_REACT_ADMIN_SETTINGS__ = originalAdminSettings;
    };
  }, [src]);

  return error
    ? <main className="runtime-error" role="alert"><h1>VERITAS could not load</h1><p>{error}</p><p>Open this page from the HTTPS static deployment, with its <code>legacy/</code> files kept beside the entry page.</p><a href={src}>Open the preserved legacy page</a></main>
    : <main ref={mountRef} className="runtime-root" aria-busy="true" />;
}
