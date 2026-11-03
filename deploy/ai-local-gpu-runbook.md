# Local GPU runbook

How to let the production API use a model running on a GPU at home, over Tailscale. The
application only ever sees a URL and a key: everything here happens outside it, and the
CMS's `Prova connessione` is the check that it worked.

```
  OCI host                                   home machine (often off)
 ┌───────────────────────┐                  ┌──────────────────────────┐
 │ magnus-api (container)│ ── tailnet ───►  │ llama-server             │
 │ Docker → host routing │   100.x.y.z:8080 │ bound to the Tailscale IP│
 └───────────────────────┘                  │ with --api-key           │
                                            └──────────────────────────┘
```

> **Never expose an unauthenticated model server.** Always set an API key, bind to the
> Tailscale address rather than `0.0.0.0`, and do not forward the port on your router.

## 1. Put both machines on the tailnet

Install Tailscale on the OCI host and on the GPU machine, log both into the same tailnet,
and note the GPU machine's address:

```bash
tailscale ip -4        # on the GPU machine: e.g. 100.64.0.2
```

From the OCI host, confirm it answers: `tailscale ping 100.64.0.2`.

## 2. Start the model server

Generate a key once, and keep it somewhere safe:

```bash
openssl rand -hex 32
```

Then start `llama-server`, bound to the Tailscale address:

```bash
llama-server \
  --model /path/to/model.gguf \
  --host 100.64.0.2 --port 8080 \
  --api-key "$LLM_API_KEY" \
  --ctx-size 16384 \
  --parallel 1
```

`unsloth run` forwards flags to `llama-server`, so the same flags apply there. Check
`unsloth run --help` on your installed version for the exact form.

If the machine has a firewall (Windows Defender Firewall included), allow the port on the
Tailscale interface only.

## 3. Check from inside the API container

The API runs in a container, so test from there, not only from the host. Docker normally
routes outbound traffic through the host's Tailscale interface:

```bash
docker exec magnus-api node -e "
  fetch('http://100.64.0.2:8080/v1/models', {
    headers: { authorization: 'Bearer ' + process.env.LLM_API_KEY },
  }).then(r => console.log(r.status)).catch(e => console.log('FAILED', e.cause?.code))
" 
```

Pass the key with `docker exec -e LLM_API_KEY=... magnus-api ...`.

| Result | Meaning |
|---|---|
| `200` | Ready: go to step 4 |
| `503` | Reachable, and the model is still loading |
| `401` | Reachable, and the key is wrong |
| `FAILED` | The container cannot reach the machine: see [below](#if-the-container-cannot-reach-the-tailnet) |

## 4. Create the profile in the CMS

In **IA → Profili → Nuovo profilo**:

| Field | Value |
|---|---|
| Tipo | `Compatibile OpenAI` |
| URL | `http://100.64.0.2:8080/v1` (with `/v1`) |
| Modello | The id the server lists on `/v1/models` |
| Contesto (token) | **The server's context per slot**, see below |
| Massimo in uscita | Lower than the context, e.g. `1024` |
| Chiamate contemporanee | `1`, matching `--parallel` |
| Prezzi | Leave at `0`: a free profile ignores budgets but still counts tokens |
| Chiave API | The key from step 2 |

Saving a key needs `AI_SECRETS_KEY` on the server: see [`README.md`](./README.md#ai_secrets_key).

Then click **Prova connessione**. Expect `Disponibile`, with no warning about the model.

### Contesto must match the server

The gateway refuses any prompt that would not fit `Contesto`, because a local server can
otherwise drop context silently, which would lose knowledge or a personality with no error.
That protection only works if the number is right:

- `llama-server` divides `--ctx-size` between its `--parallel` slots, so each request gets
  `ctx-size / parallel`. With `--ctx-size 16384 --parallel 2`, enter `8192`.
- Too high, and the server can truncate without warning. Too low only causes visible
  refusals, so when in doubt round down.
- Changing the model or its flags means updating this field.

## 5. Link and assign

In **IA → Campagna**, with the campaign selected: `Collega` the profile, choose it for a
task, then run a **Generazione di prova**. A profile serves a campaign only once linked.

## Day to day

| The CMS shows | Meaning | What to do |
|---|---|---|
| `Disponibile` | Working | Nothing |
| `In avvio` | The server answered 503 while loading the model | Wait |
| `Errore di autenticazione` | The key does not match, or the saved key cannot be read | Replace the key on the profile |
| `Non raggiungibile` | The machine is off, or the tailnet is down | Turn it on |

**There is no fallback.** If the GPU is off, requests for its tasks fail, even when a paid
profile is linked: a switched-off PC must never become an invisible bill. To use a paid
source meanwhile, assign the task to it in the CMS. It applies to the next request.

States are cached for 30 seconds, so `Aggiorna` may take that long after the machine comes
back. `Prova connessione` always checks at once.

## If the container cannot reach the tailnet

If step 3 fails from the container while `tailscale ping` works from the host, run Tailscale
as a sidecar so that the API shares its network. This is a sketch to adapt, and it has not
been exercised against this deployment:

```yaml
services:
  tailscale:
    image: tailscale/tailscale:stable
    hostname: magnus-api
    environment:
      TS_AUTHKEY: ${TS_AUTHKEY}
      TS_STATE_DIR: /var/lib/tailscale
    volumes:
      - tailscale-state:/var/lib/tailscale
    cap_add: [NET_ADMIN]
    devices: [/dev/net/tun]
    networks: [edge, internal]     # moved here from `api`

  api:
    network_mode: service:tailscale
    # remove `networks:` from this service; a container cannot have both
```

`network_mode` and `networks` are mutually exclusive, so the sidecar takes over the API's
networks. Check that the edge proxy still resolves the API afterwards, since its
`magnus-api` name now has to point at the sidecar: run [`smoke.sh`](./smoke.sh).
