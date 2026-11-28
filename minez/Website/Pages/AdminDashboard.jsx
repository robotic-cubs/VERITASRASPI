import React from 'react';
import { createRoot } from 'react-dom/client';
import LegacyRuntime from '../Components/LegacyRuntime.jsx';
import '../Styles/site.css';
import '../Styles/dashboard-lite.css';

createRoot(document.getElementById('root')).render(
  <LegacyRuntime src="./legacy/admin.html" />
);
