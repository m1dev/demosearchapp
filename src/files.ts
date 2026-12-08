// Photo file checks. Never filter by MIME type: Chrome and Edge report an empty type for HEIC.
// The demo takes .png and .jpeg photos (iPhone uploads arrive as .jpeg and keep the gravity reading).
export const PHOTO_EXTENSIONS = [".jpg", ".jpeg", ".png"];
export const MAX_CLOSEUPS = 48; // COLMAP in the current wall API image aborts with 50+ photos.
export const MIN_CLOSEUPS = 3;
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024; // the wall API's default DEMO_MAX_UPLOAD_MB

export function isPhoto(file: File): boolean {
  const name = file.name.toLowerCase();
  return PHOTO_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/** HEIC can't be shown in Chrome, Edge or Firefox; Safari can. Try, and fall back to the name. */
export function mayDisplay(file: File): boolean {
  return !/\.(heic|heif)$/i.test(file.name) || /^((?!chrome|android|firefox).)*safari/i.test(navigator.userAgent);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
