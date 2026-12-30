import { gunzipSync } from "node:zlib";

// LAME 3.100; 1/12 s silence, CRC enabled, CBR Info frame finalized by encoder.
// Mono/stereo for MPEG-1, MPEG-2 and MPEG-2.5.
export const mp3CrcFixtures = [
  { name: "crc-44100-1ch.mp3", gzip: "H4sIAAAAAAACA/v/a8IR814GVOCZl5YPpPiBmJWBgfMUgzEmSMMCZmIBZ7CA/1gA0C5LH0dfV2M9QwMDxrMwp4g0qLA+dWJgaAC5Q0Rr2RSGEQb+AyOofwED8wEGxiVArgIDgwkwLFjgQRU6ChBgIELl/69JR3ZIW6FH0GhkjMbQaAyNxtBoDI0CugAAPciBEcoJAAA=" },
  { name: "crc-44100-2ch.mp3", gzip: "H4sIAAAAAAACA/v/awJLWR8DXuCZl5YPpPiBmJWBgfMUgzEmSMMCZmIBZ7CA/1gA0C5LH0dfV2M9QwMDxlUwp4g0qLA+dWNgaAC5g3nDtvkMwx38B0XQXQb+DwwMmUAuBwMDrwIDAyMQLQFygUwTYFiwwIMqdGSBQeDv/78msWw95tiPP4JCRyoYjaHRGBqNodEYGgU0BgAcwliPygkAAA==" },
  { name: "crc-22050-1ch.mp3", gzip: "H4sIAAAAAAACA/v/qeHIj/sMEOCZl5YPpPiBmI2BgXUrgxYaCEUHDWhgFTq4ig7+owGgXZY+jr6uxnqGBgaMeVCXMIg4qLAIKzEwOIDcsd1UpYaBOPAf6J+oOiCD2QPEhZscOnCAIjf8/9R05JucLcw/oYMBjHpo1EOjHhpAAADibQq4tQUAAA==" },
  { name: "crc-22050-2ch.mp3", gzip: "H4sIAAAAAAACA/v/qYGlXpMBFXjmpeUDKX4gZmNgYN3KoIUGQtFBAxpYhQ6uooP/aABol6WPo6+rsZ6hgQFjHswpIg4qLMJqDAwOIHe4MrbaMeAH/4H+maQDZDAugQgwe4BIuMmh9ANUsfP/pyaWhXNd0f0TOhBg1EOjHhr10CAAABxIrbS1BQAA" },
  { name: "crc-11025-1ch.mp3", gzip: "H4sIAAAAAAACA/v/yOEIx18GCPDMS8sHUvxAzAJEwgwOOEADLnAAF/iPCwDtsvRx9HU11jM0MGA0h7qEQURBhVlLiYFBAeSOw7p5CgzEgf9A/6yKATKYPUBcuMmhAwcocsP/R05H2GxsYf4JHQxg1EOD3UMUAQCfxQUIEwQAAA==" },
  { name: "crc-11025-2ch.mp3", gzip: "H4sIAAAAAAACA/v/yIEllpsBFXjmpeUDKX4gZgEiYQYHHKABFziAC/zHBYB2Wfo4+roa6xkaGDCaw5wioqDCrKXGwKAAcsdKj/1zGPCD/0D/bOADMhiXQASYPUAk3ORQ+gGq2Pn/kRNL835XdP+EDgQY9dBg9xBVAACtUmLzEwQAAA==" }
].map(({ name, gzip }) => ({ name, data: gunzipSync(Buffer.from(gzip, "base64")).toString("base64") }));

// Synthetic MPEG-1 stereo chain with a VBRI v1 index (not an encoder sample).
export function vbriFixture() {
  const size = 417;
  const bytes = new Uint8Array(size * 3);
  for (let offset = 0; offset < bytes.length; offset += size) bytes.set([255, 251, 144, 0], offset);
  bytes.set([86, 66, 82, 73], 36);
  const view = new DataView(bytes.buffer);
  view.setUint16(40, 1); // version
  view.setUint32(46, bytes.length);
  view.setUint32(50, 3); // includes index frame
  view.setUint16(54, 3); // entries
  view.setUint16(56, 1); // scale
  view.setUint16(58, 2); // bytes per entry
  view.setUint16(60, 1); // frames per entry
  for (let i = 0; i < 3; i++) view.setUint16(62 + i * 2, size);
  return bytes;
}
