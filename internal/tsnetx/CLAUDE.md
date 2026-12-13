# internal/tsnetx

- `internal/tsnetx` — `-tailscale` joins the tailnet as a tsnet node
  (userspace, no tailscaled) named `-tailscale-hostname`, serves the same
  handler over HTTPS on :443 with the tailnet's certificate (:80
  redirects), state under `<state dir>/tailscale/`. The status
  (needs_login with the URL, running with the URL, error) rides on the
  roster as `tailscale`; the App shows a login toast. `TS_AUTHKEY` skips
  the login. The loopback listener stays.
