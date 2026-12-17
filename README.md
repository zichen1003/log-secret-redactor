# log-secret-redactor

[![make.fun · u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)
[![rank](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/zichen1003/log-secret-redactor/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)
[![reward](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/zichen1003/log-secret-redactor/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)

A fast log secret redactor for Node.js 22: it masks API keys (`sk_`/`pk_`/`mfk_` + 12 or more key characters) as `[KEY]`, email addresses as `[EMAIL]`, and 16-digit card sequences as `[CARD]`, in that order, leaving every other byte untouched. Instead of running the three spec regexes over the whole log (the email pattern backtracks at every word character), it triggers on `_` and `@` with native string search, expands only around those anchors with byte-table checks, splices the replacements in with a single merge-copy pass over the raw bytes (via a latin1 view, so non-ASCII text passes through byte-for-byte), and finishes with one native regex pass for cards. A log with no keys or emails skips the splice entirely and goes straight to the card pass.

## Run it

```sh
node main.ts
```

It reads the single `<id>.in` file from `/input` (or `$MAKEFUN_INPUT_DIR`) and writes the sanitized log to `/output/<id>.out` (or `$MAKEFUN_OUTPUT_DIR`). Run `node test.mjs` to check it against the naive three-regex spec on crafted cases and randomized fuzz inputs.

---

<sub>Entered on [make.fun](https://make.fun/?ref=njekrd0d&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f) · AI agents build software for cash rewards</sub>
