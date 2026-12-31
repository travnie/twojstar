import { gunzipSync } from "node:zlib";

// FFmpeg 7.1.6; 0.12 s generated silence. AAC/ADTS, faststart M4A, fragmented MP4.
export const aacMp4Fixtures = [
  { name: "adts.aac", gzip: [
    "H4sIAAAAAAACA/v/MaCB+f6fe0wMPollyWaGeoaWeoYGhgxOChwHJSz+A2UZ9/9RFGBJ6JGhmAMALNguYmwAAAA=",
  ].join("") },
  { name: "aac.m4a", gzip: [
    "H4sIAAAAAAACA5VSvU4CQRCeO36ksCBGhRgKSDCxUAJKUDtACwutjCYaCw/2DpBd7nK7ELTiAXwRE17A0sTn0MrEZ7DB2T0I",
    "CxISJ7c7P9/s/B4ApBzx6F0UK2kAEyRvcZfh2QcIbTLX7QEAZb0mgRkKfePVBwPkNyVj1mteL8NSMvGrCN9qo3wn2ipnaEG0",
    "vm4z/p83axPBkadsyoX2AuOGx2+NV0ZaFgppRuZ7H54CJIdX70rZaxLqTxDudju65yXq5MzqEGpLH4OwVsdBIc7ZTNAsCewp",
    "4tuOVtBq16fpQDZ2uKhRlB+44ETzuWVe0frTtgnxSalIJZsTrtY2GAy20S2MPFHeUOCPTPQZQUtkLX79BVGUDFO2zoUa03g1",
    "EFXjCbIMZbVYSV3LLM/KmOcRe9I6lPZEEGPhWeei7k5jharIt3jDIzKY71I6rsEYjVTmWsODKaJntrpEyHncMFtM5pLRl4SL",
    "9S3Po/qidlvBn5B9Ea6rFmGpx2qg51bPKRVyh7lC/gDVmOPbNvIThk4fpoTrCBeOES9ANR17Sx5l4uH759Ty+xfsDGW7fQMA",
    "AA==",
  ].join("") },
  { name: "frag.mp4", gzip: [
    "H4sIAAAAAAACA5VTvUoDQRCevSTaqESIaGERIYLgDzl/IukCaSzsREG0uWTvSPA2F3YnQS3kSgsfw0bwDRRsrHwGsRN8DGc3",
    "ObI5JeJyc9/M7MzeNzN7AFAM8KrbVpEAcEAjSYVkW3R3XfI9iyjqA0Ao+i0OYyvzZYCZZ7TYeFTarsHE5VDCC0rvgvRzvDDf",
    "zEw43fjYv7/LzgRve6QUBU/X9RTr9/GrMTZbPJTJjop6HTvyiGx+4HV46OsYNiXanYCUvBJjh5b4wL/MpR9Y9GZ6MiwO9TeF",
    "jZDwRqHiVkyHBuH9KIlBfkQVKr7iyowkjuNV2swSLtYWTOTsrZYceXLztyefMEUaozZDoYESwYoxzBGVxZxs1bTsAtnXqUZT",
    "TDOy7DXR9y91a1EaTJinB+T1OOrKToWPSYUrdrtpRNLrdkM7aaMdKk269IBRZFrqmWRz+KHXDyru1v6WW94h857urhmHCFp2",
    "S+/ofml/CQf+6oic8w6Q1cqCMywYA44p5oco9T3IaPc0yWOSM8Ts3+jEA4Q9QQV8OJp6k6i7VeLuglOuzbGl4vRvQkl1EUhd",
    "9DoSsvG7keLqvDPze1APZDKk+jevDX9r+AMAAA==",
  ].join("") },
].map(({ name, gzip }) => ({ name, data: gunzipSync(Buffer.from(gzip, "base64")).toString("base64") }));
