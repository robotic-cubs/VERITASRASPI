import React, { Suspense, lazy, useEffect, useState } from 'react';

const routes = {
  overview: lazy(() => import('../Pages/AdminOverviewPage.jsx')),
  live: lazy(() => import('../Pages/AdminLiveMonitoringPage.jsx')),
  vmon: lazy(() => import('../Pages/AdminVehicleMonitoringPage.jsx')),
  violations: lazy(() => import('../Pages/AdminViolationsPage.jsx')),
  reports: lazy(() => import('../Pages/AdminReportsPage.jsx')),
  vehicles: lazy(() => import('../Pages/AdminVehicleDatabasePage.jsx')),
  peds: lazy(() => import('../Pages/AdminTechnicalPages.jsx').then((m) => ({ default: m.AdminPedestrianSafetyPage }))),
  signals: lazy(() => import('../Pages/AdminTechnicalPages.jsx').then((m) => ({ default: m.AdminSignalStatusPage }))),
  health: lazy(() => import('../Pages/AdminTechnicalPages.jsx').then((m) => ({ default: m.AdminSystemHealthPage }))),
  admins: lazy(() => import('../Pages/AdminManagementPage.jsx')),
  settings: lazy(() => import('../Pages/AdminSettingsPage.jsx')),
};
const validRoutes = new Set(Object.keys(routes));
const currentRoute = () => {
  const key = (location.hash || '#overview').slice(1).split(/[/?]/)[0];
  return validRoutes.has(key) ? key : 'overview';
};

export default function AdminRouteView() {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const update = () => setRoute(currentRoute());
    window.addEventListener('hashchange', update);
    window.addEventListener('veritas-admin-route-request', update);
    return () => {
      window.removeEventListener('hashchange', update);
      window.removeEventListener('veritas-admin-route-request', update);
    };
  }, []);
  const Page = routes[route];
  return <Suspense fallback={<div className="pg"><section className="panel"><p className="mut">Opening {route === 'overview' ? 'Overview' : route}…</p></section></div>}><Page key={route} /></Suspense>;
}
