import {
  HTTPFacilitatorClient,
  x402HTTPResourceServer,
  x402ResourceServer,
  type HTTPAdapter,
  type HTTPProcessResult,
  type HTTPResponseInstructions,
} from "@x402/core/server"
import { ExactEvmScheme } from "@x402/evm/exact/server"
import { AI_BUNDLE_JSON } from "../ai-data.generated"

/**
 * AI-only, machine-friendly index of this wiki, served at `/ai` behind an x402
 * (HTTP 402) micropayment.
 *
 * Human HTML routes are untouched static Quartz output. This function is the
 * only paid endpoint. All monetary configuration comes from environment
 * bindings — nothing here picks or embeds a wallet, network, price, or
 * facilitator. When the configuration is missing or invalid the endpoint is
 * disabled and returns 404; when payment verification or settlement fails, the
 * endpoint fails closed and the AI index is never returned.
 *
 * Delivery ordering: the response body is fully built BEFORE settlement is
 * requested, then settlement is executed, and only a successfully settled
 * payment is answered with the index (200 + `PAYMENT-RESPONSE` receipt).
 */

export const ROUTE_PATH = "/ai"

const DEFAULT_FACILITATOR_TIMEOUT_MS = 20_000
const MAX_FACILITATOR_TIMEOUT_MS = 60_000

/** @x402/core models CAIP-2 networks as `${string}:${string}`. */
type Caip2Network = `${string}:${string}`

/** Environment bindings consumed by this function (Cloudflare Pages project variables). */
export interface X402Env {
  /** CAIP-2 network to accept payments on, e.g. `eip155:84532` (Base Sepolia). */
  X402_NETWORK?: string | undefined
  /** Recipient EVM address (`0x` + 40 hex characters). */
  X402_PAYTO?: string | undefined
  /** Fixed USD price for one request, e.g. `$0.01`. Resolved to the network's default USDC asset. */
  X402_PRICE?: string | undefined
  /** Facilitator base URL, e.g. `https://x402.org/facilitator` (testnet). */
  X402_FACILITATOR_URL?: string | undefined
  /** Optional facilitator id (basic auth username, e.g. a CDP API key id). */
  X402_FACILITATOR_ID?: string | undefined
  /** Optional facilitator secret (basic auth password, e.g. a CDP API key secret). */
  X402_FACILITATOR_KEY?: string | undefined
  /** Optional facilitator request timeout in ms (1–60000, default 20000). */
  X402_FACILITATOR_TIMEOUT_MS?: string | undefined
}

export type X402Config = {
  network: string
  payTo: string
  price: string
  facilitatorUrl: string
  authHeader: string | null
  timeoutMs: number
}

interface PagesHandlerContext {
  request: Request
  env: X402Env
  next: (input?: string | URL | Request, init?: RequestInit) => Promise<Response>
}

/**
 * Reads and validates the x402 bindings. Returns null — meaning the endpoint is
 * treated as disabled (404) — when anything required is missing or malformed.
 */
export function loadX402Config(env: X402Env): X402Config | null {
  const network = (env.X402_NETWORK ?? "").trim()
  const payTo = (env.X402_PAYTO ?? "").trim()
  const price = (env.X402_PRICE ?? "").trim()
  const facilitatorUrl = (env.X402_FACILITATOR_URL ?? "").trim()

  if (!network || !payTo || !price || !facilitatorUrl) return null
  // This endpoint registers the EVM `exact` scheme only.
  if (!/^eip155:\d+$/.test(network)) return null
  if (!/^0x[0-9a-fA-F]{40}$/.test(payTo)) return null
  if (!/^\$\d+(\.\d{1,6})?$/.test(price)) return null

  let facilitator: URL
  try {
    facilitator = new URL(facilitatorUrl)
  } catch {
    return null
  }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(facilitator.hostname)
  if (facilitator.protocol !== "https:" && !local) return null

  // Facilitator credentials are optional; a half-configured pair is a mistake.
  const authId = env.X402_FACILITATOR_ID ?? ""
  const authKey = env.X402_FACILITATOR_KEY ?? ""
  if ((authId && !authKey) || (!authId && authKey)) return null
  let authHeader: string | null = null
  if (authId && authKey) {
    try {
      authHeader = `Basic ${btoa(`${authId}:${authKey}`)}`
    } catch {
      return null
    }
  }

  let timeoutMs = DEFAULT_FACILITATOR_TIMEOUT_MS
  const rawTimeout = (env.X402_FACILITATOR_TIMEOUT_MS ?? "").trim()
  if (rawTimeout) {
    const parsed = Number.parseInt(rawTimeout, 10)
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_FACILITATOR_TIMEOUT_MS)
      return null
    timeoutMs = parsed
  }

  return {
    network,
    payTo,
    price,
    facilitatorUrl: facilitator.toString().replace(/\/+$/, ""),
    authHeader,
    timeoutMs,
  }
}

function buildServer(cfg: X402Config): x402HTTPResourceServer {
  const facilitator = new HTTPFacilitatorClient({
    url: cfg.facilitatorUrl,
    timeoutMs: cfg.timeoutMs,
    ...(cfg.authHeader
      ? {
          createAuthHeaders: async () => {
            const headers = { Authorization: cfg.authHeader as string }
            return { verify: headers, settle: headers, supported: headers }
          },
        }
      : {}),
  })
  const server = new x402ResourceServer(facilitator).register(
    cfg.network as Caip2Network,
    new ExactEvmScheme(),
  )
  return new x402HTTPResourceServer(server, {
    "GET /ai": {
      accepts: [
        {
          scheme: "exact",
          price: cfg.price,
          network: cfg.network as Caip2Network,
          payTo: cfg.payTo,
        },
      ],
      description:
        "Machine-readable JSON index of this wiki: every page with title, URL, description, tags and full markdown in one document.",
      mimeType: "application/json",
    },
  })
}

const cachedKey: string[] = [""]
let cachedServer: x402HTTPResourceServer | null = null
let inflight: Promise<x402HTTPResourceServer> | null = null

/**
 * Builds and initializes the x402 server once per isolate, keyed by config.
 * Initialization failures are not cached: the next request retries against the
 * facilitator (matching @x402/core's retryable-init semantics).
 */
export async function getPaymentServer(cfg: X402Config): Promise<x402HTTPResourceServer> {
  const key = [
    cfg.network,
    cfg.payTo,
    cfg.price,
    cfg.facilitatorUrl,
    cfg.authHeader ?? "",
    String(cfg.timeoutMs),
  ].join(" ")
  if (cachedServer && cachedKey[0] === key) return cachedServer
  if (!inflight) {
    const build = (async () => {
      const server = buildServer(cfg)
      await server.initialize()
      cachedKey[0] = key
      cachedServer = server
      return server
    })()
    inflight = build.finally(() => {
      inflight = null
    })
  }
  return inflight
}

function makeAdapter(request: Request): HTTPAdapter {
  return {
    getHeader: (name) => request.headers.get(name) ?? undefined,
    getMethod: () => request.method,
    getPath: () => new URL(request.url).pathname,
    getUrl: () => request.url,
    getAcceptHeader: () => request.headers.get("accept") ?? "",
    getUserAgent: () => request.headers.get("user-agent") ?? "",
  }
}

function instructionResponse(instr: HTTPResponseInstructions): Response {
  const body = instr.body ?? null
  const payload = typeof body === "string" || body === null ? body : JSON.stringify(body)
  return new Response(payload, { status: instr.status, headers: instr.headers })
}

function jsonResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  })
}

/**
 * Core handler: x402 payment gate in front of the machine-readable wiki index.
 * Exported for focused behavioral tests; `onRequestGet` delegates here.
 */
export async function handleAIDataRequest(
  request: Request,
  env: X402Env,
  next: PagesHandlerContext["next"],
): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname !== ROUTE_PATH || request.method.toUpperCase() !== "GET") {
    // Defense in depth: this file must only ever answer for GET /ai; anything
    // else falls through untouched so public HTML and static files keep serving
    // (Pages would 405 non-GET methods for this route upstream of us anyway).
    return next()
  }

  const cfg = loadX402Config(env)
  if (!cfg) return jsonResponse(404, "The AI index is not configured on this deployment.")

  let httpServer: x402HTTPResourceServer
  try {
    httpServer = await getPaymentServer(cfg)
  } catch {
    // Route misconfiguration rejected by @x402/core, or the facilitator could
    // not be reached to load supported payment kinds. Fail closed.
    return jsonResponse(503, "AI index payment processing is temporarily unavailable.")
  }

  let result: HTTPProcessResult
  try {
    result = await httpServer.processHTTPRequest({
      adapter: makeAdapter(request),
      path: ROUTE_PATH,
      method: request.method,
    })
  } catch {
    // Payment-verification transport failure: no payment state was established.
    return jsonResponse(503, "AI index payment processing is temporarily unavailable.")
  }

  if (result.type === "payment-error") return instructionResponse(result.response)
  if (result.type === "no-payment-required") {
    // Unreachable for this route config; treat as a hard failure rather than
    // serving content without an x402 gate.
    return jsonResponse(500, "The AI index route is not payment-protected.")
  }

  // Build the response body completely before touching settlement, so a
  // content failure can never leave a payer without the data they paid for.
  let bundle: unknown
  try {
    bundle = JSON.parse(AI_BUNDLE_JSON)
    if (
      typeof bundle !== "object" ||
      bundle === null ||
      !Array.isArray((bundle as { pages?: unknown }).pages)
    ) {
      throw new Error("malformed AI index bundle")
    }
  } catch {
    // Not yet settled: the signed authorization is unused and no funds moved.
    return jsonResponse(503, "AI index content is unavailable; no payment was taken.")
  }

  let settled
  try {
    settled = await httpServer.processSettlement(
      result.paymentPayload,
      result.paymentRequirements,
      result.declaredExtensions,
    )
  } catch {
    // Settlement threw (e.g. facilitator timeout or malformed reply). The
    // outcome is indeterminate at the facilitator; fail closed either way.
    return jsonResponse(502, "Payment settlement failed; the AI index was not delivered.")
  }

  if (settled.success) {
    return new Response(JSON.stringify(bundle), {
      status: 200,
      headers: {
        ...settled.headers,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    })
  }
  // Settlement rejected on-chain (payment not taken): deliver the library's
  // 402 instructions, which carry a PAYMENT-RESPONSE failure receipt.
  return instructionResponse(settled.response)
}

export async function onRequestGet(context: PagesHandlerContext): Promise<Response> {
  return handleAIDataRequest(context.request, context.env, context.next)
}
