import React from 'react';

const sections = [
  {
    heading: 'MAIN',
    links: [
      ['overview', 'Dashboard Overview', <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>],
      ['live', 'Live AI Monitoring', <><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></>],
    ],
  },
  {
    heading: 'TRAFFIC MANAGEMENT',
    links: [
      ['vmon', 'Vehicle Monitoring', <><path d="M3 16h18v-4l-2-5H5l-2 5zM7 19v-3M17 19v-3M3 12h18"/></>],
      ['vehicles', 'Vehicle Database', <><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/></>],
      ['violations', 'Violation Management', <><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/></>],
      ['peds', 'Pedestrian Safety', <><circle cx="12" cy="5" r="2"/><path d="M12 8v6M9 21l3-7 3 7M8 11l4-3 4 3"/></>],
      ['signals', 'Smart Traffic Signals', <><rect x="8" y="3" width="8" height="18" rx="3"/><circle cx="12" cy="8" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="16" r="1"/></>],
    ],
  },
  {
    heading: 'RECORDS',
    links: [['reports', 'Reports & Analytics', <><path d="M5 20V10M12 20V4M19 20v-7"/></>]],
  },
  {
    heading: 'SYSTEM',
    links: [
      ['health', 'System Health', <><rect x="4" y="4" width="16" height="6" rx="1"/><rect x="4" y="14" width="16" height="6" rx="1"/><path d="M8 7h.01M8 17h.01"/></>],
      ['admins', 'Admin Management', <><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-6 6.5-6s6.5 2.4 6.5 6M17 8h5M19.5 5.5v5"/></>, true],
      ['settings', 'Settings', <><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1-2.1"/></>],
    ],
  },
];

function Icon({ children }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
}

export default function AdminSidebar() {
  return <>
    <div className="ah">
      <div className="logo"><img src="assets/logos/VERITAS_LOGO.png" alt="VERITAS Robotic Cubs" /></div>
    </div>
    <nav>
      {sections.map((section) => <React.Fragment key={section.heading}>
        <h4>{section.heading}</h4>
        {section.links.map(([key, label, icon, hidden]) => <a key={key} href={`#${key}`} title={label} style={hidden ? { display: 'none' } : undefined}>
          <Icon>{icon}</Icon><span>{label}</span>
        </a>)}
      </React.Fragment>)}
    </nav>
    <button className="nb2" id="logout" title="Log out">
      <Icon><path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9" /></Icon><span>Log out</span>
    </button>
    <button className="nb2" id="pin" title="Pin sidebar open">
      <Icon><path d="M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v6" /></Icon><span>Pin sidebar open</span>
    </button>
    <div className="conn" id="conn"><span className="dot" /><span>Connecting…</span></div>
  </>;
}
