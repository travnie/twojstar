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

// Single writer per disposable worker. Acknowledged chunks bound queued output
// and preserve backpressure from the caller's native or in-memory sink.
let zipPackAck = null;
let zipPackRunning = false;

async function writeEncryptedZip({ items, password }) {
  try {
    const { BlobReader, ZipWriter } = globalThis.zip;
    let sequence = 0;
    let totalRead = 0;
    const stream = new WritableStream({
      write(bytes) {
        const copy = bytes.slice();
        const seq = ++sequence;
        return new Promise((resolve) => {
          zipPackAck = { seq, resolve };
          postMessage({ kind: "chunk", seq, bytes: copy }, [copy.buffer]);
        });
      },
    });
    const writer = new ZipWriter(stream, {
      useWebWorkers: false, useCompressionStream: false, bufferedWrite: false,
      zip64: false, encryptionStrength: 3, zipCrypto: false,
    });
    for (const [index, item] of items.entries()) {
      if (!(item.file instanceof Blob) || item.file.size !== item.size) {
        throw new Error("Source changed during ZIP packing.");
      }
      const before = totalRead;
      const options = {
        level: item.level, lastModDate: item.lastModDate,
        directory: item.directory,
        password: item.directory ? undefined : password,
        onprogress: (bytes) => postMessage({
          kind: "progress", filesDone: index, bytesDone: before + Math.min(bytes, item.size),
        }),
      };
      await writer.add(item.path, item.directory ? undefined : new BlobReader(item.file), options);
      totalRead += item.size;
      postMessage({ kind: "progress", filesDone: index + 1, bytesDone: totalRead });
    }
    await writer.close();
    postMessage({ kind: "done" });
  } catch {
    // Do not surface library error strings containing user-supplied values.
    postMessage({ kind: "error" });
  }
}

globalThis.addEventListener("message", async (event) => {
  if (event.origin !== "") return;
  if (event.data?.kind === "ack") {
    if (zipPackAck?.seq === event.data.seq) {
      const { resolve } = zipPackAck;
      zipPackAck = null;
      resolve();
    }
    return;
  }
  if (event.data?.kind === "pack") {
    if (zipPackRunning) return;
    zipPackRunning = true;
    await writeEncryptedZip(event.data);
    return;
  }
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
