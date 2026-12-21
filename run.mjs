// Fastest Phone Normalizer: one pass over the input bytes, answers written
// into one preallocated output buffer. No per-line strings are built.
//
// A line is read by the seven steps of the rules: drop a well-formed
// extension tail, collect the digits (one leading + allowed, the rest
// noise), take at most one international prefix (+, 00 or 011; ten bare
// digits starting 2-9 are North American), match a calling code from the
// table, drop one trunk 0 where the table has one, then check the national
// number's length and first digit (Italy keeps its 0, +1 starts 2-9).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

// Calling-code table: [code, has trunk 0, allowed national lengths].
const ROWS = [
  [1, 0, [10]],
  [20, 1, [8, 9, 10]], [27, 1, [9]], [30, 0, [10]], [31, 1, [9]],
  [32, 1, [8, 9]], [33, 1, [9]], [34, 0, [9]], [39, 0, [6, 7, 8, 9, 10, 11]],
  [40, 1, [9]], [41, 1, [9]], [44, 1, [9, 10]], [45, 0, [8]],
  [46, 1, [7, 8, 9]], [47, 0, [8]], [48, 0, [9]],
  [49, 1, [6, 7, 8, 9, 10, 11]], [51, 1, [8, 9]], [52, 0, [10]],
  [55, 1, [10, 11]], [56, 0, [9]], [60, 1, [8, 9, 10]], [61, 1, [9]],
  [64, 1, [8, 9, 10]], [65, 0, [8]], [66, 1, [8, 9]], [81, 1, [9, 10]],
  [82, 1, [8, 9, 10]], [84, 1, [9, 10]], [86, 1, [10, 11]], [90, 1, [10]],
  [91, 1, [10]], [92, 1, [9, 10]], [94, 1, [9]],
  [212, 1, [9]], [234, 1, [8, 10]], [254, 1, [9]], [351, 0, [9]],
  [353, 1, [7, 8, 9]], [380, 1, [9]], [420, 0, [9]], [852, 0, [8]],
  [886, 1, [8, 9]], [966, 1, [9]], [971, 1, [8, 9]], [972, 1, [8, 9]],
];
// Packed lookup by code value: (length bitmask << 1) | trunk flag, 0 = none.
const BY_CODE = new Int32Array(1000);
for (const [code, trunk, lengths] of ROWS) {
  let mask = 0;
  for (const len of lengths) mask |= 1 << len;
  BY_CODE[code] = (mask << 1) | trunk;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir).find((f) => f.endsWith(".in"));
const src = readFileSync(inDir + "/" + name);
// Worst case every line is empty: 1 input byte becomes "INVALID\n" (8).
const out = Buffer.allocUnsafe(src.length * 8 + 16);
const digits = new Uint8Array(64);
let o = 0;

function invalid() {
  out[o++] = 73; out[o++] = 78; out[o++] = 86; out[o++] = 65;
  out[o++] = 76; out[o++] = 73; out[o++] = 68; out[o++] = 10;
}

// Is src[p..e) a well-formed extension tail? Marker, blanks, 1-6 digits,
// blanks, end. Markers: #, x, ext, ext., extension (any letter case).
function extensionOk(p, e) {
  const c = src[p] | 32;
  let q;
  if (src[p] === 35) q = p + 1; // #
  else if (c === 120) q = p + 1; // x
  else if (c === 101) { // e...
    if (p + 2 >= e || (src[p + 1] | 32) !== 120 || (src[p + 2] | 32) !== 116)
      return false;
    q = p + 3; // ext
    if (q < e && src[q] === 46) q++; // ext.
    else if (
      q + 5 < e &&
      (src[q] | 32) === 101 && (src[q + 1] | 32) === 110 &&
      (src[q + 2] | 32) === 115 && (src[q + 3] | 32) === 105 &&
      (src[q + 4] | 32) === 111 && (src[q + 5] | 32) === 110
    ) q += 6; // extension
  } else return false;
  while (q < e && (src[q] === 32 || src[q] === 9)) q++;
  let count = 0;
  while (q < e && src[q] >= 48 && src[q] <= 57) { q++; count++; }
  if (count === 0 || count > 6) return false;
  while (q < e && (src[q] === 32 || src[q] === 9)) q++;
  return q === e;
}

function line(s, e) {
  // Step 1: the first letter or # starts the extension tail.
  let end = e;
  for (let i = s; i < e; i++) {
    const c = src[i];
    if (c === 35 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      if (!extensionOk(i, e)) return invalid();
      end = i;
      break;
    }
  }
  // Step 2: collect digits; one + before any digit; noise skipped.
  let n = 0;
  let plus = 0;
  for (let i = s; i < end; i++) {
    const c = src[i];
    if (c >= 48 && c <= 57) digits[n++] = c - 48;
    else if (c === 43) { // +
      if (plus || n > 0) return invalid();
      plus = 1;
    } else if (
      c !== 32 && c !== 9 && c !== 45 && c !== 46 &&
      c !== 47 && c !== 40 && c !== 41
    ) return invalid();
  }
  if (n === 0) return invalid();
  // Step 3: at most one international prefix.
  let start = 0;
  if (!plus) {
    if (n >= 2 && digits[0] === 0 && digits[1] === 0) start = 2;
    else if (n >= 3 && digits[0] === 0 && digits[1] === 1 && digits[2] === 1) start = 3;
    else if (digits[0] === 0) return invalid();
    else if (n === 10 && digits[0] >= 2) {
      out[o++] = 43; out[o++] = 49; // +1
      for (let i = 0; i < 10; i++) out[o++] = digits[i] + 48;
      out[o++] = 10;
      return;
    }
  }
  // Step 4: the calling code (1, then 3 digits, then 2; none prefixes
  // another, so the first match is the only possible one).
  const rest = n - start;
  if (rest < 1 || digits[start] === 0) return invalid(); // no code starts 0
  let codeLen = 0;
  let info = 0;
  if (digits[start] === 1) {
    codeLen = 1;
    info = BY_CODE[1];
  } else if (rest >= 3) {
    info = BY_CODE[digits[start] * 100 + digits[start + 1] * 10 + digits[start + 2]];
    if (info) codeLen = 3;
  }
  if (!info && rest >= 2) {
    info = BY_CODE[digits[start] * 10 + digits[start + 1]];
    if (info) codeLen = 2;
  }
  if (!info) return invalid();
  // Step 5: drop one trunk 0 where the table has one.
  let nat = start + codeLen;
  if ((info & 1) && nat < n && digits[nat] === 0) nat++;
  // Step 6: length and first digit of the national number.
  const natLen = n - nat;
  if (!((info >> 1) & (1 << natLen))) return invalid();
  const first = digits[nat];
  const code = codeLen === 1 ? 1
    : codeLen === 2 ? digits[start] * 10 + digits[start + 1]
    : digits[start] * 100 + digits[start + 1] * 10 + digits[start + 2];
  if (first === 0 && code !== 39) return invalid();
  if (code === 1 && first < 2) return invalid();
  // Step 7: + code national.
  out[o++] = 43;
  for (let i = start; i < start + codeLen; i++) out[o++] = digits[i] + 48;
  for (let i = nat; i < n; i++) out[o++] = digits[i] + 48;
  out[o++] = 10;
}

let s = 0;
for (let i = 0; i < src.length; i++) {
  if (src[i] === 10) {
    let e = i;
    if (e > s && src[e - 1] === 13) e--; // CR of a CR LF ending
    line(s, e);
    s = i + 1;
  }
}
if (s < src.length) line(s, src.length);

writeFileSync(outDir + "/" + name.slice(0, -3) + ".out", out.subarray(0, o));
