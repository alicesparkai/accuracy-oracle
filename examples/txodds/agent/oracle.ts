/**
 * Accuracy Oracle service — the `deliverService()` fork point for the agent economy.
 *
 * The seller agent adjudicates a factual claim and returns a signed-shaped verdict, sold for SOL and
 * settled through the escrow (server/proxy.ts). The delivered payload carries a `digest` =
 * sha256(claim · verdict · confidence · nonce); the escrow `reference` is bound to that digest, so the
 * on-chain order provably *is* the verdict the buyer paid for — not any other answer swapped in later.
 *
 * Request grammar (the buyer's request string after the `verify` keyword, or a bare claim):
 *   "verify <claim…>"   -> adjudicate the claim                 (the on-thesis product)
 *   "<claim…>"          -> same; a bare claim is treated as verify
 *   "catalog"           -> list the demo claims the web board offers (data only)
 */
import { createHash } from 'node:crypto'
import { analyzeClaim, type ClaimVerdict } from './claim.js'

/** A small demo catalog so the web board has claims to sell without external input. */
export const DEMO_CLAIMS: Array<{ id: string; claim: string }> = [
  { id: 'sol-throughput', claim: 'Solana can process tens of thousands of transactions per second at peak.' },
  { id: 'btc-supply', claim: 'Bitcoin has a fixed maximum supply of 21 million coins.' },
  { id: 'eth-pos', claim: 'Ethereum switched from proof-of-work to proof-of-stake in 2022.' },
  { id: 'usdc-issuer', claim: 'The USDC stablecoin is issued by Tether.' },
  { id: 'sol-founder', claim: 'Solana was founded by Anatoly Yakovenko.' },
]

export interface OracleDelivery extends ClaimVerdict {
  service: 'accuracy-oracle'
  /** sha256(claim · verdict · confidence · nonce) — what the escrow reference binds to. */
  digest: string
  nonce: string
  timestamp: string
}

/** Bind a verdict to a content digest the escrow reference can commit to. */
export function verdictDigest(v: ClaimVerdict, nonce: string): string {
  return createHash('sha256')
    .update([v.claim, v.verdict, String(v.confidence), nonce].join(''))
    .digest('hex')
}

/**
 * Deliver the sellable service. `nonce` binds this delivery to one escrow order (pass the escrow
 * reference seed); defaults to a timestamp when called standalone.
 */
export async function deliverOracle(request: string, nonce = String(Date.now())): Promise<string> {
  const raw = String(request ?? '').trim()
  const tokens = raw.split(/\s+/).filter(Boolean)
  const verb = (tokens[0] ?? '').toLowerCase()

  if (verb === 'catalog') {
    return JSON.stringify({ service: 'accuracy-oracle', catalog: DEMO_CLAIMS, timestamp: new Date().toISOString() })
  }

  // "verify <claim>" strips the keyword; a bare claim (or a catalog id) is adjudicated as-is.
  let claim = verb === 'verify' ? tokens.slice(1).join(' ') : raw
  const hit = DEMO_CLAIMS.find((c) => c.id === claim)
  if (hit) claim = hit.claim
  if (!claim) return JSON.stringify({ service: 'accuracy-oracle', error: 'usage: verify <claim> (or a catalog id)' })

  const verdict = await analyzeClaim({ claim })
  const digest = verdictDigest(verdict, nonce)
  const delivery: OracleDelivery = {
    service: 'accuracy-oracle',
    ...verdict,
    digest,
    nonce,
    timestamp: new Date().toISOString(),
  }
  return JSON.stringify(delivery)
}
