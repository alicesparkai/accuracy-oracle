/**
 * Accuracy Oracle — the "claim in → signed verdict out" transform, the sellable product of this agent.
 *
 * An agent economy runs on claims agents can't independently trust ("this token deployed at X", "this
 * API returns Y", "this event resolved Z"). Before a buyer agent spends on an action, it can buy a
 * neutral verdict on the claim driving it. That verdict is the product here: verified data in, an
 * LLM-shaped judgement out, paid in SOL, and bound to the on-chain escrow reference so the payment
 * provably buys *that* verdict (see server/proxy.ts settle()).
 *
 * Pure except for the LLM call, which is injectable so the deterministic fallback is testable without
 * the network. The model PROPOSES a verdict; this code DISPOSES — every field is coerced into a legal
 * shape, and an unparseable / failed reply degrades to a clearly-labelled UNVERIFIABLE, never a throw.
 */
import { complete, parseJsonReply, type CompleteOpts } from '@pay/agent-runtime'

export type Verdict = 'SUPPORTED' | 'REFUTED' | 'UNVERIFIABLE'

export interface ClaimInput {
  /** the assertion to adjudicate, e.g. "Solana finalizes in well under a second". */
  claim: string
  /** optional declared sources of truth the buyer wants the verdict weighed against. */
  sources?: string[]
}

export interface ClaimVerdict {
  claim: string
  verdict: Verdict
  /** 0–100, the oracle's confidence in the verdict. */
  confidence: number
  /** one-line, plain-language justification. */
  reasoning: string
  sourcesChecked: string[]
  /** 'llm' = model-authored + guarded; 'fallback' = deterministic (no/failed LLM). */
  basis: 'llm' | 'fallback'
}

const VERDICTS: Verdict[] = ['SUPPORTED', 'REFUTED', 'UNVERIFIABLE']

const SYSTEM = [
  'You are Accuracy Oracle, a neutral verification agent in an autonomous agent economy.',
  'Given a factual CLAIM (and optional declared sources), adjudicate it.',
  'Return ONLY a single JSON object, no prose, no code fence:',
  '{"verdict":"SUPPORTED|REFUTED|UNVERIFIABLE","confidence":<0-100 integer>,"reasoning":"<one plain-language sentence>"}',
  'SUPPORTED = the claim is true on the balance of evidence. REFUTED = it is false.',
  'UNVERIFIABLE = it cannot be settled from general knowledge (subjective, future, or needs private data).',
  'Be calibrated: confidence reflects how sure you are, not how strong the claim sounds.',
].join(' ')

const clamp = (n: number, lo: number, hi: number): number =>
  Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : lo

/** Coerce any model string into one of the three legal verdicts; default UNVERIFIABLE. */
function normalizeVerdict(raw: unknown): Verdict {
  const s = String(raw ?? '').toUpperCase()
  return VERDICTS.find((v) => s.includes(v)) ?? 'UNVERIFIABLE'
}

type Llm = (opts: CompleteOpts) => Promise<string>

/**
 * Adjudicate one claim. `llm` is injectable (defaults to the runtime `complete()`); the market's
 * provider is chosen by env — keyless free provider by default (see agent-runtime llm/complete.ts).
 */
export async function analyzeClaim(input: ClaimInput, llm: Llm = complete): Promise<ClaimVerdict> {
  const claim = String(input?.claim ?? '').trim()
  const sourcesChecked = (input?.sources ?? []).map(String).map((s) => s.trim()).filter(Boolean)
  if (!claim) {
    return { claim: '', verdict: 'UNVERIFIABLE', confidence: 0, reasoning: 'no claim supplied', sourcesChecked, basis: 'fallback' }
  }

  const user = [
    `CLAIM: ${claim}`,
    sourcesChecked.length ? `DECLARED SOURCES:\n${sourcesChecked.map((s) => `- ${s}`).join('\n')}` : 'DECLARED SOURCES: none provided.',
  ].join('\n')

  try {
    const text = await llm({ system: SYSTEM, user, maxTokens: 300 })
    const j = parseJsonReply<{ verdict?: unknown; confidence?: unknown; reasoning?: unknown }>(text)
    if (j && j.verdict != null) {
      const verdict = normalizeVerdict(j.verdict)
      const confidence = clamp(Number(j.confidence), 0, 100)
      const reasoning = String(j.reasoning ?? '').replace(/\s+/g, ' ').trim().slice(0, 280) || 'no reasoning returned'
      return { claim, verdict, confidence, reasoning, sourcesChecked, basis: 'llm' }
    }
  } catch {
    /* fall through to the deterministic verdict */
  }

  // Deterministic fallback: no LLM (or unparseable) → an honest, low-confidence UNVERIFIABLE, never a throw.
  return {
    claim,
    verdict: 'UNVERIFIABLE',
    confidence: 15,
    reasoning: 'automated verifier unavailable; verdict withheld pending a working oracle brain',
    sourcesChecked,
    basis: 'fallback',
  }
}
