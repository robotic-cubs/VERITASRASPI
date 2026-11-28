import React from 'react';

/** Display the broker's latest live frames over FastAPI's MJPEG endpoint. */
export default function RelayCameraFeed({ cameraId, fallbackUrl = '', alt, onFrame, onLoad, onError }) {
  const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
  const role = String(cameraId || '').toUpperCase();
  const src = ['FOOT', 'TOPDOWN'].includes(role)
    ? `${base}/api/cameras/${role}/stream`
    : fallbackUrl;

  return src
    ? <img src={src} alt={alt} onLoad={(event) => { onLoad?.(event); onFrame?.(); }} onError={onError} />
    : <div className="camera-feed-wait" role="status">Waiting for {alt || `Camera ${cameraId}`} frames…</div>;
}
