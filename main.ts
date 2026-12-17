import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

// Fast log secret redactor.
//
// Spec (applied in this order, each globally, leftmost-greedy):
//   1. /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g            -> [KEY]
//   2. /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
//   3. /\b(?:\d{4}[- ]?){3}\d{4}\b/g                -> [CARD]
//
// The email regex is the expensive one (it backtracks at every word
// character), so keys and emails are found manually instead:
//   - Keys: trigger on '_' (native string search), check the prefix,
//     then scan the maximal key-charset run. A failed candidate's run
//     is skipped whole: any prefix inside that run would have an even
//     shorter run after its underscore, so it cannot match either.
//   - Emails: trigger on '@'. For a given '@' the leftmost match uses
//     the maximal local-charset run ending at the '@' (clamped to the
//     end of the previous match); the domain part is the maximal
//     domain-charset run after it, and greedy backtracking picks the
//     rightmost '.' in that run followed by at least two letters,
//     with the TLD being the maximal letter run after that dot.
//     '@'s are visited in order, which is also leftmost-match order,
//     because a match using a later '@' must start after the earlier
//     '@' (it is not a local-part character).
//   - Key intervals act as the literal text "[KEY]" for the email
//     pass: they bound the local/domain expansions (the brackets are
//     in neither charset), which is exactly how a key inside an
//     address breaks it up. Email intervals therefore never overlap
//     key intervals, and both lists come out sorted, so the
//     intermediate text is built in one merge-copy pass.
//   - Cards then run as a single native regex replace on that text,
//     which also gives the required boundary effects of the "[KEY]"
//     and "[EMAIL]" placeholders for free.
//
// Everything works on bytes via a latin1 view of the input: every
// character the patterns name is ASCII, bytes >= 0x80 are non-word
// characters just like the multi-byte characters they belong to, and
// latin1 maps bytes 1:1, so non-ASCII text passes through untouched.

const isKey = new Uint8Array(256);
const isLocal = new Uint8Array(256);
const isDom = new Uint8Array(256);
const isAlpha = new Uint8Array(256);
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-') isKey[ch.charCodeAt(0)] = 1;
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._%+-') isLocal[ch.charCodeAt(0)] = 1;
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-') isDom[ch.charCodeAt(0)] = 1;
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz') isAlpha[ch.charCodeAt(0)] = 1;

function redact(b) {
  const n = b.length;
  const s = b.toString('latin1');

  // Pass 1: key intervals.
  const ks = [];
  const ke = [];
  let pos = 0;
  for (;;) {
    const u = s.indexOf('_', pos);
    if (u < 0) break;
    let start = -1;
    if (u >= 2 && b[u - 1] === 107) { // every prefix ends in 'k'
      if (b[u - 2] === 115 || b[u - 2] === 112) start = u - 2; // sk_ / pk_
      else if (u >= 3 && b[u - 2] === 102 && b[u - 3] === 109) start = u - 3; // mfk_
    }
    if (start < 0) {
      pos = u + 1;
      continue;
    }
    let e = u + 1;
    while (e < n && isKey[b[e]]) e++;
    if (e - u >= 13) {
      ks.push(start);
      ke.push(e);
      pos = e;
    } else {
      pos = e; // no prefix inside this short run can match either
    }
  }

  // Pass 2: email intervals, with key intervals acting as "[KEY]".
  const es = [];
  const ee = [];
  pos = 0;
  let ki = 0; // first key interval ending after the current '@'
  for (;;) {
    const a = s.indexOf('@', pos);
    if (a < 0) break;
    if (a === 0 || !isLocal[b[a - 1]]) { // no local part can end here
      pos = a + 1;
      continue;
    }
    while (ki < ks.length && ke[ki] <= a) ki++;
    // Local part cannot cross the previous match or a "[KEY]".
    let lo = pos;
    if (ki > 0 && ke[ki - 1] > lo) lo = ke[ki - 1];
    let ls = a;
    while (ls > lo && isLocal[b[ls - 1]]) ls--;
    if (ls === a) {
      pos = a + 1;
      continue;
    }
    // Domain run cannot cross the next "[KEY]".
    const hi = ki < ks.length ? ks[ki] : n;
    let r = a + 1;
    while (r < hi && isDom[b[r]]) r++;
    // Rightmost '.' with at least two letters after it (inside the run).
    let d = -1;
    for (let i = r - 1; i >= a + 2; i--) {
      if (b[i] === 46 && i + 2 < r && isAlpha[b[i + 1]] && isAlpha[b[i + 2]]) {
        d = i;
        break;
      }
    }
    if (d < 0) {
      pos = a + 1;
      continue;
    }
    let e = d + 3;
    while (e < r && isAlpha[b[e]]) e++;
    es.push(ls);
    ee.push(e);
    pos = e;
  }

  // Sparse log: nothing to splice, so the card pass runs on the
  // original text and the merge copy below is skipped entirely.
  if (ks.length === 0 && es.length === 0) {
    return s.replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, '[CARD]');
  }

  // Build the intermediate text: original with [KEY]/[EMAIL] spliced in.
  // Only emails can grow the text (6 -> 7 bytes minimum), by at most n/6.
  const out = Buffer.allocUnsafe(n + ((n / 6) | 0) + 8);
  let o = 0;
  let last = 0;
  let i = 0;
  let j = 0;
  while (i < ks.length || j < es.length) {
    if (j >= es.length || (i < ks.length && ks[i] < es[j])) {
      o += b.copy(out, o, last, ks[i]);
      out[o] = 91; out[o + 1] = 75; out[o + 2] = 69; out[o + 3] = 89; out[o + 4] = 93; // [KEY]
      o += 5;
      last = ke[i];
      i++;
    } else {
      o += b.copy(out, o, last, es[j]);
      out[o] = 91; out[o + 1] = 69; out[o + 2] = 77; out[o + 3] = 65;
      out[o + 4] = 73; out[o + 5] = 76; out[o + 6] = 93; // [EMAIL]
      o += 7;
      last = ee[j];
      j++;
    }
  }
  o += b.copy(out, o, last, n);

  // Pass 3: cards, as one native regex replace on the intermediate text.
  return out.toString('latin1', 0, o).replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, '[CARD]');
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const names = readdirSync(inDir);
const inName = names.find((name) => name.endsWith('.in')) || names[0];
const outName = inName.endsWith('.in') ? inName.slice(0, -3) + '.out' : inName + '.out';
const result = redact(readFileSync(inDir + '/' + inName));
try {
  writeFileSync(outDir + '/' + outName, result, 'latin1');
} catch {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(outDir + '/' + outName, result, 'latin1');
}
