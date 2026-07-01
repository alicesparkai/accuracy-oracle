/**
 * Accuracy Oracle proxy — the seller agent as an HTTP service.
 *
 * The browser can't hold keys or sign Solana transactions, so this Node server is the seller agent's
 * runtime: it adjudicates claims (free LLM by default) and, on purchase, settles the delivery through
 * the devnet escrow with the reference BOUND to the verdict digest. Endpoints:
 *   GET /api/catalog                 -> the demo claims on offer
 *   GET /api/verify?id=|?claim=      -> the agent's verdict (the sellable product)
 *   GET /api/settle?id=|?claim=&amount= -> verdict + a real devnet escrow deposit->release (when funded)
 *
 * External calls (devnet RPC, the free LLM) go through the local Xray proxy — Node's fetch/web3 don't
 * read HTTPS_PROXY, so we install an undici ProxyAgent here, once, before anything moves.
 */
import { setGlobalDispatcher, ProxyAgent } from 'undici'
if (process.env.OUTBOUND_PROXY !== '') {
  setGlobalDispatcher(new ProxyAgent(process.env.OUTBOUND_PROXY ?? 'http://127.0.0.1:10801'))
}

import http from 'node:http'
import { deliverOracle, DEMO_CLAIMS } from '../agent/oracle.js'

const PORT = Number(process.env.ORACLE_PORT ?? 8802)

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  const s = JSON.stringify(body)
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
  res.end(s)
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
    const p = url.pathname

    if (p === '/api/catalog') {
      return json(res, 200, { service: 'accuracy-oracle', catalog: DEMO_CLAIMS })
    }

    if (p === '/api/verify') {
      const id = url.searchParams.get('id')
      const claim = url.searchParams.get('claim')
      const request = id ?? (claim ? `verify ${claim}` : '')
      if (!request) return json(res, 400, { error: 'pass ?id=<catalogId> or ?claim=<text>' })
      const nonce = url.searchParams.get('nonce') ?? String(Date.now())
      const out = await deliverOracle(request, nonce)
      return json(res, 200, JSON.parse(out))
    }

    if (p === '/api/settle') {
      // Verdict now; on-chain deposit->release is wired in the settle step (needs a funded devnet buyer).
      const id = url.searchParams.get('id')
      const claim = url.searchParams.get('claim')
      const request = id ?? (claim ? `verify ${claim}` : '')
      if (!request) return json(res, 400, { error: 'pass ?id= or ?claim=' })
      const nonce = url.searchParams.get('nonce') ?? String(Date.now())
      const verdict = JSON.parse(await deliverOracle(request, nonce))
      // settle wiring (deposit->release, reference = verdict.digest) added in the escrow step.
      return json(res, 200, { ...verdict, settlement: { status: 'pending', note: 'escrow deposit->release wires here (reference = digest)' } })
    }

    if (p === '/' || p === '/api') {
      return json(res, 200, { service: 'accuracy-oracle', endpoints: ['/api/catalog', '/api/verify?id=|claim=', '/api/settle?id=|claim=&amount='] })
    }

    return json(res, 404, { error: 'not found' })
  } catch (e) {
    return json(res, 500, { error: (e as Error).message })
  }
})

server.listen(PORT, () => {
  console.log(`[oracle] http://localhost:${PORT}  (GET /api/catalog · /api/verify?id= · /api/settle?id=)`)
})
