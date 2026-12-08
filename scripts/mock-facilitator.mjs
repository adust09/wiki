#!/usr/bin/env node
// A tiny mock x402 facilitator for local development and behavioral tests.
// It is for LOCAL testing only: verify/settle always accept unless overridden,
// and no real funds ever move. Start a production-facilitator instead for real
// payments (testnet facilitator: https://x402.org/facilitator).
//
// Usage:  node scripts/mock-facilitator.mjs   (default port 9402, or PORT=...)

import http from "node:http"
import { pathToFileURL } from "node:url"

/**
 * Starts a mock facilitator server.
 *
 * @param {{ port?: number, verify?: (body: unknown) => [number, unknown], settle?: (body: unknown) => [number, unknown], supported?: () => unknown } | undefined} overrides
 * @returns {Promise<{ url: string, close: () => Promise<void> }>}
 */
export async function startMockFacilitator(overrides = {}) {
  const port = overrides.port ?? 0
  const verify =
    overrides.verify ??
    (() => [
      200,
      { isValid: true, payer: "0x1111111111111111111111111111111111111111", invalidReason: null },
    ])
  const settle =
    overrides.settle ??
    (() => [
      200,
      {
        success: true,
        errorReason: null,
        transaction: "0xMockTx",
        network: "eip155:84532",
        payer: "0x1111111111111111111111111111111111111111",
      },
    ])
  const supported =
    overrides.supported ??
    (() => ({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
      extensions: [],
    }))

  const server = http.createServer((req, res) => {
    let raw = ""
    req.on("data", (chunk) => (raw += chunk))
    req.on("end", () => {
      let body = {}
      try {
        body = raw ? JSON.parse(raw) : {}
      } catch {
        body = {}
      }
      let route = () => [404, { error: "not found" }]
      if (req.url?.startsWith("/supported")) route = () => [200, supported()]
      else if (req.url?.startsWith("/verify")) route = () => verify(body)
      else if (req.url?.startsWith("/settle")) route = () => settle(body)
      const [status, payload] = route()
      res.writeHead(status, { "Content-Type": "application/json" })
      res.end(JSON.stringify(payload))
    })
  })

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve))
  const { port: bound } = server.address()
  return {
    url: `http://127.0.0.1:${bound}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  const { url, close } = await startMockFacilitator({ port: Number(process.env.PORT || 9402) })
  console.log(
    `mock x402 facilitator listening at ${url} (verify/settle always accept; local testing only)`,
  )
  process.on("SIGINT", () => {
    close().then(() => process.exit(0))
  })
}
