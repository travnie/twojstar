// Diagnostic PCM, not music: 1 s stereo, known DC, quiet, overload and impulse.
export function signalWaveFixture(seconds = 1) {
  const rate = 8000;
  const frames = seconds * rate;
  const bytes = new Uint8Array(44 + frames * 4);
  const view = new DataView(bytes.buffer);
  bytes.set([82, 73, 70, 70], 0);
  view.setUint32(4, bytes.length - 8, true);
  bytes.set([87, 65, 86, 69, 102, 109, 116, 32], 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  bytes.set([100, 97, 116, 97], 36);
  view.setUint32(40, frames * 4, true);
  for (let i = 0; i < frames; i++) {
    const left = i < 2400 ? 0 : i >= 4000 && i < 4008 ? 32767 : i === 6000 ? -24576 : 8192;
    view.setInt16(44 + i * 4, left, true);
    view.setInt16(46 + i * 4, -8192, true);
  }
  return bytes;
}

export function repeatedSignalWaveFixture(seconds) {
  const pcm = signalWaveFixture();
  const bytes = new Uint8Array(44 + seconds * (pcm.length - 44));
  bytes.set(pcm.subarray(0, 44));
  for (let second = 0; second < seconds; second++) bytes.set(pcm.subarray(44), 44 + second * (pcm.length - 44));
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(40, bytes.length - 44, true);
  return bytes;
}
