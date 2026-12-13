# internal/secrets

- `internal/secrets/` — **what looks like a credential in text** (pure,
  tested hard): `Collector.Line(file, number, text, commit)` / `Text` /
  `Binary`, `Scan(file, text)`; a `Finding{file, line, rule, excerpt,
  commit}` whose excerpt is the line around the secret, 40 bytes either
  side, with **every** secret in that window masked (`mask`: the kind's
  prefix, `••••••••`, the last four bytes of one of 32 or more; a
  secret the window would cut is taken in whole), control characters
  blanked — the secret itself never leaves the server. Rules (`Rules`,
  `rules.go`; the page names each one, `TestThePageNamesEveryRule`):
  private key headers (PEM, OpenSSH, PGP: the header, between `-----BEGIN`
  and `PRIVATE KEY-----` only capitals and spaces, and the body a key kept
  on one line carries after it — a service account's JSON, an environment
  variable — masked whole with no last bytes, `keyBodyEnd`: the forty bytes
  after the header held most of an EC key's secret),
  AWS access key ids (AKIA/ASIA/ABIA/ACCA + 16), GitHub classic
  (ghp_/gho_/ghu_/ghs_/ghr_ + 36) and fine-grained (`github_pat_`),
  GitLab (glpat- and the other gl…- kinds), Slack tokens (xox?-, xapp-,
  a digit in the body) and incoming webhooks (`hooks.slack.com/services/
  …`), Stripe live keys (sk_live_/rk_live_; a publishable or test key is
  none), Anthropic (sk-ant-) and OpenAI (sk-proj-, sk-svcacct-,
  sk-admin-, and any sk-…T3BlbkFJ…, sk-None- among them) keys, Google API
  keys (AIza + 35), Telegram bot tokens (8–10 digits:35), npm tokens (npm_
  + 36), Hugging Face (hf_ + 34, both cases), Groq (gsk_ + 52), xAI (xai-
  + 80), OpenRouter (sk-or-v1- + 64 hex), SendGrid (SG.22.43) and Vault
  (hvs./hvb./hvr. + 90, `dotted`), DigitalOcean (dop_/doo_/dor_v1_ + 64
  hex), Docker Hub (dckr_pat_/dckr_oat_), PyPI (pypi-AgEIcHlwaS5vcmc…),
  Google OAuth client secrets (GOCSPX- + 28), Shopify (shpat_ and its
  kinds + 32 hex), Linear (lin_api_ + 40), Atlassian (ATATT3…) and age
  (AGE-SECRET-KEY-1 + 58) keys, JWTs
  (eyJ….eyJ….signature), an `Authorization: Bearer <random>` or `Basic
  <base64 of user:password>` (`auth-header`), **a password in an address**
  (`url-password`, `address.go`: scheme://user:password@host, a
  database's, a queue's, a cache's — never one under 8 bytes, a
  placeholder or a reference, one made of the user's name ("admin123"),
  one of a single kind of byte (a word), or one for localhost, 127.*,
  [::1] or 0.0.0.0; a token of a known shape there is said by its own
  rule), and **a value assigned to
  a secret's name** (`assigned`, `values.go`): a name whose last word is
  password, passwd, passphrase, secret, token or credential(s), or whose
  last two words make apikey, accesskey, secretkey, privatekey and the
  like (`nameWords` cuts at `_ - .` and case changes: "dbPassword",
  "AWS_SECRET_ACCESS_KEY", "x-api-key"; never a bare key, a public one,
  or past 64 bytes), then `=`, `:=`, `=>` or a colon (never `==`, `::`),
  quoted or bare (a bare value stops at blanks, quotes, brackets, `=`
  and `:`, so no read overlaps the next; one followed by `(` is a call),
  and the value 16–1024 bytes of letters and digits with no blank and an
  entropy of 3.5 bits a byte (3.0 for hex) — never a reference (`$`, `%`,
  a path, `://`, `scheme:`, a dotted name — though not one with a part of
  20 bytes or more whose digits run in two places or more, `randomPart`:
  a Discord bot's token), a SCREAMING_SNAKE name, or a
  value naming itself (secret, token, password, value). **Allowances**
  (`placeholder`, applied to every rule's body): xxxx, ****, changeme,
  replace_me, placeholder, example (so AWS's documented key), dummy,
  sample, your, fake, mock, test, redacted, `<…>`, `{{`, `${`, one
  character throughout, six in a row (123456, abcdef); a line carrying
  `gitleaks:allow`, `pragma: allowlist secret` or `remuda:allow-secret`
  is let through — **a test fixture is not skipped by its path**: a real
  token pasted into a test is pushed all the same, so the repository's
  own fixtures are kept quiet by those markers and those words. Caps:
  `MaxPerLine` 4, `MaxPerFile` 20, `MaxFindings` 100, the rest counted;
  a secret a commit adds that the work already showed in the file is
  said once. **Linear in the input**: one walk over a line's words
  (`tokens`), each tried by prefix, a JWT's, a dotted token's and a
  Telegram token's parts read at most three times, a value read bounded
  and never overlapping the next one's (an address's user and password
  stop at the next scheme's `/`), `strings.Index` loops for the headers
  and webhooks, a key's body stepped over once —
  no regexp; `TestALineIsReadInTimeLinearInItsLength` feeds 2 MB lines
  built to make a scan that restarts at every position quadratic.
