// Photo file checks and close-up sampling. Never filter by MIME type: Chrome and Edge report an
// empty type for HEIC. The extensions are the ones the wall API decodes (hold_detection
// docs/web-app-spec.md, Photos). iPhone photos, HEIC or JPEG, carry the gravity reading that gives
// the 3D wall its up direction; the wall API reads it from the uploaded bytes, so files are sent
// unchanged.
export const PHOTO_EXTENSIONS = [".heic", ".heif", ".jpg", ".jpeg", ".png", ".webp"];
// For file pickers: image/* plus the HEIC extensions, so Windows lists iPhone photos copied to a laptop.
export const PHOTO_ACCEPT = "image/*,.heic,.heif";
export const MAX_CLOSEUPS = 48; // sent to 3D at most: COLMAP in the current wall API image aborts with 50+ photos.
export const MIN_CLOSEUPS = 3;
export const MAX_UPLOAD_BYTES = 200 * 1024 * 1024; // the wall API's default DEMO_MAX_UPLOAD_MB

/**
 * Whether a file is a photo the wall API accepts, by its extension.
 *
 * @param file - The picked file.
 * @returns True for .heic, .heif, .jpg, .jpeg, .png and .webp, in any case.
 */
export function isPhoto(file: File): boolean {
  const name = file.name.toLowerCase();
  return PHOTO_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/**
 * Whether the browser can show a photo. HEIC can't be shown in Chrome, Edge or Firefox; Safari can.
 *
 * @param file - The picked file.
 * @returns False for HEIC/HEIF outside Safari, so the caller shows the file name instead.
 */
export function mayDisplay(file: File): boolean {
  return !/\.(heic|heif)$/i.test(file.name) || /^((?!chrome|android|firefox).)*safari/i.test(navigator.userAgent);
}

/**
 * A file size for people, such as "840 KB" or "2.3 MB".
 *
 * @param bytes - The size in bytes.
 * @returns The size in KB below 1 MB, else in MB with one decimal.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Pick at most `max` items spread evenly over a list, keeping their order and the first and last item.
 *
 * @param items - The list to sample.
 * @param max - The most items to keep.
 * @returns The list itself when it is short enough, else `max` evenly spaced items.
 */
export function sampleEvenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  if (max <= 0) return [];
  if (max === 1) return [items[0]];
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]);
}

/**
 * The close-ups to send to 3D: all of them in file-name order (phone file names follow the order
 * they were taken in), or 48 spread evenly along the walk when there are more, so neighbouring
 * photos still overlap.
 *
 * @param closeups - Every close-up the climber added.
 * @returns At most MAX_CLOSEUPS files, in file-name order.
 */
export function closeupsToSend(closeups: File[]): File[] {
  const ordered = [...closeups].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return sampleEvenly(ordered, MAX_CLOSEUPS);
}
