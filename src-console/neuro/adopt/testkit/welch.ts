/** Test helper only: radix-2 FFT + Welch PSD (Hann, 50 % overlap). The app has its own in src-console/neuro/fft.ts. */
export function fft(re: number[], im: number[]): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const a = i + k, b = i + k + len / 2;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}

/** One-sided PSD in unit^2/Hz. `seg` must be a power of two. */
export function welch(x: number[], fs: number, seg = 1024): { freqs: number[]; power: number[] } {
  const hop = seg / 2;
  const w = Array.from({ length: seg }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (seg - 1)));
  const wp = w.reduce((s, v) => s + v * v, 0);
  const acc = new Array<number>(seg / 2 + 1).fill(0);
  let n = 0;
  for (let s = 0; s + seg <= x.length; s += hop) {
    const m = x.slice(s, s + seg).reduce((a, b) => a + b, 0) / seg;
    const re = x.slice(s, s + seg).map((v, i) => (v - m) * w[i]);
    const im = new Array<number>(seg).fill(0);
    fft(re, im);
    for (let k = 0; k <= seg / 2; k++) acc[k] += (re[k] ** 2 + im[k] ** 2) / (fs * wp) * (k === 0 || k === seg / 2 ? 1 : 2);
    n++;
  }
  return { freqs: acc.map((_, k) => (k * fs) / seg), power: acc.map((v) => v / n) };
}

/** Seeded uniform/normal, so every run is the same run. */
export function rng(seed: number) {
  let s = seed >>> 0;
  const u = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const n = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  return { u, n };
}

/** Stationary 1/f-power Gaussian noise (uV), by shaping random complex coefficients and inverting. `n` a power of two. */
export function pinkNoise(n: number, fs: number, seed: number, scaleUv = 20): number[] {
  const { n: gauss } = rng(seed);
  const re = new Array<number>(n).fill(0);
  const im = new Array<number>(n).fill(0);
  for (let k = 1; k < n / 2; k++) {
    const f = (k * fs) / n;
    const mag = scaleUv / Math.sqrt(f);
    re[k] = mag * gauss(); im[k] = mag * gauss();
    re[n - k] = re[k]; im[n - k] = -im[k]; // Hermitian so the signal is real
  }
  // inverse FFT via conjugate trick
  for (let i = 0; i < n; i++) im[i] = -im[i];
  fft(re, im);
  return re.map((v) => v / Math.sqrt(n));
}
