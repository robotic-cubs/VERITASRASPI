import React from 'react';
import { createRoot } from 'react-dom/client';
import LegacyRuntime from '../Components/LegacyRuntime.jsx';
import { getPortalPage } from '../Functions/legacyRoutes.js';
import '../Styles/site.css';
import '../Styles/dashboard-lite.css';

const page = new URLSearchParams(location.search).get('page') || document.body.dataset.page || 'index';

createRoot(document.getElementById('root')).render(
  <LegacyRuntime src={`./legacy/portal/${getPortalPage(page)}`} />
);
