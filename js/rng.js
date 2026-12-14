// The random numbers of R, as far as the projection needs them.
//
// flare_project() of the R package permutes the variants with set.seed(seed)
// and sample.int(n). This file repeats both, number for number, so that the
// page and the package give the same permutations for the same seed and a
// result made here can be reproduced there. What is repeated is R's default
// generator since version 3.6.0: the Mersenne Twister, seeded by a linear
// congruential scrambling of the seed, and indices drawn by rejection.

const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;
const TO_UNIT = 2.3283064365386963e-10;      // 2^-32
const EDGE = 0.5 * 2.328306437080797e-10;    // R never returns exactly 0 or 1

// A generator in the state R is in after set.seed(seed).
export function rRandom(seed) {
  let s = Number(seed) >>> 0;
  for (let j = 0; j < 50; j++) s = (Math.imul(69069, s) + 1) >>> 0;
  s = (Math.imul(69069, s) + 1) >>> 0;        // the word R then overwrites with the position
  const mt = new Uint32Array(N);
  for (let j = 0; j < N; j++) {
    s = (Math.imul(69069, s) + 1) >>> 0;
    mt[j] = s;
  }
  let mti = N;

  function next32() {
    if (mti >= N) {
      let kk = 0;
      let y;
      for (; kk < N - M; kk++) {
        y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
        mt[kk] = mt[kk + M] ^ (y >>> 1) ^ ((y & 1) ? MATRIX_A : 0);
      }
      for (; kk < N - 1; kk++) {
        y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
        mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ ((y & 1) ? MATRIX_A : 0);
      }
      y = (mt[N - 1] & UPPER_MASK) | (mt[0] & LOWER_MASK);
      mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ ((y & 1) ? MATRIX_A : 0);
      mti = 0;
    }
    let y = mt[mti++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  // runif(1)
  function uniform() {
    const x = next32() * TO_UNIT;
    if (x <= 0) return EDGE;
    if (1 - x <= 0) return 1 - EDGE;
    return x;
  }

  // An index below n, each equally likely: random bits up to the next power of
  // two, drawn again while they are not below n.
  function index(n) {
    if (n <= 0) return 0;
    let bits = 0;
    while (2 ** bits < n) bits++;
    const range = 2 ** bits;
    for (;;) {
      let v = 0;
      for (let b = 0; b <= bits; b += 16) v = 65536 * v + Math.floor(uniform() * 65536);
      v %= range;
      if (v < n) return v;
    }
  }

  // sample.int(n), counted from zero.
  function permutation(n) {
    const pool = new Int32Array(n);
    for (let i = 0; i < n; i++) pool[i] = i;
    const out = new Int32Array(n);
    let left = n;
    for (let i = 0; i < n; i++) {
      const j = index(left);
      out[i] = pool[j];
      pool[j] = pool[--left];
    }
    return out;
  }

  return { uniform, index, permutation };
}
