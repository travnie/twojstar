// GF(2^16) arithmetic for PAR2 v2 recovery: primitive polynomial 0x1100B,
// generator 2, 16-bit little-endian words. Exponent/log tables are built once.
const PRIM_POLY = 0x1100b;
const FIELD_LIMIT = 65535;

const EXP = new Uint16Array(FIELD_LIMIT * 2);
const LOG = new Uint16Array(FIELD_LIMIT + 1);
{
  let x = 1;
  for (let i = 0; i < FIELD_LIMIT; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x10000) x ^= PRIM_POLY;
  }
  for (let i = FIELD_LIMIT; i < FIELD_LIMIT * 2; i++) EXP[i] = EXP[i - FIELD_LIMIT];
}

export function gf16Mul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

export function gf16Inv(a) {
  if (a === 0) throw new Error("GF16 inverse of zero");
  return EXP[FIELD_LIMIT - LOG[a]];
}

export function gf16Exp(power) {
  return EXP[((power % FIELD_LIMIT) + FIELD_LIMIT) % FIELD_LIMIT];
}

// PAR2 assigns each input slice a base whose log is coprime with 65535
// (65535 = 3 * 5 * 17 * 257): logbase sequence 1, 2, 4, 7, 8, 11, ...
const MAX_SOURCE_BLOCKS = 32768;
const LOG_BASES = new Uint16Array(MAX_SOURCE_BLOCKS);
{
  let found = 0;
  for (let candidate = 1; found < MAX_SOURCE_BLOCKS && candidate < 65535; candidate++) {
    if (gcd(FIELD_LIMIT, candidate) === 1) LOG_BASES[found++] = candidate;
  }
}

function gcd(a, b) {
  while (b) {
    [a, b] = [b, a % b];
  }
  return a;
}

export function logBaseAt(index) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_SOURCE_BLOCKS) {
    throw new Error("PAR2 source block index out of range");
  }
  return LOG_BASES[index];
}

// Recovery-slice coefficient for source block `blockIndex` at exponent `exponent`.
export function recoveryCoefficient(blockIndex, exponent) {
  return gf16Exp(logBaseAt(blockIndex) * exponent);
}

// Invert a size x size GF16 matrix (Gauss-Jordan on [M | I]); null if singular.
export function invertMatrix16(matrix, size) {
  const w = size * 2;
  const m = new Uint16Array(size * w);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) m[i * w + j] = matrix[i * size + j];
    m[i * w + size + i] = 1;
  }
  for (let col = 0; col < size; col++) {
    let pivot = -1;
    for (let row = col; row < size; row++) {
      if (m[row * w + col] !== 0) {
        pivot = row;
        break;
      }
    }
    if (pivot < 0) return null;
    if (pivot !== col) {
      for (let j = 0; j < w; j++) {
        const tmp = m[col * w + j];
        m[col * w + j] = m[pivot * w + j];
        m[pivot * w + j] = tmp;
      }
    }
    const inv = gf16Inv(m[col * w + col]);
    for (let j = 0; j < w; j++) m[col * w + j] = gf16Mul(m[col * w + j], inv);
    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = m[row * w + col];
      if (factor === 0) continue;
      for (let j = 0; j < w; j++) m[row * w + j] ^= gf16Mul(factor, m[col * w + j]);
    }
  }
  const out = new Uint16Array(size * size);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) out[i * size + j] = m[i * w + size + j];
  }
  return out;
}
