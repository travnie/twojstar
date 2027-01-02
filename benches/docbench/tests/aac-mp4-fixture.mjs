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

// FFmpeg generated black frames and silence; two fragments, two tracks, 17 packets (ffprobe).
export const multiFragmentFixtures = [
  { name: "default-base-moof", data: gunzipSync(Buffer.from([
    "H4sIAAAAAAACA60VTWgjVfhNktaydKWHFHNY8LlW8NCmM0k2/YHRllKMsIIgFsXF4WXmTWc289f3XtJkD7tBPFQQT4sHV/S24K53",
    "T6KHZQ+7gse1IIr4w4qiHoTuxcbvzSR2UpPigiHvfd/73vf/Mw8hdMYWncjl4TmEMkhCWFU/qmgI5b7ww7CFEPL8lmOhoV/2fgyU",
    "+H/0U4a5jp/X0Im/DAj8IRhpAH5BNGKb2RO0P5xdDKsQX77tWy6RFN86HtfT8f7yrRgsOJbHBjct16Jpzi04hzUSWB6VPMqS7wY2",
    "IPmWHytNuzBnJXdnLEbtlIvTTebhPn7ARd0DeJMLbqV4rpGWqY1NAIaQagBrA47Z88Bf1YraSlFTNey59XapWklJFHo92M8B14Zi",
    "oVO971BhG+DH+89fvpBbkwmHbSJ76y3aVdCk88v3d89+/teDB1J0JiI86rsh1wwXgqdUw5mbqXMezpeOOQw8Zpgq1Gcn1DszqtLK",
    "Q/eZ8tr4ej/THVdvHjaDNOdLcLZS9Z7s13uG+0NK/0ut7/RrfflYrQMYPPKvkBQ0c+QqqlJuxUnPdrvdpyBHOYCPrc3GnKf35JoA",
    "ykR+autHNAmYItOYrwsmUIrn/ykfqvkt2papFSyGKNUeQ32aus+MuCdNS8jIX/WpGGTgiXQ5oISMRJGXFpp3PS6DmvtIhGGcchIL",
    "x8phDmyYgyUYgzIcf4BvWVwu33bSKXeg/+JyCUnPoOWEnpN+3k6aDeWFbYljHquCyf44NdHv2V+TZs3cRmhKItPxP96kLmSNsAMi",
    "07Kos/1GH2VnPrGTVRI72TsDmb7e3BHMZn1IAKi9MTnR613/evPnT3/ar33y7vxXeP/J336X3wG8gM2QUawBysqauozLGtVW7BW4",
    "qBWBYfGFFzefW6jg9a0N4LSoCRcbYdTxqC1wSVXLCyW1VAaiI0S0uri4u7tblF/G0CNBMWTbi9JK0RG+BzxhJNww4KvYJHVi6hqG",
    "idDL2KJ1LzQburaqrqqYBMTrcKqr7fKq2ta0Mvap7tA25s06YEs44h0Qhd1glq4VVRCCDftum1qG1KiBhMFIsE11rYpNh4U+MUBU",
    "k03neS4HbLm9bJkCEHPH11VwgViXwoDqJW1e07BNuDAi3nAjyZEo2ImM0LY5FfpCCQuHgYRU5IVhgzhwMI5o3HNNekRQccBiG6br",
    "EyH9cANBmUeACeh1r8lIxzBDPyICziakCJrDDUAFMDIieWxGfMr1Eq4bUQdw14pxYpFIRlE36i6RlmAqaBzXLnW3HVEHLIxoYGyH",
    "EdwmxAhEG7QDuiH5CWLAx0s6btKAmk2hV1Qcm5b5ZJQ7IMtM459YQY6Zusls7MN3hMqQ4KCXykUV78hAdLVYBTSSamNI2np1BRAu",
    "aKRXsBtBgaAZoH5giuxA7WUlkezkPN17Ez3bOzxwPsxce53c6N7bfEc+UVPr7531Nq4c3pS48sF653Tv/Po3GTT0wKGMuvaoUsCP",
    "yCXHcMSYZ04ec1QYPebTo8b8z/6oFsaMuTd6zJMRHT3meZmESmIn9gQUK3OJzLilSJlXknGXCXwD5a4cHuw9Xrobvn/x3sXr+W/H",
    "JXCQq3ELeK/60H3ywREAleHXqB/CVP+Yu6/0k4fyfdLUlwkpLZ0Z/aCnpbvD0lA/Nnhnrv4NRWaqh6cKAAA=",
  ].join(""), "base64")) },
  { name: "omit-tfhd-offset", data: gunzipSync(Buffer.from([
    "H4sIAAAAAAACA60VTWgjVfhNktaydKWHFHMQfK4VPLTpTBLTHxhtKcUKKwhiUVwcXmbedGYzf33vJU32sBvEQwXxtHhwRW8L7nr3",
    "JHpY9uB6rwuiiD8oiu5B6F5s/N7M1ExqUlww5L3ve9/7/n/mIYTmbNGNXB76COWQhLDqsCqkbWp+VNMQKnzph2EbIeT5bcdCQ7/8",
    "zzFQ4v/gpwxznTyvoVN/ORC4JxhpAn5BNGOb+VO0P5hdDKsUX77tWy6RFN86GddT8f7yrRgsOJbHjm/arkWznNtwDrdIYHlU8ihL",
    "vhvYgBTbfqw068Kcldw9ajFqZ1ycbjEPp/ghFw0P4E0uuJXhuSYLMjYBGELaArh1zDF7HvjrWllbKWuqhj230anUaxmJUr8P+9PA",
    "taFY6Ez/O1TaAfjx3ecvXyisyYTDNpG/9RbtKWjS+fX7O+c+/+v+fSk6ExEepW7INcOF4BnVcOZm5lyE86UTDgOPGWYK9dkp9c6N",
    "qrTywH2mvDa+3s/0xtWbh60gy/kSnK1MvSfTes9wf0jpf6n1F2mtL5+odQCDR/4VkoJmBq6iOuVWnPR8r9d7EnJUAPjI2mzMeXZf",
    "rgmgTBSntn9Ek4ApMo3FhmACZXj+n/KhLb9NOzK1gsUQZdpjqE8z97kR96RlCRn5qz4Vxxl4PFsOKCEjUeRlheZdj8ug5j4SYRin",
    "nMTCsXKYAxvmYAnGoArHH+BbFpfLt51syh3ov7hcIqEvJ/SC9PN20myoKGxLnPBYFUz2x5mJtGd/S5o1dxuhKYlMx/94k7qQNcIO",
    "iEzLos6mjT7KznxiJ68MZiORSfUWBjCf9yEBoPbG5ES/f/3rzV8+/enu1ifvzn+F7z7x+x/yO4AXsBkyijVAWVVTl3FVo9qKvQIX",
    "W2VgWHzhxc3nFmp4fXsDOC1qwsVGGHU9agtcUdXqQkWtVIHoCBGtLi7u7e2V5Zcx9EhQDtnOorRSdoTvAU8YCTcM+Co2SYOYuoZh",
    "IvQqtmjDC82mrq2qqyomAfG6nOpqp7qqdjStin2qO7SDeasB2BKOeBdEYTeYpWtlFYRgw77boZYhNWogYTAS7FBdq2PTYaFPDBDV",
    "ZNN5nssBW+4sW6YAxNz1dRVcINalMKB6RZvXNGwTLoyIN91IciQKdiMjtG1Ohb5QwcJhICEVeWHYJA4cjAGNe65JBwQVByy2Ybo+",
    "EdIPNxCUeQSYgN7wWox0DTP0IyLgbEKKoDncAFQAIyOSx2bEp1yv4IYRdQF3rRgnFolkFA2j4RJpCaaCxnHtUXfHEQ3AwogGxk4Y",
    "wW1CjEC0SbugG5KfIAZ8vKTjJg2o2RJ6TcWxaZlPRrkDssw0/okV5Jipm8zGPnxHqAwJDnqlWlbxrgxEV8t1QCOpNoako9dXAOGC",
    "RnoNuxEUCJoB6gemyC7UXlYSyU4u0v030bP9o0Pnw9y118mN3sHmO/KJmlp/75y3ceXopsSVD9a7Z/vn17/JoaEHDuXUtYeVEn5I",
    "LjmGI8Y8d/qYo9LoMZ8eNeZ/pqNaGjPm3ugxT0Z09JgXZRJqiZ3Yk6mEXjhlKVLmlWTcZQLfQIUrR4f7j1XuhO9fPLh4vfjtuAQe",
    "52rcAt6rPnSffHAEQGX4NUpDSF1EhXtKmjxUTElTBwkpK50b/aBnpXvD0lA/dvzOXP0bMd2RCK8KAAA=",
  ].join(""), "base64")) },
];
