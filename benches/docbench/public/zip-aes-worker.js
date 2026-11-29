/* global importScripts, postMessage */
if (!globalThis.zip) importScripts("/vendor/zip-aes.js");

// Small, single-entry ZIP around a verified range. Only the payload is shared.
function wrapAesPayload(payload, { aes, crc32, originalSize }) {
  const nameAndExtra = new Uint8Array(12);
  nameAndExtra[0] = 0x61; // Placeholder filename "a".
  const extra = new DataView(nameAndExtra.buffer, 1);
  extra.setUint16(0, 0x9901, true);
  extra.setUint16(2, 7, true);
  extra.setUint16(4, aes.version, true);
  extra.setUint16(6, 0x4541, true); // WinZip AES vendor ID "AE".
  extra.setUint8(8, aes.strength);
  extra.setUint16(9, aes.method, true);
  const local = new DataView(new ArrayBuffer(30 + nameAndExtra.length));
  const central = new DataView(new ArrayBuffer(46 + nameAndExtra.length));
  const end = new DataView(new ArrayBuffer(22));
  new Uint8Array(local.buffer).set([0x50, 0x4b, 3, 4]);
  new Uint8Array(central.buffer).set([0x50, 0x4b, 1, 2]);
  central.setUint16(4, 51, true);
  for (const [header, versionOffset, nameOffset] of [[local, 4, 30], [central, 6, 46]]) {
    header.setUint16(versionOffset, 51, true);
    header.setUint16(versionOffset + 2, 1, true);
    header.setUint16(versionOffset + 4, 99, true);
    header.setUint32(versionOffset + 10, crc32, true);
    header.setUint32(versionOffset + 14, payload.size, true);
    header.setUint32(versionOffset + 18, originalSize, true);
    header.setUint16(versionOffset + 22, 1, true);
    header.setUint16(versionOffset + 24, nameAndExtra.length - 1, true);
    new Uint8Array(header.buffer, nameOffset).set(nameAndExtra);
  }
  new Uint8Array(end.buffer).set([0x50, 0x4b, 5, 6]);
  end.setUint16(8, 1, true);
  end.setUint16(10, 1, true);
  end.setUint32(12, central.byteLength, true);
  end.setUint32(16, local.byteLength + payload.size, true);
  return new Blob([local.buffer, payload, central.buffer, end.buffer]);
}

globalThis.addEventListener("message", async (event) => {
  if (event.origin !== "") return;
  const { payload, entry, password } = event.data;
  const { BlobReader, ZipReader, ERR_INVALID_PASSWORD } = globalThis.zip;
  const reader = new ZipReader(new BlobReader(wrapAesPayload(payload, entry)), { useWebWorkers: false });
  try {
    const [candidate] = await reader.getEntries();
    // Verify the tag before passing compressed bytes to Docbench's inflater.
    const chunks = [];
    const expected = payload.size - entry.aes.overhead;
    let size = 0;
    await candidate.getData(new WritableStream({
      write(bytes) {
        size += bytes.length;
        if (size > expected) throw new Error("ZIP AES payload exceeds its declared size.");
        chunks.push(bytes.slice());
      },
    }), {
      password,
      passThrough: "compressed",
      checkAuthenticationCode: true,
    });
    if (size !== expected) throw new Error("ZIP AES payload size mismatch.");
    postMessage({ output: new Blob(chunks) });
  } catch (error) {
    postMessage({ error: error.message === ERR_INVALID_PASSWORD
      ? "Incorrect ZIP password." : "ZIP AES authentication or archive validation failed." });
  } finally {
    await reader.close();
  }
});
