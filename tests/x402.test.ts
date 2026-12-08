// Focused behavioral tests for the x402-gated AI index Pages Function.
// Run with: npm run test:x402  (builds the site first, which generates ai-data.generated.ts)

import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { startMockFacilitator } from "../scripts/mock-facilitator.mjs"
import { ROUTE_PATH, handleAIDataRequest, loadX402Config, type X402Env } from "../functions/ai"

const SITE_ORIGIN = "https://wiki.test"
const PAYTO = "0x1234567890AbcdEF1234567890aBcdef12345678"

function fullEnv(url: string, overrides: Partial<X402Env> = {}): X402Env {
  return {
    X402_NETWORK: "eip155:84532",
    X402_PAYTO: PAYTO,
    X402_PRICE: "$0.01",
    X402_FACILITATOR_URL: url,
    ...overrides,
  }
}

async function request(
  pathname: string,
  init: RequestInit & { env?: X402Env; next?: () => Promise<Response> } = {},
): Promise<Response> {
  const { env, next, ...reqInit } = init
  const url = `${SITE_ORIGIN}${pathname}`
  const headers = new Headers(reqInit.headers)
  if (!headers.has("accept")) headers.set("accept", "application/json")
  const request = new Request(url, { ...reqInit, headers })
  return handleAIDataRequest(
    request,
    env ?? (fullEnv("http://127.0.0.1:1") as X402Env),
    next ?? (async () => new Response("static fallback", { status: 200 })),
  )
}

function decodePaymentRequired(response: Response): Record<string, any> {
  const header = response.headers.get("PAYMENT-REQUIRED")
  assert.ok(header, "expected PAYMENT-REQUIRED header")
  return JSON.parse(Buffer.from(header, "base64").toString("utf8"))
}

function makePaymentHeader(paymentRequired: Record<string, any>): string {
  const payload = {
    x402Version: 2,
    scheme: paymentRequired.accepts[0].scheme,
    network: paymentRequired.accepts[0].network,
    resource: paymentRequired.resource.url,
    nonce: "0x" + "6f".repeat(32),
    accepted: paymentRequired.accepts[0],
    authorization: {
      from: "0x1111111111111111111111111111111111111111",
      to: PAYTO,
      value: paymentRequired.accepts[0].amount,
      validAfter: "0",
      validBefore: "4102444800",
      nonce: "0x" + "7d".repeat(32),
      signature: "0x" + "ab".repeat(65),
    },
  }
  return Buffer.from(JSON.stringify(payload)).toString("base64")
}

let tests = 0
async function test(name: string, fn: () => Promise<void> | void) {
  await fn()
  tests++
  console.log(`ok - ${name}`)
}

// ---------------------------------------------------------------------------
// configuration / disabled state
// ---------------------------------------------------------------------------

await test("missing config disables the endpoint with 404 and no content", async () => {
  for (const env of [
    {},
    fullEnv("http://127.0.0.1:1", { X402_PAYTO: undefined }),
    fullEnv("http://127.0.0.1:1", { X402_FACILITATOR_URL: undefined }),
  ]) {
    const response = await request("/ai", { env: env as X402Env })
    assert.equal(response.status, 404)
    const body = await response.text()
    assert.ok(!body.includes("pages"), "disabled endpoint must not leak content")
  }
})

await test("invalid config values disable the endpoint with 404", async () => {
  const cases: X402Env[] = [
    fullEnv("http://127.0.0.1:1", { X402_NETWORK: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" }),
    fullEnv("http://127.0.0.1:1", { X402_PAYTO: "not-an-address" }),
    fullEnv("http://127.0.0.1:1", { X402_PRICE: "0.01" }),
    fullEnv("http://attacker.example"),
    fullEnv("http://127.0.0.1:1", { X402_FACILITATOR_ID: "id-only" }),
    fullEnv("http://127.0.0.1:1", { X402_FACILITATOR_TIMEOUT_MS: "-5" }),
  ]
  for (const env of cases) {
    assert.equal(loadX402Config(env), null, `config must be rejected: ${JSON.stringify(env)}`)
    const response = await request("/ai", { env })
    assert.equal(response.status, 404)
  }
})

await test("valid config parses completely", () => {
  const cfg = loadX402Config(
    fullEnv("https://facilitator.example", {
      X402_FACILITATOR_ID: "my-id",
      X402_FACILITATOR_KEY: "my-secret",
      X402_FACILITATOR_TIMEOUT_MS: "45000",
    }),
  )
  assert.ok(cfg)
  assert.deepEqual(
    { ...cfg, authHeader: cfg.authHeader?.startsWith("Basic ") },
    {
      network: "eip155:84532",
      payTo: PAYTO,
      price: "$0.01",
      facilitatorUrl: "https://facilitator.example",
      authHeader: true,
      timeoutMs: 45000,
    },
  )
})

// ---------------------------------------------------------------------------
// route isolation (public HTML and static files unaffected)
// ---------------------------------------------------------------------------

await test("non-/ai paths fall through untouched and public HTML stays public", async () => {
  const htmlPage = new Response("<html><body>public wiki page</body></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  })
  const forRoot = await request("/", { env: {} as X402Env, next: async () => htmlPage })
  assert.equal(forRoot, htmlPage, "the handler must pass non-/ai paths straight through")

  const forAsset = await request("/static/contentIndex.json", {
    env: {} as X402Env,
    next: async () => new Response("{}", { status: 200 }),
  })
  assert.equal(forAsset.status, 200, "static assets keep their normal behavior")

  const forPost = await request("/ai", {
    env: {} as X402Env,
    method: "POST",
    next: async () => new Response("fallthrough", { status: 200 }),
  })
  assert.equal(forPost.status, 200, "non-GET methods are not gated by this handler")
})

await test("only the /ai route file exists in functions/ (no accidental catch-all routes)", () => {
  const functionsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../functions")
  const candidateRoutes = fs
    .readdirSync(functionsDir)
    .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f))
    .filter((f) => !f.startsWith("_") && !f.endsWith(".generated.ts"))
  assert.deepEqual(candidateRoutes.sort(), ["ai.ts"])
})

// ---------------------------------------------------------------------------
// x402 flows against the mock facilitator
// ---------------------------------------------------------------------------

await test("unpriced request receives a standards-compliant 402 challenge", async () => {
  const facilitator = await startMockFacilitator()
  try {
    const response = await request("/ai", { env: fullEnv(facilitator.url) })
    assert.equal(response.status, 402)
    assert.equal(response.headers.get("cache-control"), "no-store")
    const required = decodePaymentRequired(response)
    assert.equal(required.x402Version, 2)
    assert.equal(required.accepts[0].scheme, "exact")
    assert.equal(required.accepts[0].network, "eip155:84532")
    assert.equal(required.accepts[0].amount, "10000") // $0.01 in USDC atomic units
    assert.equal(required.accepts[0].payTo, PAYTO)
    const body = await response.json()
    assert.match(body.error, /payment required/i)
    assert.ok(!JSON.stringify(body).includes("pages"))
  } finally {
    await facilitator.close()
  }
})

await test("invalid payment is rejected with 402 and no content (fail closed)", async () => {
  const facilitator = await startMockFacilitator({
    verify: () => [
      200,
      { isValid: false, payer: null, invalidReason: "payment_signature_invalid" },
    ],
  })
  try {
    const challenge = await request("/ai", { env: fullEnv(facilitator.url) })
    const response = await request("/ai", {
      env: fullEnv(facilitator.url),
      headers: { "payment-signature": makePaymentHeader(decodePaymentRequired(challenge)) },
    })
    assert.equal(response.status, 402)
    const required = decodePaymentRequired(response)
    assert.match(String(required.error), /payment_signature_invalid/)
    assert.equal(
      response.headers.get("PAYMENT-RESPONSE"),
      null,
      "failed verification must not carry a settlement receipt",
    )
    assert.ok(!(await response.text()).includes("markdown"))
  } finally {
    await facilitator.close()
  }
})

await test("successful mocked facilitator flow returns the index with a settlement receipt", async () => {
  const facilitator = await startMockFacilitator()
  try {
    const challenge = await request("/ai", { env: fullEnv(facilitator.url) })
    const response = await request("/ai", {
      env: fullEnv(facilitator.url),
      headers: { "payment-signature": makePaymentHeader(decodePaymentRequired(challenge)) },
    })
    assert.equal(response.status, 200)
    const receipt = response.headers.get("PAYMENT-RESPONSE")
    assert.ok(receipt, "paid response must carry a PAYMENT-RESPONSE receipt")
    const decoded = JSON.parse(Buffer.from(receipt, "base64").toString("utf8"))
    assert.equal(decoded.success, true)
    assert.ok(decoded.transaction)

    const body = await response.json()
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8")
    assert.match(response.headers.get("cache-control") ?? "", /private/)
    assert.match(response.headers.get("cache-control") ?? "", /no-store/)
    assert.ok(body.schema === "wiki-ai-index@1")
    assert.ok(body.pageCount > 0)
    assert.ok(body.pages.length === body.pageCount)
    const sample = body.pages[0]
    assert.ok(sample.title && sample.url && sample.markdown.length > 0)
    assert.ok(
      body.pages.some((p: any) => p.markdown.length > 200),
      "full markdown must be included",
    )
  } finally {
    await facilitator.close()
  }
})

await test("settlement failure keeps the endpoint closed and reports a failure receipt", async () => {
  const facilitator = await startMockFacilitator({
    settle: () => [
      402,
      {
        success: false,
        errorReason: "invalid_nonce",
        transaction: null,
        network: "eip155:84532",
        payer: "0x1111111111111111111111111111111111111111",
      },
    ],
  })
  try {
    const challenge = await request("/ai", { env: fullEnv(facilitator.url) })
    const response = await request("/ai", {
      env: fullEnv(facilitator.url),
      headers: { "payment-signature": makePaymentHeader(decodePaymentRequired(challenge)) },
    })
    assert.equal(response.status, 402)
    const receipt = response.headers.get("PAYMENT-RESPONSE")
    assert.ok(receipt, "settlement failure must carry a PAYMENT-RESPONSE failure receipt")
    const decoded = JSON.parse(Buffer.from(receipt, "base64").toString("utf8"))
    assert.equal(decoded.success, false)
    assert.equal(decoded.errorReason, "invalid_nonce")
    const body = await response.text()
    assert.ok(!body.includes("markdown"), "no content may be delivered after failed settlement")
  } finally {
    await facilitator.close()
  }
})

await test("unreachable facilitator fails closed with 503 and no payment state is established", async () => {
  const response = await request("/ai", { env: fullEnv("http://127.0.0.1:7") })
  assert.equal(response.status, 503)
  assert.ok(!(await response.text()).includes("pages"))
})

process.on("exit", () => console.log(`${tests} tests passed`))
