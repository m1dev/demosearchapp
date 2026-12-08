import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The prepared frontal image, full screen behind floating glass, with an SVG overlay in image
 * pixels. `children` gets the image pixels per screen pixel, so rings and text keep their size.
 * padTop/padBottom keep the wall's ends scrollable out from under the header and the sheet.
 */
export function Wall({ src, width, height, padTop, padBottom, children, onTap, focus }: {
  src: string;
  width: number;
  height: number;
  padTop: number;
  padBottom: number;
  children: (k: number) => ReactNode;
  /** A tap on the wall, in image pixels, with the image pixels per screen pixel. */
  onTap?: (x: number, y: number, k: number) => void;
  /** A point in image pixels to keep in view, between the header and the sheet. */
  focus?: [number, number] | null;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 390, h: 844 });
  const [zoom, setZoom] = useState(1);
  const [state, setState] = useState<"loading" | "ok" | "failed">("loading");

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fx = focus?.[0], fy = focus?.[1];
  useEffect(() => {
    const el = scroller.current;
    if (!el || fx === undefined || fy === undefined) return;
    const scale = (box.w * zoom) / width;
    const visibleTop = el.scrollTop + padTop, visibleBottom = el.scrollTop + el.clientHeight - padBottom;
    const y = padTop + fy * scale;
    if (y < visibleTop + 40 || y > visibleBottom - 40)
      el.scrollTo({ top: y - padTop - (el.clientHeight - padTop - padBottom) / 2, behavior: "smooth" });
    const x = fx * scale;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 40) el.scrollTo({ left: x - el.clientWidth / 2, behavior: "smooth" });
  }, [fx, fy, box.w, zoom, width, padTop, padBottom]);

  // At zoom 1 the wall fits the screen width; zoom keeps the centre of the view in place.
  const displayW = box.w * zoom;
  const displayH = (displayW * height) / width;
  const k = width / displayW;
  const changeZoom = (next: number) => {
    const el = scroller.current;
    const z = Math.min(6, Math.max(1, next));
    if (!el) return setZoom(z);
    const curW = box.w * zoomRef.current;
    const cx = (el.scrollLeft + el.clientWidth / 2) / curW;
    const cy = (el.scrollTop + el.clientHeight / 2 - padTop) / ((curW * height) / width);
    zoomRef.current = z;
    setZoom(z);
    requestAnimationFrame(() => {
      const w = box.w * z;
      el.scrollLeft = cx * w - el.clientWidth / 2;
      el.scrollTop = cy * ((w * height) / width) + padTop - el.clientHeight / 2;
    });
  };

  // Pinch with two fingers (or a trackpad pinch, which arrives as ctrl + wheel) to zoom.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const changeRef = useRef(changeZoom);
  changeRef.current = changeZoom;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let startDist = 0, startZoom = 1;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => { if (e.touches.length === 2) { startDist = dist(e.touches); startZoom = zoomRef.current; } };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !startDist) return;
      e.preventDefault();
      changeRef.current(startZoom * (dist(e.touches) / startDist));
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) startDist = 0; };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      changeRef.current(zoomRef.current * Math.exp(-e.deltaY / 200));
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("wheel", onWheel);
    };
  }, []);

  return (
    <>
      <div className="backdrop" aria-hidden="true"><img src={src} alt="" /></div>
      <div className="wall-scroll" ref={scroller}>
        <div style={{ paddingTop: padTop, paddingBottom: padBottom, width: displayW, minHeight: "100%" }}>
          <div className="wall-stage" style={{ width: displayW, height: displayH }}>
            <img src={src} alt="Frontal photo of the wall" draggable={false}
              onLoad={() => setState("ok")} onError={() => setState("failed")} />
            {state !== "ok" && <div className="wall-msg">{state === "failed" ? "The wall photo could not be loaded." : "Loading the wall…"}</div>}
            <svg className="overlay" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
              onClick={onTap && ((e) => {
                const r = e.currentTarget.getBoundingClientRect();
                onTap(((e.clientX - r.left) * width) / r.width, ((e.clientY - r.top) * height) / r.height, k);
              })}>{children(k)}</svg>
          </div>
        </div>
      </div>
    </>
  );
}

/** Measure an element's height, for padding the wall under a sheet that changes size. */
export function useHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [h, setH] = useState(220);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setH(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, h] as const;
}
