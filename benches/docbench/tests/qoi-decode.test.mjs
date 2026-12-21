import assert from "node:assert/strict";
import test from "node:test";
import { decodeQoi, readQoiHeader, QOI_LIMITS, qoiDisplayPixels } from "../public/qoi-decode.mjs";
import { qoiFixture, qoiAllOps, qoiAllOpsRgba } from "./qoi-fixture.mjs";

test("QOI decodes all chunk types, wraparound, alpha and index", () => {
  const decoded = decodeQoi(qoiAllOps);
  assert.deepEqual([decoded.width, decoded.height, decoded.colorSpace], [8, 1, 0]);
  assert.deepEqual([...decoded.data], qoiAllOpsRgba);
  const initialRun = qoiFixture(2, 1, [0xc0, (255 * 11) & 63]);
  assert.deepEqual([...decodeQoi(initialRun).data], [0, 0, 0, 255, 0, 0, 0, 255]);
});

test("QOI maps linear RGB to sRGB for display without changing alpha", () => {
  const decoded = decodeQoi(qoiFixture(1, 1, [0xff, 128, 0, 255, 74], 4, 1));
  assert.deepEqual([...decoded.data], [128, 0, 255, 74]);
  assert.deepEqual([...qoiDisplayPixels(decoded)], [188, 0, 255, 74]);
});

test("QOI rejects malformed chunks and unsafe allocation before decoding", () => {
  const badMagic = qoiFixture(1, 1, [0xc0]); badMagic[0] = 0;
  const badMarker = qoiFixture(1, 1, [0xc0]); badMarker[badMarker.length - 1] = 0;
  for (const fixture of [
    new Uint8Array(8), badMagic, badMarker,
    qoiFixture(0, 1, [0xc0]), qoiFixture(0xffffffff, 0xffffffff, [0xc0]),
    qoiFixture(QOI_LIMITS.maxSide + 1, 1, [0xc0]), qoiFixture(8192, 8192, [0xc0]),
    qoiFixture(1, 1, [0xc0], 2), qoiFixture(1, 1, [0xc0], 4, 2),
    qoiFixture(2, 2, [0xc0]), qoiFixture(1, 1, [0xfe, 123]),
    qoiFixture(1, 1, [0xff, 1, 2, 3]), qoiFixture(1, 1, [0x80]),
    qoiFixture(1, 1, [0xc1]), qoiFixture(1, 1, [0xc0, 0xc0]),
  ]) assert.throws(() => decodeQoi(fixture), /QOI/);
  assert.throws(() => readQoiHeader(qoiAllOps.subarray(0, 14), QOI_LIMITS.maxInputBytes + 1), /QOI/);
  assert.deepEqual(readQoiHeader(qoiAllOps.subarray(0, 14), qoiAllOps.length),
    { width: 8, height: 1, channels: 4, colorSpace: 0 });
});
