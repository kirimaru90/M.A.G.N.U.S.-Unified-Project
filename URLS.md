# Magnus — Navigation URLs

Quick reference for reaching each app locally and in production.

All apps are served through a **shared Caddy edge proxy** (see [`deploy/README.md`](deploy/README.md)).
Hostnames are wildcard `nip.io` names, so `<anything>.<IP>.nip.io` resolves straight to that IP
with no DNS or `/etc/hosts` setup. The only per-environment difference is `BASE_HOST`.

Each frontend calls the API at the relative path **`/api`** on its own origin (same-origin, no CORS).

## Local — `BASE_HOST=127.0.0.1.nip.io`

| App      | URL                                  |
|----------|--------------------------------------|
| CMS      | https://cms.127.0.0.1.nip.io/        |
| Terminal | https://terminal.127.0.0.1.nip.io/   |
| Pip-Boy  | https://pipboy.127.0.0.1.nip.io/     |
| API      | `/api` on any hostname above (e.g. https://cms.127.0.0.1.nip.io/api) |
| MongoDB  | `mongodb://localhost:27017` (loopback only) |

> Local TLS uses Caddy's internal CA (`local_certs`), so browsers show
> `ERR_CERT_AUTHORITY_INVALID` until you trust its root CA. Either type `thisisunsafe`
> on the Chrome warning page, or import the root:
> `docker cp edge-caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-local-root.crt`
> then add it to your trusted roots.

## Remote — `BASE_HOST=158.180.46.246.nip.io`

Host: Oracle Cloud (OCI) · Public IP `158.180.46.246` · TLS via Let's Encrypt.

| App      | URL                                       |
|----------|-------------------------------------------|
| CMS      | https://cms.158.180.46.246.nip.io/        |
| Terminal | https://terminal.158.180.46.246.nip.io/   |
| Pip-Boy  | https://pipboy.158.180.46.246.nip.io/     |
| API      | `/api` on any hostname above              |
| MongoDB  | `127.0.0.1:27017` on the host — reach via SSH tunnel: `ssh -L 27017:127.0.0.1:27017 ubuntu@158.180.46.246`, then connect to `mongodb://localhost:27017` |

## Local dev — editing the Pip-Boy or Terminal PWA

Pip-Boy **and Terminal** are now **image-built** (their service-worker cache version is
stamped from the deployed commit at build time), so source edits no longer appear from a
bare volume mount. For local iteration, either:

- **Rebuild on demand:** `docker compose up -d --build pip-boy` (or `frontend` for the
  terminal), or
- **Re-mount for live editing:** `cp docker-compose.override.yml.example docker-compose.override.yml`
  then `docker compose up -d` — the override mounts `./apps/pip-boy` and `./apps/terminal`
  over their images (the git-ignored override never reaches the server, so production stays
  stamped).

## Terminal deep links

The emulator opens a campaign or a terminal straight from a URL on its root, which is what
the CMS and Pip-Boy QR codes encode:

| URL | Opens |
|-----|-------|
| `https://terminal.<BASE_HOST>/?c=<campaignId>` | that campaign's terminal list |
| `…/?c=<campaignId>&t=<terminalId>` | the terminal (public, or a hidden one the user has unlocked) |
| `…/?c=<campaignId>&personal=<characterId>` | the character's personal sheet (owner or admin) |
| `…/?c=<campaignId>&h=<hiddenId>` | a hidden terminal by its hidden id, unlocking it |

With several targets the priority is `t` > `personal` > `h`. Targets without `c` are ignored,
and a campaign the user cannot see falls back to campaign selection. The emulator strips the
query once it has routed, so a reload does not reopen the target. Deep links also boot offline
from the cached shell.

When the Pip-Boy opens a terminal it appends `#handoff=<code>`: a single-use login code valid
for 60 seconds (`POST /auth/handoff`), redeemed and stripped by the emulator on arrival. Tokens
never appear in a URL. The Pip-Boy derives the emulator's origin by swapping its `pipboy.`
label for `terminal.`, and the CMS swaps `cms.` (override: `window.PIPBOY_TERMINAL_ORIGIN` in
the Pip-Boy, `environment.terminalOrigin` in the CMS).

## Routing

Host → container mapping is defined in [`deploy/magnus.caddy`](deploy/magnus.caddy):

- `/`      → the app's static container (`magnus-cms` / `magnus-terminal` / `magnus-pipboy`)
- `/api/*` → `magnus-api:3000` (the `/api` prefix is stripped before forwarding)

## Related docs

- [`deploy/README.md`](deploy/README.md) — deploy topology & `BASE_HOST` switch
- [`deploy/edge-proxy-host-runbook.md`](deploy/edge-proxy-host-runbook.md) — one-time host proxy setup
- [`deploy/magnus.caddy`](deploy/magnus.caddy) — the routing snippet
