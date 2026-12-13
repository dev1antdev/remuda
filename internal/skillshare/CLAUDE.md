# internal/skillshare

- `internal/skillshare/` — **skillshare's own web dashboard**, in Settings ›
  skillshare (`features/skillshare/`), after the Herdr panel the person
  wanted. `Status` reads only what writes nothing — `skillshare --version`
  (skipped where `script.SkillsharePending` holds) and whether the config
  file `script.SkillshareLocate` finds is there — then asks `/api/health`
  on `127.0.0.1:7321` through the machine's forward. `Start`, at the
  person's press only, runs `skillshare ui start --global --no-open --host
  127.0.0.1 --port 7321` with every `SKILLSHARE_UI_*` override unset and
  MSYS path conversion off; its stderr is the answer, exit 3 a `*Refused`
  (409). `Open` gives the machine one cockpit listener: the port kept for
  its id for good in the ledger of every cockpit of this user on this
  host (`<user config dir>/remuda-skillshare/ports.json`, shared across
  `REMUDA_STATE_DIR`s since the browser knows no state dir, never under
  one a restore swaps; the first of 7330–7379 that binds, saved before
  serving; a kept port that will not open is an error, never another),
  never idle-closed, `Guard.SignedIn`
  only, with its own 401 whose sign-in link follows the caller.
  `preview.Proxy` forwards it with Host and Origin of `localhost:7321`
  after an alias Origin of any address the person asked at is rewritten;
  every answer carries `frame-ancestors` of the recorded cockpit origins
  and no `Service-Worker-Allowed`. The URL is built on the caller's own
  host (`PerHost`, LoopbackListen) or the tailnet's name, and `cockpit` is
  the remuda page at that address. The probe follows no redirect (only
  the forwarded endpoint's own 200 counts), and a cockpit asked to listen
  on 7330–7379 is refused at startup (`CockpitPortInRange`: the browser
  would keep that origin for the cockpit after a restart). A dashboard
  shares its host with the cockpit (a cookie is kept by host, not by
  port): on the cockpit's own machine a process squatting on 7321 could
  receive the owner's cookie through a page it served, which is inside
  that machine's trust boundary — a same-user process already reads the
  state dir's token; a remote machine's dashboard is reached only through
  the proxy, which strips the cookie. **No stop**:
  the section shows the `skillshare ui stop` to run by hand. Routes `GET
  /api/skillshare/{machine}`, `POST …/start`, `POST …/open`, behind the
  token; agent keys and viewers get 403.
