// Tests for photo checks, close-up sampling (files.ts) and the gravity check (gravity.ts).
import { describe, expect, it } from "vitest";
import { closeupsToSend, isPhoto, MAX_CLOSEUPS, sampleEvenly } from "../src/files";
import { hasGravityReading } from "../src/gravity";

/**
 * A small file with a name and optional bytes.
 *
 * @param name - The file name.
 * @param bytes - The content; one zero byte when left out.
 * @returns The file.
 */
function file(name: string, bytes: Uint8Array<ArrayBuffer> = new Uint8Array(1)): File {
  return new File([bytes], name);
}

describe("isPhoto", () => {
  it("accepts iPhone HEIC and the usual formats in any case, by extension", () => {
    for (const name of ["IMG_6265.HEIC", "a.heif", "b.jpg", "c.JPEG", "d.png", "e.webp"]) expect(isPhoto(file(name))).toBe(true);
  });

  it("skips videos and other files", () => {
    for (const name of ["clip.mov", "notes.txt", "heic"]) expect(isPhoto(file(name))).toBe(false);
  });
});

describe("sampleEvenly", () => {
  it("keeps a short list as it is", () => {
    const items = [1, 2, 3];
    expect(sampleEvenly(items, 5)).toBe(items);
  });

  it("keeps the first and last item and spreads the rest evenly", () => {
    const items = Array.from({ length: 100 }, (_, i) => i);
    const picked = sampleEvenly(items, 48);
    expect(picked).toHaveLength(48);
    expect(picked[0]).toBe(0);
    expect(picked[47]).toBe(99);
    expect(new Set(picked).size).toBe(48);
    const gaps = picked.slice(1).map((v, i) => v - picked[i]);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(3);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2);
  });

  it("handles one or no item", () => {
    expect(sampleEvenly([5, 6, 7], 1)).toEqual([5]);
    expect(sampleEvenly([5, 6, 7], 0)).toEqual([]);
  });
});

describe("closeupsToSend", () => {
  it("sends every close-up up to 48, in file-name order with numbers compared as numbers", () => {
    const sent = closeupsToSend([file("IMG_10.HEIC"), file("IMG_9.HEIC"), file("IMG_100.HEIC")]);
    expect(sent.map((f) => f.name)).toEqual(["IMG_9.HEIC", "IMG_10.HEIC", "IMG_100.HEIC"]);
  });

  it("sends 48 spread along the walk when there are more", () => {
    const all = Array.from({ length: 120 }, (_, i) => file(`IMG_${6000 + i}.HEIC`));
    const sent = closeupsToSend([...all].reverse());
    expect(sent).toHaveLength(MAX_CLOSEUPS);
    expect(sent[0].name).toBe("IMG_6000.HEIC");
    expect(sent[MAX_CLOSEUPS - 1].name).toBe("IMG_6119.HEIC");
  });
});

describe("hasGravityReading", () => {
  const withSignature = () => {
    const bytes = new Uint8Array(8000);
    bytes.set(new TextEncoder().encode("Apple iOS"), 5436); // where it sits in the wall C HEIC photos
    return bytes;
  };

  it("finds the Apple MakerNote in HEIC and JPEG photos", async () => {
    expect(await hasGravityReading(file("blue_v5.HEIC", withSignature()))).toBe(true);
    expect(await hasGravityReading(file("blue_v5.jpeg", withSignature()))).toBe(true);
  });

  it("is false without the signature, and for PNG", async () => {
    expect(await hasGravityReading(file("plain.heic", new Uint8Array(8000)))).toBe(false);
    expect(await hasGravityReading(file("shot.png", withSignature()))).toBe(false);
  });
});
