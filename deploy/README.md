# Magnus deploy

Magnus is served to the network through a **shared, host-level Caddy edge proxy** that
lives outside this repo (one proxy for many projects). This repo only ships its own routing
snippet, [`magnus.caddy`](./magnus.caddy); the edge proxy imports it. Host-level setup of the
proxy itself is in [`edge-proxy-host-runbook.md`](./edge-proxy-host-runbook.md).

## Topology

```
        internet  :80 / :443
             │
     ┌───────▼───────┐   import /etc/caddy/sites/*.caddy
     │  Caddy (edge) │◄──── deploy/magnus.caddy
     └───────┬───────┘
             │  docker network "edge" (external, shared)
   ┌─────────┼──────────┬───────────────┐
magnus-cms  magnus-terminal  magnus-pipboy  magnus-api
                                              │  network "internal" (private)
                                          magnus-mongo  (127.0.0.1:27017 on host only)
```

No Magnus container publishes an application port. All inbound traffic arrives through the
edge proxy over the external `edge` network. MongoDB binds to loopback only.

## Wiring the snippet into the edge proxy

The edge Caddyfile must contain (once, set up per host):

```caddy
import /etc/caddy/sites/*.caddy
```

Make `magnus.caddy` visible in that directory — symlink (recommended) or copy:

```bash
ln -s /path/to/magnus/deploy/magnus.caddy /opt/edge/sites/magnus.caddy
cd /opt/edge && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

`magnus.caddy` references `{$BASE_HOST}`, so the **edge** container needs `BASE_HOST` set in
its environment too (or hard-code the hostnames in the copied snippet).

## `BASE_HOST` — the only per-environment difference

| Environment | `BASE_HOST`                | Resolves to | TLS                     |
|-------------|----------------------------|-------------|-------------------------|
| Local       | `127.0.0.1.nip.io`         | loopback    | Caddy internal CA / HTTP |
| Remote      | `158.180.46.246.nip.io`    | OCI host    | Let's Encrypt            |

Set it in this repo's root `.env`. The hostnames become `cms.<BASE_HOST>`,
`terminal.<BASE_HOST>`, and `pipboy.<BASE_HOST>`.

## Bringing up Magnus

```bash
docker network create edge      # once, if the edge network does not exist yet
docker compose up -d            # attaches to `edge`, publishes no app ports
```

### Pip-Boy is image-built (cache-version stamping)

The `pip-boy` service builds an image instead of volume-mounting its source, so its
service-worker cache version can be stamped at build time. `start.sh` exports
`BUILD_ID=$(git rev-parse --short HEAD)` before `docker compose up -d --build`, and the
Dockerfile seds that into `sw.js`'s `pipboy-__BUILD_ID__` placeholder — so every code
deploy produces a byte-different `sw.js` and installed clients self-heal on next launch.

For **local** editing (no stamping needed), rebuild on demand with
`docker compose up -d --build pip-boy`, or copy `docker-compose.override.yml.example` to
`docker-compose.override.yml` (git-ignored) to re-mount the source for live edits.

### CARTO basemap key (Pip-Boy and CMS maps)

CARTO watermarks every keyless basemap tile ("API KEY REQUIRED"). Get a free key at
<https://carto.com/basemaps/apikey>, **lock it to this deployment's domains** in CARTO's
key settings (the key ships to every browser, so the lock is its only protection), and
set it in the root `.env`:

```bash
CARTO_BASEMAP_KEY=your-key
```

`docker-compose.yml` passes it as a build arg to `pip-boy` and `cms`, whose Dockerfiles
sed it into the source — rebuild both images after setting or rotating it. Unset, the maps
still load but show CARTO's watermark. A live-edit override mounts unstamped source, so
local maps are watermarked unless you rebuild the image.

The key binds the app to the CARTO Basemaps Terms: the credit "© OpenStreetMap
contributors, © CARTO" must stay visible on the map. That is why the Pip-Boy's
`ATTRIBUTION_COLLAPSE_MS` (in `apps/pip-boy/src/tabs/basemap.js`) defaults to `null`
(permanent); `5000` restores the old five-second fade, which CARTO's terms do not allow.

### `AI_SECRETS_KEY`

Encrypts LLM API keys at rest (AES-256-GCM). Generate 32 random bytes and set them in the
root `.env`, then recreate the API container:

```bash
openssl rand -base64 32        # AI_SECRETS_KEY=<the output>
docker compose up -d api
```

- **Without it**, or with a malformed value, the API still starts and everything else works.
  Saving a profile with an API key answers 503 and stores nothing, and a profile already
  holding a key reports `Errore di autenticazione`. Profiles with no key are unaffected.
- **If you lose or change it**, the saved keys become unreadable, and those profiles report
  `Errore di autenticazione`. No game data is affected. Re-enter each key with `Sostituisci`
  in **IA → Profili**, using the provider's console for a paid key.
- Keep it out of the repo, like `JWT_SECRET`.

To use a model on a machine at home, see
[`ai-local-gpu-runbook.md`](./ai-local-gpu-runbook.md).

Then verify each hostname serves its app and `/api/*` reaches the API with no CORS error.
The [`smoke.sh`](./smoke.sh) script automates that check:

```bash
BASE_HOST=127.0.0.1.nip.io ./deploy/smoke.sh       # local (internal-CA TLS)
BASE_HOST=158.180.46.246.nip.io ./deploy/smoke.sh  # remote (Let's Encrypt)
```

For a **local** edge proxy, run any Caddy container on the `edge` network that imports
`deploy/magnus.caddy` with `BASE_HOST` set. A minimal global block issuing self-signed
certs (`{ local_certs }`) lets the exact production snippet run unchanged over HTTPS; the
production edge uses automatic Let's Encrypt instead.

## MongoDB debugging — SSH tunnel (never open 27017)

MongoDB binds `127.0.0.1:27017` on the host, so it is reachable from the host itself but not
from the internet. The OCI firewall does **not** open 27017.

- **Local:** connect a client directly to `mongodb://localhost:27017`.
- **Remote:** open a tunnel, then point the client at your local loopback:

  ```bash
  ssh -L 27017:127.0.0.1:27017 opc@158.180.46.246
  # leave the session open, then connect Compass / mongosh to:
  mongodb://localhost:27017
  ```

  The traffic rides the encrypted SSH connection — no firewall change, no public exposure.

## ⚠️ BREAKING change

Direct `http://localhost:<port>` access is **gone**. Services no longer publish host ports
(previously `3000`, `4280`, `8080`, `8081`). Reach the apps through the nip.io hostnames via
the edge proxy instead:

| Old (removed)            | New                                     |
|--------------------------|-----------------------------------------|
| `http://localhost:4280`  | `https://cms.<BASE_HOST>/`              |
| `http://localhost:8080`  | `https://terminal.<BASE_HOST>/`         |
| `http://localhost:8081`  | `https://pipboy.<BASE_HOST>/`           |
| `http://localhost:3000`  | `/api` on any of the above hostnames    |
| `localhost:27017` (open) | `127.0.0.1:27017` (loopback / SSH tunnel) |

Frontends now call the API at the relative path `/api` (same origin), so no absolute API
origin is baked into any bundle.
