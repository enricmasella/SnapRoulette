import { describe, expect, it } from "vitest";

import { stripVideoMetadata } from "@snaproulette/shared";

function box(type: string, ...content: (Buffer | string)[]): Buffer {
  const body = Buffer.concat(content.map((part) => Buffer.from(part)));
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, body]);
}

describe("stripVideoMetadata", () => {
  it("borra la ubicación sin mover nada de sitio", () => {
    const track = box("trak", box("tkhd", "giro"), box("udta", "pista"));
    const moov = box("moov", box("mvhd", "dura"), track, box("udta", "+40.4168-003.7038/"));
    const video = Buffer.concat([box("ftyp", "isom0000"), moov, box("mdat", "udta fotogramas")]);
    const { length } = video;
    stripVideoMetadata(video);
    const text = video.toString("latin1");
    expect(video).toHaveLength(length);
    expect(text).not.toContain("+40.4168");
    expect(text).not.toContain("pista");
    expect(text).toContain("giro");
    expect(text).toContain("udta fotogramas");
  });

  it("no toca lo que no es un MP4 ni se pierde con tamaños imposibles", () => {
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, ...Buffer.from("cualquier cosa udta")]);
    const before = Buffer.from(webm);
    stripVideoMetadata(webm);
    expect(webm).toEqual(before);
    const broken = Buffer.concat([box("ftyp", "isom0000"), Buffer.from([0xff, 0xff, 0xff, 0xff])]);
    expect(() => stripVideoMetadata(Buffer.concat([broken, Buffer.from("moov")]))).not.toThrow();
  });
});
