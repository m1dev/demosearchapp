// Stroke icons from the design.
const base = { fill: "none", stroke: "currentColor", strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

export const Back = () => <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2.2" {...base}><path d="M15 5l-7 7 7 7" /></svg>;
export const Arrow = () => <svg width="18" height="18" viewBox="0 0 24 24" strokeWidth="2.2" {...base}><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
export const Plus = ({ size = 22 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="2" {...base}><path d="M12 5v14M5 12h14" /></svg>;
export const Minus = () => <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2" {...base}><path d="M5 12h14" /></svg>;
export const Check = ({ size = 14 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="2.6" {...base}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const Close = () => <svg width="12" height="12" viewBox="0 0 24 24" strokeWidth="2.6" {...base}><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const Warn = ({ color = "#FFA266" }: { color?: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2" {...base} stroke={color} style={{ flex: "none", marginTop: 1 }}>
    <path d="M12 3l9.5 17h-19z" /><path d="M12 10v4M12 17.2v.1" />
  </svg>
);
export const Cube = () => <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2" {...base}><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" /></svg>;
export const List = () => <svg width="18" height="18" viewBox="0 0 24 24" strokeWidth="2" {...base}><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></svg>;
export const Logo = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#D7F25C" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 17c-1.5-3 0-8 4-10s9-1 10 2-1 6-4 8-8 3-10 0z" /><circle cx="12" cy="12" r="1.6" fill="#D7F25C" />
  </svg>
);
export const Trash = () => <svg width="18" height="18" viewBox="0 0 24 24" strokeWidth="2" {...base}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
export const Share = () => <svg width="19" height="19" viewBox="0 0 24 24" strokeWidth="2" {...base}><path d="M12 3v12M7 8l5-5 5 5M5 14v5h14v-5" /></svg>;
