import { gunzipSync } from "node:zlib";

// FFmpeg 7.1.6, synthetic 997 Hz tones; 0.16 s MP3 / 0.18 s FLAC.
// MP3: libmp3lame 64k, q5, 32k/22050 Hz, 16k/11025 Hz.
// FLAC: 48000 Hz, 16/24-bit. Original bytes restored from gzip.
export const framedAudioFixtures = [
  { name: "cbr.mp3", gzip: [
    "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",
    "AAA=",
  ].join("") },
  { name: "vbr.mp3", gzip: [
    "H4sIAAAAAAACA/N0MWZhAAGlkOBgVyDNx8DA7JNYlmZmqGeuZ2hgzIAA/387HGBABxGZeelAih+IORgY2LYzVCCBbiQwGxmsQgK7",
    "kMFJJPABGfxHAiB7gW5MBrrR0BLZMSpsBhAG2/a3027uhrp6wxGg206o+nw5wKBZLLq63uQSA4Pi/bUL9OP2Vn19f3frVO2mBDaG",
    "BBl3+wKg5zfz2/9hYLx/4fP/D4I/6v8x//8l+f9f/f82jn8M7PM/HmaQbWCoqHc+DDKaPecWw1kDfoYDGiI8oFBM8OQNW3/VSL2n",
    "6S/Xls98W77Y6AkEznF4OyHlAasAwyn/RkPhh1KuuUcyJsotbv9TzmMwXUj5+n8ZNecb1RLT6/9UzRTvVBZ6Wf6rcaGGhxTD68lc",
    "G0Du///oa4K2mGymoZiUw4wvn7teHHLrFWU4/4vvA69Z5sscm1PLIj8m5TofTHrN5y6+ysfR19UYGHEG0NBl2P+S9wHQmINbziwM",
    "FFom1LGS00Du0uKt+vEhzPvfWB/Q0/bZZfTfaEXXQVGlAH6WvoTnrVfhZoTiBgz3/4DNnbC2Zq1zh/GriUfdphjfWRXYzGC/7zLD",
    "y5q1RdNLjJa6uk9pvvVli4oqASMZ/v0Cm+bDcvqZeGa5W2RgYKrGY7+u+zc82OsfpDd4SvGskqyfXrxrwlGnKYcbP824nYXhU1TA",
    "8O81D8jEnG6zLGVe0xelyUJsQepMyuG3sxbI/0/cw5AjPvWSyjNFL8E/c5eqFeY7Xv76Li+j04Ahcu4HBgbrVd4i1yY5MLFmZh30",
    "EGedEdNV5JDYzsSpKHKGcQIXj29J7grOttsNyv8fcHQovGFi0GFylOE9VCABSgXM/38rHLnLcPiAZvzdlgaNhNbVFTwGKVZ+mxU8",
    "naUmG2dNtf+s1nZY0yuZ5XTCgrn/ir/mKbP3afbxJO2pP5tz5uAhnsIpD+f8P5dZcdu5N9Kio0FCTIfx/6MjbDYmbIyGBZN5pQIe",
    "CAjX//8nUZT06LHDMzGhLm/P7bqnD62s//93ms2ZRw7/vP//FjjygeFwhGb4AXulF4mt2kAXpFaGc4at3P////2d3P/tpbdK/C2X",
    "Pw7MTP+qDJMC0+Kt/fP/x///vx+Uv5afmvRXXdNwe9X8/40HGxQY2JiZ9///1OAeih6LIHveNh7WUI4+YM+0Iowl24L9gW8oJQB7",
    "OoH6J0Q9EmhPRjJrtgUwREOpD8D2NBzO0Q4/kNqskNqa9YP9SQxN7Ek48r+BbYet/dcjDVp/F2Xvt97WEDrCACiwrzEfYGBcIsPA",
    "oMDAYNLAwMBCA3sAwi7HAeMGAAA=",
  ].join("") },
  { name: "mpeg2.mp3", gzip: [
    "H4sIAAAAAAACA/N0MWZhAAGlkOBgVyDNx8DA7JNYlmZmqGeuZ2hgzIAA/z8XHIBzPPPS8oEUPxBzMjCwJDE4IkAkAhQgQAcCLECA",
    "HQhwAQFeIMB/BADZC3RbMtBthpZIDmNQYbGAMFiSdux48g1ZCuhqhyMMIgldE+T9KxiCPHUP/v7+/v7+ve+9bCo+PvEKen/11Y8f",
    "CbpNGVwbJnbPvLa+vqAmQYHDmv385ymV/4IP/1k+/8X3LwUO8vxHHjg4XjhgV8/EZv3LRp794IcaDg4mxlZHDoYZicxMIHucjnCK",
    "PZRbWd57gkmlfXtnwdsPYQ689kKZLv4vHwskn0pWUrrsfOGi85ZYp9h1XsmGs+4DvfS2cq1L/PXvIN/9C5XqDe05ll3/tGnBig7t",
    "/6wujgEhLqLW/58CGRdT//9ZpDPxrOiGVJCHOMU45skwXn/BsECAgUOChcG0sVGGKUKCSUGVsfGU4AeJ4kfMjO1xRxZIBCo/mZ+n",
    "KN/WIPVvi+QiTYkwVgkegYam0CpFBtG2UJ+/dun/V///+v//318znm3/f17r2JWtN9O8FnkxCII9xC0oME2Ggf1XB1OSAT8Po4Kx",
    "D1/ptZ4nH2b4cE/3PyzRE8LmI83AxBDyKnODybPG/C9lVVvqr7++/X/1y9s7ry//P/fuL63pRevvTrdfYxo94YgWg2IDA8PNBjOm",
    "xIYTHJYtXp8e7v4n3gnykJKkwTwBBv4/Hc1M2bNq2hqbPyjNkGg42NDA1NTAaRCTeXvKXum6R5uuBb/jFr3X162WL2Ebuve0wsYc",
    "zx+8/g2X9Z68PHovYZ+4TdXRbUH/p383lSyPSV3VdiCB2YdJgI2HbYGSj8IXkIckhC1mSYDsWdJ74ELKGTXBNWdcdHqEGu4ciGHh",
    "YWhgZZ+evTddW23+b9Pyp/9f7X/5q8P+3T9do0XRkt/fT73MF+3AX/v/AOP/H8UWd3e2+m28U5XOmCiqfGLtj+LP59cvWNDycH7I",
    "vnyQh9TlBO+ti4+sYP7u3xXUx1Xsy50jt0msdad8i0CVQPMfU6YHPfnJ6fW77PvbJ5pW/AhfffPxw8aIh7w8zpJGf+POyzHtnV8g",
    "57L8rO37mqCZFZ/UNvP+ffH39wGeAyevNmTZMrAcP/zwACTJVR66FT+lg/lBAgMD4zmZ+SyMLC8mRUheZEicsHbrAp33x0KWxHv+",
    "YfwgkWiiy6bz6sON5qf8LpFMx8P2d0Sku85wccuomVL/X7XzEYvv5JaQWZr7///LCkxyPLLNx9HX1RhYBBisWgXyEDewYPBgBBYA",
    "q2gHAPnDE0+OBAAA",
  ].join("") },
  { name: "mpeg25.mp3", gzip: [
    "H4sIAAAAAAACA/N0MWZhAAGlkOBgVyDNx8DA7JNYlmZmqGeuZ2hgzIAA/x87HIBzPPPS8oEUPxCzAbU4M8SjgXp0MB8N7EcH99HB",
    "fzQAshfotmSg2wwtkRzGoMISCGEwO4uoX9nCQBz4/1jhCIPgjEcr5zs6MKzatYRTd3dhT7LE8ROgYDDsyf/i4v/37v8fK8VZE/S4",
    "D38WEOCpk39q89/xjAP/ayaZC/JPbf/KH3ng4HiF+f3F9///Nx788JcrSbGN+XA+++F9pqz7Ulw7xJ+cZJT8/1jpiIikY98U3vYF",
    "DEGy//QSTh8SaGxQYpdK82pyajjvfbqx5MCfRWz3eYM0hGQsj3CwMvR+exDSaLEvyW+ymuujT/b/p3uvFO8+0bTmv44oq4t7c/y/",
    "CC0p3f///131m/Z/PiKAgB7iFteUMmBs/MAA5M7QamLsdHg6v0V5+s/GAr8ZMvMEN+b8/D+DlSWxfeaBuWJnDnZXrp9hwbizbP+f",
    "kxnePCYOBjPY7f8cnzOrR5vBQ4SpHhIDb//Wg6jQBAHbA/4sAkCjgR7iFJt5roO7dQVD8CcNV/76noOWwsvCuWcwp7MWMTEfbMgS",
    "ygyZzz2DUVnAwPOBkrRxODMLW2vnDoknTPIMS7kOa7jY/9cT5+Vu64n5///CLAOB2ft/lrcf/PTe/v9fLa5XE0SebOF/JsgB8hCX",
    "2INXB+cfNGB2muEkyHlGkSO7+syZ//fS0v99culgYWJkaOhUda7iEfnPymV90PdfU9N/R9eagID4Li7uD46udQ7L/jPF/uESfejo",
    "/2HB8g8a2j9ERP9ySf/jKf8T5ePo62oMTOQGYA8BU48HKFmsoiEAAAtK8mNvAwAA",
  ].join("") },
  { name: "pcm16.flac", gzip: [
    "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",
  ].join("") },
  { name: "pcm24.flac", gzip: [
    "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",
  ].join("") },
].map(({ name, gzip }) => ({ name, data: gunzipSync(Buffer.from(gzip, "base64")).toString("base64") }));

// Synthetic tags around the generated CBR fixture. No external media or lyrics.
export const id3v1Tag = () => {
  const tag = Buffer.alloc(128);
  tag.write("TAG");
  return tag;
};

export function apeTag({ header = true, version = 2000, count = 1, valueSize = 4 } = {}) {
  const item = Buffer.alloc(8 + 6 + valueSize);
  item.writeUInt32LE(valueSize);
  item.write("Title", 8);
  item.fill(65, 14);
  const items = Buffer.concat(Array.from({ length: count }, () => item));
  const footer = Buffer.alloc(32);
  footer.write("APETAGEX");
  footer.writeUInt32LE(version, 8);
  footer.writeUInt32LE(items.length + 32, 12);
  footer.writeUInt32LE(count, 16);
  footer.writeUInt32LE(header ? 0x80000000 : 0, 20);
  if (!header) return Buffer.concat([items, footer]);
  const head = Buffer.from(footer);
  head.writeUInt32LE(0xa0000000, 20);
  return Buffer.concat([head, items, footer]);
}

export const lyrics3v1Tag = () => Buffer.from("LYRICSBEGINtestLYRICSEND");
export function lyrics3v2Tag() {
  const body = "LYRICSBEGINETT00004test";
  return Buffer.from(body + String(body.length).padStart(6, "0") + "LYRICS200");
}

export function footerId3Tag({ payload = Buffer.alloc(0) } = {}) {
  const size = payload.length;
  const header = Buffer.from([73, 68, 51, 4, 0, 16, (size >>> 21) & 127, (size >>> 14) & 127, (size >>> 7) & 127, size & 127]);
  const footer = Buffer.from(header);
  footer.write("3DI");
  return Buffer.concat([header, payload, footer]);
}

export const mp3TaggedFixture = {
  name: "tagged.mp3",
  data: Buffer.concat([Buffer.from(framedAudioFixtures[0].data, "base64"), apeTag(), id3v1Tag()]).toString("base64"),
};
