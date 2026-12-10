// How the reconstructed wall is drawn: in the colours of its own photos, with no lighting.
// The wall API's wall.glb has per-vertex colours but no material and no normals, and three.js
// gives such a mesh a fully metallic default material that shows almost none of its colours.
import * as THREE from "three";

/**
 * Convert one sRGB colour channel to linear light.
 *
 * @param c - The sRGB channel value, from 0 to 1.
 * @returns The linear value, from 0 to 1.
 */
export function srgbToLinear(c: number): number {
  return c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Linear values of the 256 8-bit sRGB levels. */
const LINEAR_OF_BYTE = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));

/**
 * Replace a geometry's vertex colours with linear RGB floats.
 *
 * The wall's vertex colours are the photos' 8-bit sRGB values. three.js reads vertex colours as
 * linear and converts the frame to sRGB on output, which would wash them out; converting them to
 * linear first makes the screen show the photo colours. Alpha is dropped.
 *
 * @param geometry - The wall geometry; it is changed in place.
 * @returns True if the geometry had vertex colours.
 */
export function linearizeVertexColors(geometry: THREE.BufferGeometry): boolean {
  const color = geometry.getAttribute("color");
  if (!color) return false;
  const out = new Float32Array(color.count * 3);
  if (color instanceof THREE.BufferAttribute && color.array instanceof Uint8Array && color.normalized) {
    // The wall API's case: plain 8-bit levels, converted through the table.
    const { array, itemSize } = color;
    for (let i = 0; i < color.count; i++) {
      for (let k = 0; k < 3; k++) out[i * 3 + k] = LINEAR_OF_BYTE[array[i * itemSize + k]];
    }
  } else {
    // Any other layout: getX/Y/Z return 0-1 values for normalized and float colours alike.
    for (let i = 0; i < color.count; i++) {
      out[i * 3] = srgbToLinear(color.getX(i));
      out[i * 3 + 1] = srgbToLinear(color.getY(i));
      out[i * 3 + 2] = srgbToLinear(color.getZ(i));
    }
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(out, 3));
  return true;
}

/**
 * Draw every mesh of a loaded wall in its own colours: unlit, from both sides.
 *
 * Meshes with vertex colours show them; meshes with a texture keep it. Lights in the scene then
 * only affect the climber figure and the markers, not the wall.
 *
 * @param root - The loaded glTF scene; its meshes are changed in place.
 * @returns The number of meshes changed.
 */
export function showOwnColors(root: THREE.Object3D): number {
  let changed = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.Material | THREE.Material[];
    const first = (Array.isArray(old) ? old[0] : old) as THREE.MeshStandardMaterial | undefined;
    const vertexColors = linearizeVertexColors(mesh.geometry);
    mesh.material = new THREE.MeshBasicMaterial({
      vertexColors,
      map: first?.map ?? null,
      side: THREE.DoubleSide,
    });
    (Array.isArray(old) ? old : [old]).forEach((m) => m.dispose());
    changed++;
  });
  return changed;
}
