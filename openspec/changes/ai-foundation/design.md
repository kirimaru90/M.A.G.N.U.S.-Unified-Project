## Context

The stack is NestJS 11 on Fastify with MongoDB, an Angular 21 CMS and two static PWAs. The API runs as a single process on an OCI host. The game master's GPU (12 GB) is on another machine, usually at home, and can be off at any time. The master runs local models with Unsloth, which exposes an authenticated OpenAI-compatible endpoint through `llama-server`.

The master's source document (`Sistema IA della campagna`, v0.1) describes the whole AI system. Discussing it against the codebase changed several of its choices; those that affect later phases are recorded under [Roadmap](#roadmap). This change builds only the base every later phase uses.

Constraints:

- Cost is the reason local models exist, so unnoticed paid usage is the worst failure.
- The API has no rate limiting, job queue, scheduler or SSE today.
- The `admin` role is global: there are no per-campaign masters.
- The CMS accepts non-admin logins, so new routes need explicit admin guards.

## Goals / Non-Goals

**Goals:**

- Switch the LLM source of a campaign's task from the CMS, with no restart, between paid and local.
- Keep profiles from reaching a campaign without an explicit link.
- Show consumption and enforce limits before any end-user feature exists.
- Report an unreachable machine as a clean state that later clients can present in fiction.
- Prove the path end to end with a trial generation.

**Non-Goals:**

- Any end-user AI feature: assistant, snippets, personalities, guardian, public lore, voice.
- Streaming. The gateway returns whole responses; streaming arrives with the assistant, which is its first consumer.
- Chat-session switch and master approval (phase 5).
- Automatic fallback between profiles, key rotation, usage retention policies, per-task limits.

## Decisions

### D1: One `ai` module, with a gateway as the only path to a provider

Later features call `AiGatewayService.generate({ campaignId, task, userId, isAdmin, messages, maxOutputTokens, characterId?, personalityId? })` and never touch an adapter. Limits, budget and ledger cannot be bypassed by a new feature, because no other way to reach a provider exists.

The check order is cheapest and most informative first:

```
config → assignment → profile enabled → availability → per-user limits
       → budget → context pre-flight → queue → provider call → ledger
```

*Alternative:* a separate worker service. Rejected: it adds a second backend on Mongo for no gain while the API is a single process.

### D2: Profiles are global, everything else belongs to the campaign

```
ai_profiles (global, admin)        ai_campaign_configs (one per campaign)
  name, type, baseUrl, model         campaignId (unique)
  contextTokens, maxOutputTokens     linkedProfileIds[]
  maxConcurrent, maxQueued           assignments { task → profileId }
  timeoutMs, isEnabled               limits { requestsPerMinutePerUser,
  prices (USD/Mtok: input, output,            tokensPerDayPerUser,
    cacheRead, cacheWrite)                    maxPendingPerUser,
  monthlyCapUsd (optional)                    monthlyBudgetUsd }
  encryptedApiKey (select: false)
  apiKeyLast4
```

Sharing a key between campaigns takes one explicit link per campaign. The gateway re-checks the link on every request, so a stale assignment can never use an unlinked profile. A missing config document means no links and no assignments, which avoids any migration.

### D3: Assignments are read on every request

There is no in-memory copy of assignments, so a CMS change is the switch. A request already running finishes on the profile it started with. The cost is one indexed read per generation, negligible next to an LLM call.

### D4: One `openai-compat` type covers every non-Anthropic source

Unsloth/`llama-server`, Ollama, LM Studio and paid compatible services differ only by URL, key and model. How the server reaches a machine (Tailscale or a tunnel with authentication) stays outside the application: it only sees a URL.

*Alternatives:* a type per product, which only multiplies configuration; an outbound worker on the GPU machine that pulls jobs, which avoids networking setup but adds a component to build and keep running.

Adapters use plain `fetch` behind a small `LlmAdapter` interface (`generate`, `listModels`). Redirects are not followed, so a key is never forwarded to another host.

The plan was the Vercel AI SDK, since streaming and tool calls will be needed later, but the first task disproved it: `ai` 7, `@ai-sdk/anthropic` 4 and `@ai-sdk/openai-compatible` 3 are ESM-only and fail to load under both Jest configs (`Cannot use import statement outside a module`). As planned for that case, the adapters fall back to `fetch`, and no new dependency is added. The interface keeps the SDK replaceable if phase 2 wants it for streaming.

Each adapter normalises usage so that `inputTokens` excludes cached tokens: OpenAI-compatible `prompt_tokens` includes them and Anthropic `input_tokens` does not. Without this, cached tokens would be priced twice.

### D5: Availability comes from a free probe

The probe calls the models endpoint, which spends no tokens:

| Probe outcome | State |
|---|---|
| 200 | `available` |
| 503 (`llama-server` loading a model) | `starting` |
| 401 / 403 | `auth_error` |
| network error or timeout | `unreachable` |

Configuration states come first: `unassigned` and `disabled` need no probe, and `budget_exhausted` is computed from the ledger. Results are cached for 30 seconds per profile and concurrent probes are deduplicated. A connection failure during generation invalidates the cache immediately.

### D6: No automatic fallback

If the assigned profile is down, the request fails with its state. Falling back would turn a switched-off PC into an invisible bill, which is the exact failure this design exists to prevent. An explicit, opt-in fallback can be added later without changing the contract.

### D7: Refuse rather than truncate

Local servers can drop context silently when a prompt exceeds their window, which here would lose knowledge or the personality without any error. The gateway estimates tokens conservatively (characters divided by 3) plus `maxOutputTokens`, and refuses with HTTP 422 `context_exceeded` above the profile's `contextTokens`. A switch to a smaller model therefore fails visibly. The value must match the server's actual setting; the runbook says so.

### D8: Ledger on completion, with denormalised facts

`ai_usage_events` holds one event per attempt: campaign, profile id and name, model, task, user, optional character and personality, input/output/cache tokens, cost, latency, outcome and whether usage was estimated.

- `characterId` and `personalityId` exist now because history cannot be backfilled.
- The cost is computed from the prices at that moment and stored, so a later price edit does not rewrite history.
- Cost is an integer in USD micro-units, avoiding float drift in sums.
- Prompt and response text are never stored, in the ledger or in logs.
- When a provider returns no usage, tokens are estimated and flagged.

Totals are computed by aggregation over indexes on `(campaignId, createdAt)`, `(campaignId, userId, createdAt)` and `(profileId, createdAt)`. Volume is that of one table of friends, so counters would be premature.

### D9: Limits are in memory, budgets in Mongo with reservations

- **Requests per minute:** an in-memory sliding window. A restart resetting it is harmless.
- **Tokens per day:** aggregated from the ledger.
- **Budget:** ledger spend plus an in-memory reservation for requests in flight (estimated input plus `maxOutputTokens`, at profile prices). Without the reservation, concurrent requests could all pass the check and overshoot.

Periods are UTC calendar days and months.

Defaults fail safe. A new config has `monthlyBudgetUsd: 0`, which blocks profiles with non-zero prices until the master sets a budget, while free local profiles keep working. Local profiles still count tokens, because the GPU is shared.

Admins are exempt from per-user limits so a bad value cannot lock the master out of the page's own trial, but never from budget or cap.

### D10: An in-memory FIFO queue per profile

Players will use their own devices, so requests can overlap while a home GPU serves very few at a time. Each profile has `maxConcurrent` (default 1) and `maxQueued` (default 10); a full queue returns 429 `queue_full`. Pending requests per user are capped at `maxPendingPerUser` (default 1).

A restart drops queued requests, whose callers get a connection error. Durable message status is phase 5's concern and sits above the gateway.

### D11: AES-256-GCM with a key from the environment

`AI_SECRETS_KEY` holds 32 base64 bytes. The ciphertext field uses `select: false`, the same pattern as the character's `background`. Responses expose only `hasApiKey` and `apiKeyLast4` (omitted for keys under 12 characters).

Without the variable the API still starts: saving a key returns 503 and a profile holding a key reports `auth_error`. Provider error text is reduced to a status and a short sanitised reason before reaching logs or responses.

`baseUrl` is free-form, which allows requests to internal addresses, but only admins can set it and they already control the deployment. This is accepted.

### D12: One CMS page, global and campaign sections together

The route `/ai` is guarded by `adminGuard` and appears in the admin part of the sidebar. Profiles do not need a campaign; the other sections use `CurrentCampaignService` and show the usual select-a-campaign empty state.

Charts use light SVG or CSS bars rather than a new dependency. The ask from the master was one page for monitoring and configuration, so it is not split across routes.

### D13: A fake adapter for unit tests, a stub server for e2e

The fake adapter is injected only in unit specs: `fake` is not a selectable profile type. The e2e suite starts a local HTTP stub speaking the OpenAI-compatible protocol, so the real adapter runs with no external service. Output quality is out of scope for the coverage gate; it will be measured separately when features exist.

## Risks / Trade-offs

- **The estimate in D7 is rough** → it is deliberately conservative: a false refusal is visible and fixable, while a truncation is not.
- **Budget can overshoot slightly** when real output differs from the reservation, or when a restart clears reservations → output is capped by `maxOutputTokens`, and the budget also guards the next request.
- **Prices are typed by hand** and can go stale → the UI labels cost as an estimate, and the provider's bill remains authoritative.
- **In-memory limits and queue assume one API process** → true today (`docker-compose.yml` runs one container); scaling out would require moving them.
- **The server's container may not reach the Tailscale network by default** → verified by hand from the runbook; a Tailscale sidecar is the alternative if it does not.
- **Losing `AI_SECRETS_KEY` makes saved keys unreadable** → they can be re-entered from the provider's console; no game data is affected.

## Migration Plan

1. Generate a key (`openssl rand -base64 32`) and add `AI_SECRETS_KEY` to the root `.env` on the server.
2. Deploy as usual with `./deploy.sh`. New collections are created on first use.
3. Create profiles, link them, set assignments and a budget from the CMS.

Rollback: redeploy the previous commit. The new collections are ignored, and can be dropped.

## Roadmap

These phases are out of scope here and need their own changes. The decisions below were taken with the master and should not be reopened without a reason.

| Phase | Change | Content |
|---|---|---|
| 1 | `ai-foundation` | This change |
| 2 | Master assistant | Chat in the CMS over existing data (codex, quests, map, characters) with streaming |
| 3 | Snippets and chronicler | Knowledge units with sources, import, "save as canon", notes → proposals → approval |
| 4 | Personalities in meta | Editor, manual unlocks, "see as…", CMS chat, thoughts; guardian off |
| 5 | Personalities in game | Emulator chat component, per-character history, guardian, signals, session switch, approval |
| 6 | Public lore | Client-agnostic API; where its UI lives is decided later |
| Later | Planning, broadcasts, voice, vector search | As in the source document |

**Reuse existing lore.** No migration to snippets. Retrieval composes sources: public lore uses the existing per-character projections of codex, quests and map; the assistant adds master-only fields and snippets; personalities read only snippets filtered by perspective. Text written by players (codex entries, notes) is untrusted data and never canon.

**Signals, not unlocks.** Campaign variables can be written by clients, since terminal mutations start in the browser, so they cannot be an authority. A personality's filter reads only its explicit list of active unlocks. A variable can only raise a signal:

- Signals appear in a **Segnali** page in the CMS, per campaign, admin only, showing the variable, the terminals that use it and what would be learned, with accept and discard actions.
- A discarded signal does not return unless the master reopens it.
- A signal whose variable becomes false before a decision disappears.
- **An accepted unlock normally locks again when its variable returns false.** Manual unlocks with no variable stay until revoked.
- `automatico` mode exists for low-stakes rules. Protected truths can never use it, and revoking an automatic unlock counts as a discard.
- A server-side evaluator for `when` is needed from phase 5. The personalities' references to variables must join the rename and delete protection that terminals already have.

**In-game chat session.** Per campaign, switched on from the CMS, off by default. It ends after a configurable time (6 hours by default) or when switched off. Availability requires a reachable service, an open session and remaining budget. Messages already accepted are completed when it closes.

**Master validation** can be switched off per campaign, and the answer is then delivered as soon as the guardian passes. **The guardian always stays on.** After two guardian failures the player gets an in-fiction line (`SEGNALE DISTURBATO`) and the discarded text goes to a master-only log. Messages already queued when validation is switched off stay queued, with an "approve all" action.

**Delivery.** In-game answers are never streamed, because guardian and approval need the whole text first: a message moves from pending to released, and the emulator polls. The emulator's service worker must exclude that endpoint from caching. Meta chats in the CMS can stream.

**Emulator integration.** The in-game terminal is a component in a terminal node (`{ "type": "chat", "personality": "magnus" }`), authored in the CMS, rather than a fourth app. Players use their own devices and accounts, so the source document's "one player at a time" is dropped.

**Public lore** has no timeout but has a per-campaign switch, and its own limits and usage line.

**Source document corrections.** `fonte` becomes `fonti: []`, since a fact can arrive through more than one route. The guardian does not run on public lore, where nothing secret is in the context. A relationship's `leve` must be covered by the knowledge rules, or it stays empty. Model fine-tuning may shape a personality's voice but must never contain its knowledge, because knowledge inside the weights bypasses the perspective filter. The radio filter already exists in `scripts/radio-mixdown`.

## Open Questions

- Usage retention: nothing expires for now. Revisit if the collection grows.
- Whether accepted unlocks need a per-rule "permanent" option. The master said they *normally* lock again, which leaves room for exceptions; to be settled in phase 5.
