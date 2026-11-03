## 1. API: setup and secrets

- [x] 1.1 Add `ai`, `@ai-sdk/anthropic` and `@ai-sdk/openai-compatible` to `apps/api/api`, and prove with a throwaway spec that they load under both the unit and e2e Jest configs; if they do not, fall back to plain `fetch` adapters and record it in `design.md`
- [x] 1.2 Add `ai.secretsKey` to `config/configuration.ts` and pass `AI_SECRETS_KEY` in `docker-compose.yml`; set a test value in `test/setup-env.ts`
- [x] 1.3 Create `src/ai/ai-crypto.ts`: AES-256-GCM encrypt and decrypt, key validation, and a clear error when the key is missing
- [x] 1.4 Unit spec `ai-crypto.spec.ts`: round trip, fresh IV per call, tampered ciphertext rejected, missing or malformed key

## 2. API: profiles, links and assignments

- [x] 2.1 Create `schemas/ai-profile.schema.ts` (fields per `api-ai-profiles`, unique name, `encryptedApiKey` with `select: false`, `toJSON` dropping `_id`/`__v` and any key field)
- [x] 2.2 Create `schemas/ai-campaign-config.schema.ts` (unique `campaignId`, `linkedProfileIds`, `assignments`, limits with defaults) and an `AI_TASKS` constant
- [x] 2.3 Create DTOs for profile create and update, assignments and limits, with `@IsUrl({ protocols: ['http','https'], require_protocol: true, require_tld: false })` on `baseUrl` so Tailscale and local addresses validate
- [x] 2.4 Create `ai-profiles.service.ts`: CRUD, key handling (absent/string/`null`), `hasApiKey` and `apiKeyLast4`, 409 on duplicate name, 409 with campaign names on deleting a linked profile
- [x] 2.5 Unit spec `ai-profiles.service.spec.ts`: key handling matrix, no key material in any returned object, 503 with no secret configured, delete conflict
- [x] 2.6 Create `ai-campaign-config.service.ts`: read with defaults when no document exists, idempotent link and unlink (removing assignments), assignment validation against links and tasks, limits update
- [x] 2.7 Unit spec `ai-campaign-config.service.spec.ts`: defaults, unlink cascade, rejection of unlinked profile and unknown task
- [x] 2.8 Delete a campaign's AI config in `CampaignsService.delete`, keeping usage events; extend `test/campaigns.e2e-spec.ts`

## 3. API: adapters and availability

- [x] 3.1 Create `adapters/llm-adapter.ts` (interface: `generate`, `listModels`), `anthropic.adapter.ts` and `openai-compat.adapter.ts`, with redirects not followed, `timeoutMs` honoured and provider errors reduced to a status and a sanitised reason
- [x] 3.2 Create `adapters/fake-llm.adapter.ts`, reachable only from specs, for scripted success, failure, delay and missing usage
- [x] 3.3 Create `ai-availability.service.ts`: outcome-to-state mapping, 30-second cache, shared concurrent probes, invalidation on connection failure
- [x] 3.4 Unit spec `ai-availability.service.spec.ts`: 200, 503, 401, 403, network error and timeout mapping; cache hit and expiry; deduplication; invalidation

## 4. API: usage, limits and budget

- [x] 4.1 Create `schemas/ai-usage-event.schema.ts` (fields per `api-ai-usage`, indexes on `(campaignId, createdAt)`, `(campaignId, userId, createdAt)` and `(profileId, createdAt)`)
- [x] 4.2 Create pure `ai-cost.ts`: cost in micro-USD including cache tokens, reservation amount, token estimate
- [x] 4.3 Unit spec `ai-cost.spec.ts`: the worked example of the spec, cached tokens not priced twice, zero prices, estimated usage
- [x] 4.4 Create `ai-limits.service.ts`: sliding request window, daily tokens from the ledger, budget and cap with in-memory reservations and their release, admin exemption
- [x] 4.5 Unit spec `ai-limits.service.spec.ts`: every scenario of per-user limits and budget, including zero budget with paid and free profiles, concurrent reservations, the cap across campaigns and release after failure
- [x] 4.6 Create `ai-usage.service.ts`: record events (a write failure is logged and does not fail the request), aggregation by day, profile, task and user with usernames, budget summary, profile month spend
- [x] 4.7 Unit spec `ai-usage.service.spec.ts`: no text in events, group totals matching overall totals, campaign scoping, refused attempts counted with no tokens

## 5. API: gateway and endpoints

- [x] 5.1 Create `ai-queue.ts`: per-profile FIFO with `maxConcurrent` and `maxQueued`, and per-user pending count
- [x] 5.2 Unit spec `ai-queue.spec.ts`: concurrency, order, full queue, pending limit, release on failure
- [x] 5.3 Create `ai-gateway.service.ts`: the check order of `api-ai-gateway`, context pre-flight, output cap, error mapping to HTTP codes and bodies, one usage event per attempt, no fallback
- [x] 5.4 Unit spec `ai-gateway.service.spec.ts` with the fake adapter: each refusal leaves the provider uncalled, stale assignment reported as `unassigned`, down profile never switched to a linked one, running call kept on its profile after a reassignment
- [x] 5.5 Create `ai-profiles.controller.ts` (`/ai/profiles`, `/ai/profiles/:profileId/test`, `/ai/usage/profiles`) and `ai-campaign.controller.ts` (`/campaigns/:campaignId/ai/config…`, `/availability`, `/trial`, `/usage`), with the guards of the specs and Swagger decorators
- [x] 5.6 Create `ai.module.ts`, export `AiGatewayService`, and register the module in `app.module.ts`
- [x] 5.7 Create `test/ai.e2e-spec.ts` with a local stub HTTP server speaking the OpenAI-compatible protocol: profile CRUD and key secrecy, guards (401/403), links and isolation between campaigns, connection test states, availability, trial end to end with its usage event and report, source switched between two trials, limit, budget, context and timeout refusals, no fallback when the assigned profile is down
- [x] 5.8 Regenerate `apps/packages/api-spec/openapi.json` with `scripts/generate-openapi.ts`
- [x] 5.9 Run `npm test`, `npm run test:e2e` and `npm run test:cov` from `apps/api/api`; all green, changed files ≥ 80% line coverage

## 6. CMS: service and page

- [x] 6.1 Run `npm run api:gen` in `apps/cms` to refresh the generated types
- [x] 6.2 Create `core/ai/ai-api.service.ts` and its types, and the Italian labels for tasks, states and refusal codes
- [x] 6.3 Spec `ai-api.service.spec.ts`: URLs, methods and bodies
- [x] 6.4 Create `features/ai/ai-page.ts` with the four sections, add the `/ai` route with `adminGuard` and the admin-only `IA` sidebar entry; extend `sidebar.spec.ts`
- [x] 6.5 Create the **Profili** section and profile dialog with the write-only key field and `Prova connessione`
- [x] 6.6 Spec for **Profili**: `apiKey` absent, replaced and `null` in the PATCH body; no stored key displayed; `baseUrl` required for `openai-compat`; test states; 409 on delete
- [x] 6.7 Create the **Campagna** section: link controls, task selects, availability with a 30-second refresh that stops when the page is left, trial panel
- [x] 6.8 Spec for **Campagna**: select limited to linked profiles, immediate PATCH on change, unlink confirmation, messages for each refusal code, refresh stopped on destroy
- [x] 6.9 Create the **Limiti** section with validation, month spend and the zero-budget warning
- [x] 6.10 Spec for **Limiti**: invalid values send nothing, warning shown only with a paid linked profile
- [x] 6.11 Create the **Consumo** section: period, totals, budget progress, per-day chart with no new dependency, table switchable by profile, task and user, profile caps. Read the `dataviz` skill before writing the chart
- [x] 6.12 Spec for **Consumo**: `groupBy` requests, empty state, budget progress, costs labelled as estimates
- [x] 6.13 Run `npm test` from `apps/cms`; all green, ≥ 70% line coverage

## 7. Deploy and documentation

- [x] 7.1 Write `deploy/ai-local-gpu-runbook.md`: Tailscale on both machines, reaching the GPU from the `magnus-api` container, `unsloth run` or `llama-server` bound to the Tailscale address (flags forwarded by `unsloth run`), API key, matching the server's context size with `contextTokens`, a sidecar if the container cannot reach the network; never expose an unauthenticated server
- [x] 7.2 Document `AI_SECRETS_KEY` in `deploy/README.md` (generation, what happens without it, re-entering keys after losing it)
- [x] 7.3 Add the `ai` module and the CMS page to the root `README.md`
- [ ] 7.4 Manual check, by the master, after deploy: from the CMS, `Prova connessione` against the home GPU, a trial generation, the GPU switched off to see `Non raggiungibile`, and a source switch to a paid profile with a budget
