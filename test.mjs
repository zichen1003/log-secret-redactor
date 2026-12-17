// Tests: run the entry (main.ts) on crafted cases and on randomized
// inputs, comparing byte-for-byte against the naive three-regex spec:
//   text.replace(keys, '[KEY]').replace(emails, '[EMAIL]')
//       .replace(cards, '[CARD]')
// Usage: node test.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'redactor-test-'));
const inDir = join(dir, 'in');
const outDir = join(dir, 'out');
execFileSync('mkdir', ['-p', inDir, outDir]);

function runEntry(buf) {
  writeFileSync(join(inDir, 'case.in'), buf);
  execFileSync(process.execPath, [join(here, 'main.ts')], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: inDir, MAKEFUN_OUTPUT_DIR: outDir },
  });
  return readFileSync(join(outDir, 'case.out'));
}

function naive(buf) {
  return Buffer.from(
    buf
      .toString('latin1')
      .replace(/(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g, '[KEY]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]')
      .replace(/\b(?:\d{4}[- ]?){3}\d{4}\b/g, '[CARD]'),
    'latin1',
  );
}

let failures = 0;
function check(label, input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  const got = runEntry(buf);
  const want = naive(buf);
  if (!got.equals(want)) {
    failures++;
    console.log('FAIL', label);
    console.log('  in:  ', JSON.stringify(buf.toString('utf8')));
    console.log('  got: ', JSON.stringify(got.toString('utf8')));
    console.log('  want:', JSON.stringify(want.toString('utf8')));
  }
}

// Crafted cases: every pattern, near-misses, and order interactions.
const cases = [
  'user=alice@example.com token=sk_live_AbCd1234EfGh card=4532-1111-2222-3333 ok=200\n',
  'disk_usage_bytes_total=91 task_queue_depth_max=3 ask_timeout=5',
  'sk_abc pk_12345678901 mfk_short SK_UPPERCASE_IS_NOT_A_KEY pk-dash-not-underscore-1234',
  'sk_' + 'Ab9_-'.repeat(30) + ' end',
  'sk_abcdefghijkl.bob@example.com and john.sk_abcdefghijklmnop@corp.com',
  'alice@example.com4532111122223333 and bob@mail.example.co.uk',
  'a@b.co1 x@y.com. two@@mail.com a@b@c.io first.last+tag%x@sub-1.example.museum',
  '@alice bob@localhost carol@10.0.0.1 dave%40example.com eve@host bob@[10.0.0.1]',
  '4532111122223333 4532-1111-2222-3333 4532 1111 2222 3333 4532-1111 2222 3333',
  '1234 5678 9012 3456 7890 and 4532-1111-2222-3333-4444 and 1234 5678 9012 34567890',
  'x4532111122223333 4532111122223333ms _4532111122223333 453211112222333 45321111222233334',
  '4532.1111.2222.3333 4532--1111-2222-3333 4532  1111 2222 3333',
  'jürgen@example.de é4532111122223333é 日本 sk_live_日本 naïve 😀a@b.co😀',
  'token=pk_test_0123456789ab\r\nnext=mfk_0123456789ab',
  '\n\n\n\n',
  '',
  'a@b.co a@b.co a@b.co',
  'john@corp.com.sk_abcdefghijkl and john@corp.sk_abcdefghijkl.com',
  'sk_abcdefghijkl.john@corp.com and ..sk_abcdefghijkl@corp.com',
  'bob@example.com..sk_abcdefghijkl and bob@example.comsk_abcdefghijkl',
  '4532111122223333alice@example.com and 4532111122223333sk_abcdefghijkl',
  'x1111-2222-3333-4444-5555 and 1111-2222-3333-4444-5555',
  'a@b.com.x@y.org and a@b.co1x@y.org',
  'uuid 4de0d703-e11f-c5b1-99f8-7ad0ef999d1c phone 555-123-4567 ip 10.0.0.1',
  'a@b..co a@.co a@b.co- a@-b.co ..@b.co a@b-.co a@b.c-o a@b.co.museum1',
  'bob@sk_abcdefghijkl.com bob@x.sk_abcdefghijkl bob@x.co.sk_abcdefghijkl',
  'sk_abcdefghijkl 4532-1111-2222-3333 [KEY] [EMAIL] [CARD] plain placeholders stay',
  '4532-1111-2222-3333sk_abcdefghijkl and sk_abcdefghijkl4532-1111-2222-3333',
  'x@y.co4532-1111-2222-3333 and 4532-1111-2222-3333x@y.co',
  'mfk_abcdefghijkl pk_abcdefghijkl sk_abcdefghijk sk_abcdefghijklm',
  'a@b.co@c.de a@@b.co @a@b.co a@b@c@d.ef',
  '1111-2222-3333-4444 5555-6666-7777-8888,9999000011112222;3333444455556666',
];
cases.forEach((c, i) => check('case ' + i, c));

// Randomized fuzz over a tricky alphabet with injected tokens.
const alphabet = 'abskpmf_@.-+%0123456789 xyz[]KEYMAILé';
let seed = 987654321;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
// Fuzz cases are batched 50 to a run (joined by newlines) so the
// suite spawns a handful of entry processes instead of hundreds;
// the comparison is still against the naive spec on the exact
// bytes fed to the entry, cross-case interactions included.
for (let batch = 0; batch < 6; batch++) {
  const parts = [];
  for (let t = 0; t < 50; t++) {
    const len = (rnd() * 400) | 0;
    let str = '';
    while (str.length < len) {
      const r = rnd();
      if (r < 0.08) str += 'sk_' + 'a'.repeat((rnd() * 16) | 0);
      else if (r < 0.12) str += 'mfk_' + 'x-1_'.repeat((rnd() * 5) | 0);
      else if (r < 0.2) str += 'bob@example.com';
      else if (r < 0.24) str += '4532-1111-2222-3333';
      else if (r < 0.27) str += '4532111122223333';
      else str += alphabet[(rnd() * alphabet.length) | 0];
    }
    parts.push(str);
  }
  check('fuzz batch ' + batch, parts.join('\n'));
}

console.log(failures === 0 ? 'all tests passed' : failures + ' failures');
process.exit(failures === 0 ? 0 : 1);
