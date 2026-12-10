// Tests for drawing the reconstructed wall in its own colours (wallMesh.ts).
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { linearizeVertexColors, showOwnColors, srgbToLinear } from "../src/wallMesh";

/**
 * A two-vertex geometry with 8-bit RGBA vertex colours, as the wall API's wall.glb has.
 *
 * @param bytes - Eight colour bytes: RGBA for each vertex.
 * @returns The geometry.
 */
function wallGeometry(bytes: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(bytes), 4, true));
  return geometry;
}

describe("srgbToLinear", () => {
  it("keeps black and white and darkens the middle", () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 6);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.214, 3);
  });
});

describe("linearizeVertexColors", () => {
  it("turns 8-bit sRGB RGBA colours into linear RGB floats", () => {
    const geometry = wallGeometry([0, 128, 255, 255, 64, 64, 64, 255]);
    expect(linearizeVertexColors(geometry)).toBe(true);
    const color = geometry.getAttribute("color") as THREE.BufferAttribute;
    expect(color.itemSize).toBe(3);
    expect(color.array).toBeInstanceOf(Float32Array);
    expect(color.getX(0)).toBe(0);
    expect(color.getY(0)).toBeCloseTo(srgbToLinear(128 / 255), 6);
    expect(color.getZ(0)).toBeCloseTo(1, 6);
    expect(color.getX(1)).toBeCloseTo(srgbToLinear(64 / 255), 6);
  });

  it("does the same for float colours", () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array([0.5, 1, 0]), 3));
    linearizeVertexColors(geometry);
    expect(geometry.getAttribute("color").getX(0)).toBeCloseTo(0.214, 3);
  });

  it("reports a geometry without colours", () => {
    expect(linearizeVertexColors(new THREE.BufferGeometry())).toBe(false);
  });
});

describe("showOwnColors", () => {
  it("replaces the metallic default with an unlit, two-sided vertex-colour material", () => {
    const metallic = new THREE.MeshStandardMaterial({ metalness: 1, roughness: 1 });
    const wall: THREE.Mesh<THREE.BufferGeometry, THREE.Material> = new THREE.Mesh(wallGeometry([10, 20, 30, 255, 40, 50, 60, 255]), metallic);
    const root = new THREE.Group().add(wall);
    expect(showOwnColors(root)).toBe(1);
    const material = wall.material as THREE.MeshBasicMaterial;
    expect(material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(material.vertexColors).toBe(true);
    expect(material.side).toBe(THREE.DoubleSide);
  });

  it("keeps a texture and leaves vertex colours off when there are none", () => {
    const map = new THREE.Texture();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
    const mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material> = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map }));
    showOwnColors(mesh);
    const material = mesh.material as THREE.MeshBasicMaterial;
    expect(material.map).toBe(map);
    expect(material.vertexColors).toBe(false);
  });
});
