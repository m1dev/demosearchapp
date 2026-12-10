// Does a photo carry the iPhone's gravity reading? It sits in the Apple MakerNote ("Apple iOS"
// signature) near the start of the file: within the first 7 KB in the wall C HEIC photos, so the
// first 64 KB is enough. iPhone HEIC files and the JPEGs iOS makes from them both keep it
// (hold_detection docs/web-app-spec.md, Photos). PNGs never have it.

/**
 * Look for the iPhone's gravity reading in a HEIC, HEIF or JPEG photo.
 *
 * @param file - The frontal photo.
 * @returns True when the Apple MakerNote signature is in the first 64 KB; false for other formats.
 */
export async function hasGravityReading(file: File): Promise<boolean> {
  if (!/\.(jpe?g|heic|heif)$/i.test(file.name)) return false;
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const sig = [0x41, 0x70, 0x70, 0x6c, 0x65, 0x20, 0x69, 0x4f, 0x53]; // "Apple iOS"
  outer: for (let i = 0; i + sig.length <= head.length; i++) {
    for (let j = 0; j < sig.length; j++) if (head[i + j] !== sig[j]) continue outer;
    return true;
  }
  return false;
}
