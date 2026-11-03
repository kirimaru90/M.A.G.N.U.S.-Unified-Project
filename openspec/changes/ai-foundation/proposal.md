## Why

M.A.G.N.U.S. is going to gain AI features: a Master assistant first, then personalities in meta, then personalities in game. All of them need the same base, and paying for it is the main constraint: the game master wants to choose between a paid API and a local model running on a home GPU that is not on the production server and is not always on. Without shared controls, each feature would reinvent its provider handling, and a player's device could spend real money with no limit and no visibility.

## What Changes

- **API, profiles**: a new `ai` module with a global registry of LLM profiles (`anthropic` or `openai-compat`, the latter covering Unsloth/`llama-server`, Ollama, LM Studio and paid compatible services). Each profile holds a base URL, model, context size, per-million-token prices, maximum concurrency and an API key that is encrypted at rest and write-only.
- **API, campaign isolation**: a profile serves a campaign only after an explicit link. A new campaign has no profiles and its AI is unavailable. Task assignments (`assistant`, `chronicler`, `personality_meta`, `personality_ingame`, `guardian`, `public_lore`), limits and budget are per campaign, and a change to an assignment applies to the next request with no restart.
- **API, gateway**: one internal service through which every later AI feature generates text. It reports availability (`available`, `starting`, `unreachable`, `auth_error`, `disabled`, `unassigned`, `budget_exhausted`), checks limits and budget, refuses a prompt that would not fit the context instead of letting it be truncated, queues requests per profile, and **never falls back to another profile on its own**.
- **API, usage**: a ledger with one event per attempt (tokens, estimated cost, latency, outcome, task, user), never storing prompt or response text; aggregated usage endpoints; per-user request and token limits; a monthly budget per campaign and an optional monthly cap per profile.
- **API, verification**: a connection test per profile that spends no tokens, and a trial generation per campaign that exercises the whole gateway.
- **CMS**: one admin-only **IA** page with usage, profiles, campaign links and assignments, limits and budget, connection test and trial generation.
- **Deploy**: a new `AI_SECRETS_KEY` secret, and a runbook for reaching the home GPU from the server over Tailscale.
- **Out of scope**: every end-user AI feature. The design records the roadmap and the decisions already taken for later phases.

No existing endpoint changes shape. Nothing is **BREAKING**.

## Capabilities

### New Capabilities
- `api-ai-profiles`: the global profile registry, API key encryption, the connection test, campaign links and task assignments.
- `api-ai-gateway`: the generation path: provider adapters, availability, pre-flight context check, per-profile queue, no automatic fallback, trial generation.
- `api-ai-usage`: the usage ledger, aggregated reports, per-user limits, campaign budget and profile cap.
- `cms-ai-settings`: the CMS IA page and its API service.

### Modified Capabilities
- `api-campaigns`: deleting a campaign also removes its AI configuration, while its usage events are kept.

## Impact

- **API**: new `apps/api/api/src/ai/` (schemas, DTOs, crypto helper, adapters, gateway, usage, controllers, module), `app.module.ts`, `config/configuration.ts`, `campaigns.service.ts` (delete cascade), regenerated `apps/packages/api-spec/openapi.json`, new `test/ai.e2e-spec.ts`.
- **CMS**: new `src/app/core/ai/` and `src/app/features/ai/`, `app.routes.ts`, `layout/sidebar.ts`, regenerated `openapi-types.ts`.
- **Data**: three new collections, `ai_profiles`, `ai_campaign_configs` and `ai_usage_events`. No migration: a campaign without a config behaves as a campaign with no AI.
- **Dependencies**: none. The AI SDK packages are ESM-only and do not load under Jest, so the adapters use `fetch` (see design D4).
- **Deploy**: `AI_SECRETS_KEY` in the root `.env` and `docker-compose.yml`; new `deploy/ai-local-gpu-runbook.md`. Without the key the API still starts, and only saving or using an API key fails.
- **Emulator and Pip-Boy**: untouched in this change.

## Testing

- **API unit** (`src/ai/**/*.spec.ts`):
  - Crypto helper: round trip, tampered ciphertext rejected, missing key.
  - Pure limit and budget decisions: per-user request window, daily tokens, admin exemption, reservation of in-flight spend, zero budget blocking paid profiles only, free local profiles ignoring budget.
  - Cost calculation, including cached tokens and missing usage (estimated).
  - Context pre-flight estimate.
  - Availability mapping from probe outcomes (200, 503, 401/403, network error, timeout) and probe caching.
  - Per-profile queue: concurrency, FIFO order, full queue, one pending request per user.
  - Gateway check order, the absence of fallback, and ledger writes for each outcome, with a fake adapter.
- **API e2e** (`test/ai.e2e-spec.ts`, mongodb-memory-server, plus a local stub HTTP server speaking the OpenAI-compatible protocol, no external services):
  - Profile CRUD, the key never returned, admin-only guards (401/403), deletion blocked while linked (409).
  - Campaign links and assignments, assignment to an unlinked profile rejected, unlink removing assignments, one campaign never using another's profile.
  - Connection test against the stub: reachable, model missing, 401, 503, unreachable.
  - Trial generation end to end: success, ledger event, usage report, assignment switched between two requests, limit and budget rejections, context rejection, no fallback when the assigned profile is down.
  - Campaign deletion removing the config and keeping the events.
- **CMS unit** (Vitest): `AiApiService` URLs and bodies; the page's four sections, including the key field's write-only behaviour (`configurato` indicator, keep, replace, clear), availability display, link and assignment controls, limits validation, trial result and error rendering; the sidebar entry and route guard for admins only.
- **Not automatable**: the Tailscale link between the server's container and the home GPU depends on external machines. The runbook describes it, and the profile's connection test in the CMS is the verification, run by hand once.
