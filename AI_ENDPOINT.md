# AI index endpoint (`/ai`) — x402 monetization

This wiki keeps **all human-facing HTML and static files public and unchanged**. The only paid
surface is one machine-friendly endpoint, `GET /ai`, which returns the whole wiki as a single
machine-readable JSON document behind an [x402](https://www.x402.org) micropayment
(HTTP 402 → `PAYMENT-SIGNATURE` retry → 200 with a `PAYMENT-RESPONSE` receipt).

**This is paid AI/API convenience, not exclusive content.** The site, its HTML, the public search
index (`/static/contentIndex.json`), the sitemap/RSS, and this open-source repository all remain
public. What /ai charges for is the convenience of a complete, structured index (title, URL,
description, tags, date and **full cleaned markdown per page**) in one request, so an AI agent
does not have to scrape the HTML or hunt for sources.

## Architecture

Quartz (SSG, `npx quartz build` → `public/`) is deployed on Cloudflare Pages. The integration is
the smallest coherent one for that stack — **Pages Functions**, with no change to the build
command or output directory:

```
content/*.md
   │  npx quartz build  (quartz.config.ts emitters)
   ▼
quartz/plugins/emitters/aiBundle.ts  ──writes──▶  ai-data.generated.ts  (gitignored, repo root)
   │                                                     │
   ▼                                                     ▼
public/ (static HTML, unchanged)          functions/ai.ts  (Pages Function, route GET /ai)
                                                     │  x402: @x402/core + @x402/evm
                                                     ▼
                                              x402 facilitator (env-configured)
```

- `functions/ai.ts` is the only route file in `functions/` — Cloudflare Pages routes `GET /ai` to
  it; every other path keeps falling through to static assets exactly as before.
- The build-time emitter generates the JSON bundle as a module the function imports, so no page
  content ever exists as a publicly fetchable static asset beyond the normal HTML pages.
- Pricing/verification/settlement use the official `@x402/core` + `@x402/evm` packages (v2
  protocol, x402Version 2); no payment cryptography is implemented here. The endpoint delegates
  `verify`/`settle` to the configured facilitator over HTTPS.

## Endpoint contract

| Step                                       | Response                                                                                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /ai` without payment                  | `402` + `PAYMENT-REQUIRED` header (base64 JSON: `x402Version: 2`, `resource`, `accepts[]` with scheme/network/amount/asset/payTo) + `{ "error": "Payment required" }` body, `Cache-Control: no-store` |
| Retry with `PAYMENT-SIGNATURE` header      | payment is **verified** by the facilitator, the JSON body is built, then the payment is **settled** by the facilitator                                                                                |
| Verified + settled                         | `200` + the index JSON body + `PAYMENT-RESPONSE` header (base64 settlement receipt: `success`, `payer`, `transaction`, `network`), `Cache-Control: private, no-store`                                 |
| Invalid/unverifiable payment               | `402` (+ error in `PAYMENT-REQUIRED`), no body content                                                                                                                                                |
| Settlement rejected (e.g. `invalid_nonce`) | `402` + `PAYMENT-RESPONSE` failure receipt, no body content                                                                                                                                           |
| Facilitator unreachable / internal error   | `503` or `502` JSON error, **no content** (fail closed)                                                                                                                                               |
| Bindings missing/invalid                   | `404` `{ "error": "The AI index is not configured on this deployment." }` (feature disabled)                                                                                                          |

The index body shape (`schema: wiki-ai-index@1`):

```json
{
  "schema": "wiki-ai-index@1",
  "generatedAt": "2026-12-06T09:00:00.000Z",
  "site": { "title": "…", "baseUrl": "…" },
  "pageCount": 18,
  "pages": [
    {
      "title": "…",
      "path": "vole/Quicksilver",
      "url": "https://…/vole/Quicksilver",
      "description": "…",
      "tags": ["…"],
      "date": "2026-…",
      "markdown": "…full page markdown…"
    }
  ]
}
```

`markdown` is the page's raw markdown with YAML frontmatter stripped. The bundle is a deploy-time
snapshot: it is regenerated by every Quartz build and only changes when the site is redeployed.

## Guarantees, ordering and limitations

- **Fail closed by construction.** Content is returned only after both facilitator `verify` and
  `settle` succeeded. The response body is fully built (and its JSON parsed) _before_ settlement
  is requested, so a content-generation failure can never leave a payer without the payload.
- **Settle-before-deliver.** With the EIP-3009 `exact` scheme, funds only move when settlement is
  executed; a signed authorization that is never settled moves nothing.
- **Idempotency / retries.** Each payment carries a unique nonce. Replaying a `PAYMENT-SIGNATURE`
  whose payment was already settled fails (on-chain nonce reuse is rejected), so a client that
  lost the response must re-run the 402 flow with a **new** payment. It can never be double-charged
  by a retry.
- **Remaining limitation (documented, not hidden):** if the facilitator settles but the HTTP
  response is lost afterwards (network drop between the edge and the client), the payer has paid
  and received nothing; the only durable proof is the on-chain transaction in the receipt. The
  same window exists in upstream x402 middleware (settlement and response are one HTTP round
  trip). A facilitator timeout during settlement is likewise indeterminate. Future mitigation
  would require a durable receipt store keyed by payment nonce to re-issue content for verified
  payments; that is deliberately out of scope here.

## Environment bindings (Cloudflare Pages project variables)

Nothing is hardcoded: wallet, network, price and facilitator are entirely from validated
bindings. If any required binding is missing or malformed, the endpoint is **disabled** (404) and
serves nothing; invalid values are treated exactly like missing ones.

| Binding                       | Required | Validation                                                      | Example (testnet only)                     |
| ----------------------------- | -------- | --------------------------------------------------------------- | ------------------------------------------ |
| `X402_NETWORK`                | yes      | `^eip155:\d+$` (CAIP-2; EVM only)                               | `eip155:84532` (Base Sepolia)              |
| `X402_PAYTO`                  | yes      | `0x` + 40 hex chars                                             | a Base Sepolia wallet address you control  |
| `X402_PRICE`                  | yes      | `$N.NNN` USD string (≤6 decimals)                               | `$0.01`                                    |
| `X402_FACILITATOR_URL`        | yes      | HTTPS URL (plain HTTP only allowed for `127.0.0.1`/`localhost`) | `https://x402.org/facilitator`             |
| `X402_FACILITATOR_ID`         | no       | paired with the key                                             | CDP API key id (production facilitator)    |
| `X402_FACILITATOR_KEY`        | no       | paired with the id                                              | CDP API key **secret** (treat as a secret) |
| `X402_FACILITATOR_TIMEOUT_MS` | no       | 1–60000, default 20000                                          | `20000`                                    |

`X402_PRICE` is converted to the network's default USDC asset by the `@x402/evm` default-asset
table (e.g. `eip155:84532` → USDC `0x036C…F7e`, 6 decimals). If you pass facilitator credentials,
both id and key must be present (a half-configured pair disables the endpoint); they are sent as
basic auth to `verify`/`settle`/`supported` (that is what the CDP facilitator expects).

**Disabling the endpoint entirely** = unset the bindings (or set them invalid) and redeploy.

## Local testing

```bash
npm ci
npm run test:x402     # builds the site (generates ai-data.generated.ts) and runs behavioral tests
npm run check         # build + both tsc configs + prettier
```

`tests/x402.test.ts` covers: disabled/404 paths, the 402 challenge shape, invalid payment
(fail closed), the successful verify+settle flow against a mock facilitator
(`scripts/mock-facilitator.mjs`), settlement failure, unreachable facilitator, and route
isolation (non-`/ai` paths fall through untouched; `functions/` contains only `ai.ts`).

Real local Pages runtime (`workerd`) verification:

```bash
node scripts/mock-facilitator.mjs &                     # local mock facilitator on :9402
npx quartz build                                        # generates ai-data.generated.ts
npx wrangler pages dev public --port 8788 \
  --binding X402_NETWORK=eip155:84532 \
  --binding 'X402_PRICE=$0.01' \
  --binding X402_PAYTO=0x0000000000000000000000000000000000000000 \
  --binding X402_FACILITATOR_URL=http://127.0.0.1:9402
# curl http://127.0.0.1:8788/                → 200 public HTML
# curl http://127.0.0.1:8788/ai              → 402 + PAYMENT-REQUIRED
```

`/` and every other path serve the normal static Quartz output; only `/ai` is gated.

## Deployment (testnet-first) — owner actions

1. **Commit/merge this branch**, then in the Cloudflare Pages project (`wiki-92c`)
   confirm the build is unchanged: build command `npx quartz build`, output `public`. The
   `functions/` directory is detected and bundled automatically by Pages.
2. **Testnet first.** Set the bindings above to _testnet_ values (Base Sepolia,
   `https://x402.org/facilitator`, a test wallet, `$0.01`) and redeploy. No secret is needed —
   the public x402 facilitator handles Base Sepolia for free.
3. **Verify with a real testnet client** (e.g. the x402 TypeScript `wrapFetchWithPayment`
   client from the x402 examples, funded with Base Sepolia USDC from a faucet): the first call
   must return 402, and a paid call must return 200 + receipt. Confirm the receiving test wallet
   actually got the USDC.
4. **Production switch (explicit owner step, values intentionally left blank here):** change
   `X402_NETWORK` to `eip155:8453` (Base mainnet) or another EVM network, set the real
   `X402_PAYTO`, choose a production facilitator (CDP or self-hosted; the public x402.org
   facilitator is explicitly _not_ a default for mainnet EVM) and set
   `X402_FACILITATOR_ID`/`X402_FACILITATOR_KEY`. Redeploy and re-verify with a tiny `$0.001`
   mainnet micro-payment before raising the price.
5. Optional hardening in the Pages project settings:
   - _Fail open / closed_ (Settings → Runtime): either setting is safe for content leakage —
     the endpoint has no static `/ai` asset, so "fail open" merely returns 404 for `/ai`; pick
     **fail closed** for consistency.
   - `_routes.json` (in `public/`) could exclude everything except `/ai` to reduce Functions
     invocations; behavior is already correct without it.

## Notes and boundaries

- `ai-data.generated.ts` is generated at build time and gitignored; never edit or commit it.
- The endpoint supports x402 **v2** clients only (matches the current SDKs and the facilitator
  flow in this branch's libraries).
- No Bazaar/discovery extension, per-page endpoints, or analytics are included — deliberately
  smallest coherent scope.
- Because the site is open source and its HTML is public, treat /ai monetization as convenience
  pricing; the owner may revisit whether additional value (e.g. embeddings-ready formats) should
  be added to justify it.
