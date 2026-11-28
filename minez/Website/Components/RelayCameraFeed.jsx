import React, { useEffect, useRef, useState } from 'react';

/** Display the broker's latest live frames over FastAPI's MJPEG endpoint. */
export default function RelayCameraFeed({ cameraId, fallbackUrl = '', alt, onFrame, onLoad, onError }) {
  const base = String(window.VERITAS_AI_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
  const role = String(cameraId || '').toUpperCase();
  const src = ['FOOT', 'TOPDOWN'].includes(role)
    ? `${base}/api/cameras/${role}/stream`
    : fallbackUrl;

  // A feed is a live MJPEG connection. Do not keep downloading and decoding it
  // while its card is off screen or the browser tab is in the background.
  const host = useRef(null);
  const reportedLoad = useRef(false);
  const reportedError = useRef(false);
  const [inView, setInView] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState !== 'hidden');

  useEffect(() => {
    const element = host.current;
    if (!element) return undefined;
    if (!('IntersectionObserver' in window)) {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: '120px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const updateVisibility = () => setPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);

  const streaming = Boolean(src && inView && pageVisible);
  useEffect(() => {
    reportedLoad.current = false;
    reportedError.current = false;
  }, [streaming, src]);

  const reportLoad = (event) => {
    if (reportedLoad.current) return;
    reportedLoad.current = true;
    reportedError.current = false;
    onLoad?.(event);
    onFrame?.();
  };
  const reportError = (event) => {
    if (reportedError.current) return;
    reportedError.current = true;
    onError?.(event);
  };

  return src
    ? <img ref={host} src={streaming ? src : undefined} alt={alt} onLoad={reportLoad} onError={reportError} />
    : <div className="camera-feed-wait" role="status">Waiting for {alt || `Camera ${cameraId}`} frames…</div>;
}
