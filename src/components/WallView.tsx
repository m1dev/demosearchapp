import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The prepared frontal image with an SVG overlay in image pixels. `children` gets the number of
 * image pixels per screen pixel, so markers and text keep a readable size at any zoom.
 */
export function WallView({ src, width, height, children, zoomable = true }: {
  src: string;
  width: number;
  height: number;
  children: (pxPerScreenPx: number) => ReactNode;
  zoomable?: boolean;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [scale, setScale] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = inner.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setScale(width / Math.max(1, el.clientWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [width]);

  return (
    <div className="wall">
      {zoomable && (
        <div className="zoom-bar">
          <button type="button" onClick={() => setZoom((z) => Math.max(1, z / 1.5))} disabled={zoom <= 1} aria-label="Zoom out">−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((z) => Math.min(6, z * 1.5))} disabled={zoom >= 6} aria-label="Zoom in">+</button>
        </div>
      )}
      <div className="wall-scroll">
        <div className="wall-inner" ref={inner} style={{ width: `min(${zoom * 100}%, ${(zoom * 72 * width) / height}vh)`, aspectRatio: `${width} / ${height}` }}>
          <img src={src} alt="Frontal photo of the wall" draggable={false} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
          {failed && <div className="wall-message">The frontal image could not be loaded.</div>}
          {!loaded && !failed && <div className="wall-message">Loading image…</div>}
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="overlay">
            {children(scale)}
          </svg>
        </div>
      </div>
    </div>
  );
}
