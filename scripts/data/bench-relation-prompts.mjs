#!/usr/bin/env node
// Modular prompt & model benchmarking harness for person–place relation extraction.
// Evaluates 15 prompting/architecture strategies (P0–P13) on a gold-annotated multi-genre dataset
// against any OpenAI-compatible chat completions endpoint (e.g. Marvin llama.cpp/vLLM), computing
// presence P/R/F1, current-only F1, exact directional role accuracy, frame accuracy, flashback
// recall, within-unit order accuracy, pronoun coreference recall, trap rejection rate,
// Norwegian & Archaic English F1, per-genre breakdowns, token/latency budgets, full-library
// time extrapolations, and complete per-item error forensics.
//
// Usage:
//   node scripts/data/bench-relation-prompts.mjs --model <id> --all [--url http://127.0.0.1:8080/v1]
//   node scripts/data/bench-relation-prompts.mjs --model <id> --strategies P0,P2,P3,P5 --scenes bible-en-mark1,bible-en-mark7
//   node scripts/data/bench-relation-prompts.mjs --compare ~/.cache/minnex-work-names-v3/bench/results

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

import { normalizeOpenAiChatUrl } from './build-work-names.mjs'
import {
  buildRelationBatchPrompt,
  extractCoOccurrences,
  formatHistoricalYear,
  normalizeLanguageCode,
  parseRelationBatchReply,
} from './enrich-work-relations.mjs'
import { isNameForm } from '../../server/corpus/prose-names.mjs'

// ---- 1. Constants, enums & strategy registry ----------------------------------------------------------------

export const DEFAULT_DATASET_PATH = join(homedir(), '.cache', 'minnex-work-names-v3', 'bench', 'gold-dataset.json')
export const DEFAULT_OUT_DIR = join(homedir(), '.cache', 'minnex-work-names-v3', 'bench', 'results')
export const DEFAULT_URL = process.env.MINNEX_LLM_URL ?? 'http://127.0.0.1:8080/v1'

export const PHYSICAL_ROLES = Object.freeze(['departed-from', 'arrived-at', 'passes-through', 'located-at'])
export const MOTION_ROLES = Object.freeze(['departed-from', 'arrived-at', 'passes-through'])
export const NON_PHYSICAL_ROLES = Object.freeze(['origin-of', 'mentioned-with'])
export const ALL_ROLES = Object.freeze([...PHYSICAL_ROLES, ...NON_PHYSICAL_ROLES])
export const LEGACY_TRAVEL_ROLE = 'travels-to'

export const ACTIVE_FRAMES = Object.freeze(['current', 'flashback'])
export const NON_ACTIVE_FRAMES = Object.freeze(['future', 'hypothetical', 'dialogue'])
export const ALL_FRAMES = Object.freeze(['current', 'flashback', 'future', 'hypothetical'])
export const CONFIDENCES = Object.freeze(['high', 'medium', 'low'])

const PHYSICAL_ROLE_SET = new Set(PHYSICAL_ROLES)
const MOTION_ROLE_SET = new Set(MOTION_ROLES)
const ALL_ROLE_SET = new Set(ALL_ROLES)
const ACTIVE_FRAME_SET = new Set(ACTIVE_FRAMES)
const ACCEPTED_FRAME_SET = new Set([...ACTIVE_FRAMES, ...NON_ACTIVE_FRAMES])
const CONFIDENCE_SET = new Set(CONFIDENCES)

export const EXTRAPOLATION_TARGETS = Object.freeze({
  bibleVerses: 5616,
  libraryBooks: 254,
  // Empirical mean across reviewed packs: 442 place-bearing units/book + sliding-window context padding.
  unitsPerBookPlaceWindow: 550,
  // Empirical mean across reviewed packs: ~1,527 total entity-bearing units/book.
  unitsPerBookFullEntity: 1500,
})

export const STRATEGIES = Object.freeze({
  'P0-baseline-pair': Object.freeze({
    id: 'P0-baseline-pair',
    shortId: 'P0',
    description: 'Wave 3 isolated per-pair co-occurrence baseline (batches of 16, effort: none)',
    effort: 'none',
    maxTokens: 4096,
    legacyTravelsTo: true,
  }),
  'P1-window-flat': Object.freeze({
    id: 'P1-window-flat',
    shortId: 'P1',
    description: 'Clean sliding scene window with flat relations JSON (effort: none)',
    effort: 'none',
    maxTokens: 4096,
  }),
  'P2-window-rules-fewshot': Object.freeze({
    id: 'P2-window-rules-fewshot',
    shortId: 'P2',
    description: 'Sliding scene window + domain-general linguistic rules + 3 generic few-shot examples (effort: none)',
    effort: 'none',
    maxTokens: 4096,
  }),
  'P3-window-events': Object.freeze({
    id: 'P3-window-events',
    shortId: 'P3',
    description: 'Chain-of-Events structured JSON forcing actor+verb before role+place (effort: none)',
    effort: 'none',
    maxTokens: 4096,
  }),
  'P4-window-events-low': Object.freeze({
    id: 'P4-window-events-low',
    shortId: 'P4',
    description: 'Chain-of-Events structured JSON with light reasoning (effort: low)',
    effort: 'low',
    maxTokens: 8192,
  }),
  'P4b-window-fewshot-low': Object.freeze({
    id: 'P4b-window-fewshot-low',
    shortId: 'P4b',
    description: 'Sliding scene window + rules + 3 generic few-shot examples with light reasoning (effort: low)',
    effort: 'low',
    maxTokens: 8192,
  }),
  'P5-two-stage-verify': Object.freeze({
    id: 'P5-two-stage-verify',
    shortId: 'P5',
    description: 'Two-stage: Pass 1 P3-window-events (none) + Pass 2 batched physical-claim verifier (low)',
    effort: 'none+low',
    maxTokens: 4096,
    verifyMaxTokens: 8192,
  }),
  'P6-ctx-focused-none': Object.freeze({
    id: 'P6-ctx-focused-none',
    shortId: 'P6',
    description: 'Round 2 tight context+target windows + forensic rules + compact JSON (effort: none)',
    effort: 'none',
    maxTokens: 4096,
  }),
  'P7-ctx-focused-low': Object.freeze({
    id: 'P7-ctx-focused-low',
    shortId: 'P7',
    description: 'Round 2 tight context+target windows + forensic rules + compact JSON with light reasoning (effort: low)',
    effort: 'low',
    maxTokens: 8192,
  }),
  'P8-ctx-grounded-none': Object.freeze({
    id: 'P8-ctx-grounded-none',
    shortId: 'P8',
    description: 'Round 2 tight context+target windows + verbatim 2–4 word evidence cue before role/frame (effort: none)',
    effort: 'none',
    maxTokens: 4096,
  }),
  'P9-ctx-grounded-low': Object.freeze({
    id: 'P9-ctx-grounded-low',
    shortId: 'P9',
    description: 'Round 2 tight context+target windows + verbatim 2–4 word evidence cue with light reasoning (effort: low)',
    effort: 'low',
    maxTokens: 8192,
  }),
  'P10-anchored-bins-nothink': Object.freeze({
    id: 'P10-anchored-bins-nothink',
    shortId: 'P10',
    description: 'Round 3 place-anchored context+target windows + explicit reject bins (enable_thinking: false)',
    effort: 'none',
    enableThinking: false,
    maxTokens: 4096,
  }),
  'P10g-anchored-grounded-nothink': Object.freeze({
    id: 'P10g-anchored-grounded-nothink',
    shortId: 'P10g',
    description: 'Round 3 place-anchored context+target windows + reject bins + 2–4 word evidence cue (enable_thinking: false)',
    effort: 'none',
    enableThinking: false,
    maxTokens: 4096,
  }),
  'P10v-anchored-nothink-verify': Object.freeze({
    id: 'P10v-anchored-nothink-verify',
    shortId: 'P10v',
    description: 'Round 3 two-stage non-thinking: Pass 1 P10 (nothink) + Pass 2 batched physical-claim verifier (nothink)',
    effort: 'none+none',
    enableThinking: false,
    verifyEnableThinking: false,
    maxTokens: 4096,
    verifyMaxTokens: 4096,
    verifyBatchSize: 10,
  }),
  'P11-anchored-bins-think': Object.freeze({
    id: 'P11-anchored-bins-think',
    shortId: 'P11',
    description: 'Round 3 place-anchored context+target windows + explicit reject bins with Gemma 4 native thinking (enable_thinking: true)',
    effort: 'think',
    enableThinking: true,
    maxTokens: 8192,
  }),
  'P12-anchored-grounded-think': Object.freeze({
    id: 'P12-anchored-grounded-think',
    shortId: 'P12',
    description: 'Round 3 place-anchored context+target windows + explicit reject bins + 2–4 word evidence cue with Gemma 4 native thinking (enable_thinking: true)',
    effort: 'think',
    enableThinking: true,
    maxTokens: 8192,
  }),
  'P13-fast-extract-think-verify': Object.freeze({
    id: 'P13-fast-extract-think-verify',
    shortId: 'P13',
    description: 'Round 3 two-stage: Pass 1 P10-anchored-bins-nothink (enable_thinking: false) + Pass 2 batched physical-claim verifier (enable_thinking: true)',
    effort: 'nothink+think',
    enableThinking: false,
    verifyEnableThinking: true,
    maxTokens: 4096,
    verifyMaxTokens: 8192,
    verifyBatchSize: 10,
  }),
})

export const STRATEGY_ORDER = Object.freeze(Object.keys(STRATEGIES))

const STRATEGY_LOOKUP = new Map()
for (const meta of Object.values(STRATEGIES)) {
  STRATEGY_LOOKUP.set(meta.id.toLowerCase(), meta.id)
  STRATEGY_LOOKUP.set(meta.shortId.toLowerCase(), meta.id)
}

/** Resolves `--strategies` CSV (e.g. `P0,P2,P4b,P5` or full IDs) into canonical strategy IDs. */
export function resolveStrategyIds(spec, { all = false } = {}) {
  if (all || spec === 'all') return [...STRATEGY_ORDER]
  const rawList = Array.isArray(spec)
    ? spec
    : String(spec ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
  if (rawList.length === 0) return [...STRATEGY_ORDER]
  const resolved = []
  const seen = new Set()
  for (const token of rawList) {
    const key = token.toLowerCase()
    if (key === 'all') {
      for (const id of STRATEGY_ORDER) {
        if (!seen.has(id)) { seen.add(id); resolved.push(id) }
      }
      continue
    }
    const id = STRATEGY_LOOKUP.get(key)
    if (!id) {
      throw new Error(`Unknown strategy "${token}". Valid strategies: ${STRATEGY_ORDER.map((s) => `${STRATEGIES[s].shortId} (${s})`).join(', ')}`)
    }
    if (!seen.has(id)) {
      seen.add(id)
      resolved.push(id)
    }
  }
  return resolved
}

export function sanitizeFileSegment(text) {
  return String(text ?? 'unknown')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '') || 'unknown'
}

// ---- 2. OpenAI-compatible client, limiter & JSON parsing ----------------------------------------------------

const DEFAULT_RETRY_DELAYS_MS = Object.freeze([2000, 5000, 10_000, 20_000])

/** Bounded async concurrency limiter guaranteeing at most `concurrency` active tasks at once. */
export function createLimiter(concurrency = 3) {
  const limit = Math.max(1, Math.floor(Number(concurrency) || 1))
  let active = 0
  const queue = []
  return function runLimited(fn) {
    return new Promise((resolvePromise, rejectPromise) => {
      const start = () => {
        active += 1
        Promise.resolve()
          .then(fn)
          .then(resolvePromise, rejectPromise)
          .finally(() => {
            active -= 1
            if (queue.length > 0) queue.shift()()
          })
      }
      if (active < limit) start()
      else queue.push(start)
    })
  }
}

/** Strips inline `<think>...</think>` or `<thought>...</thought>` tags into separate reasoning text. */
export function stripThinkBlocks(text) {
  const raw = String(text ?? '')
  const thoughts = []
  const cleaned = raw.replace(/<(?:think|thought)>([\s\S]*?)<\/(?:think|thought)>/giu, (_full, inner) => {
    thoughts.push(inner.trim())
    return ''
  })
  return { cleaned: cleaned.trim(), inlineReasoning: thoughts.join('\n').trim() }
}

/**
 * Extracts a JSON object from a model reply. Returns `{ parsed, strict, error }`:
 * - `strict: true` when the reply (after stripping optional code fences / think blocks) parses directly.
 * - `strict: false` when JSON had to be salvaged by locating the outermost `{ ... }` block.
 */
export function extractJsonPayload(reply) {
  const { cleaned } = stripThinkBlocks(reply)
  if (!cleaned) return { parsed: null, strict: false, error: 'empty reply' }

  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/iu, '')
    .replace(/\s*```$/u, '')
    .trim()

  try {
    const parsed = JSON.parse(unfenced)
    if (parsed && typeof parsed === 'object') return { parsed, strict: true, error: null }
    return { parsed: null, strict: false, error: 'JSON root is not an object/array' }
  } catch (directError) {
    // Attempt salvage from fenced block inside prose.
    const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/iu.exec(cleaned)
    if (fenceMatch) {
      try {
        const parsed = JSON.parse(fenceMatch[1].trim())
        if (parsed && typeof parsed === 'object') return { parsed, strict: false, error: null }
      } catch { /* fall through */ }
    }
    // Attempt salvage from outermost { ... } span.
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
        if (parsed && typeof parsed === 'object') return { parsed, strict: false, error: null }
      } catch { /* fall through */ }
    }
    return { parsed: null, strict: false, error: directError.message }
  }
}

/**
 * Sends a single chat completion request directly to an OpenAI-compatible HTTP endpoint
 * with `AbortController` timeout, retry backoff on 429/5xx/network errors, and full telemetry
 * (`usage` tokens, `latencyMs`, `reasoningChars`, `finishReason`).
 */
export async function benchChatRequest(
  baseUrl,
  {
    model,
    messages,
    maxTokens = 4096,
    effort = 'none',
    enableThinking = null,
    timeoutMs = 5 * 60_000,
    maxRetries = 3,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
    fetchImpl = fetch,
    sleepImpl = (ms) => new Promise((done) => setTimeout(done, ms)),
  } = {},
) {
  const endpoint = normalizeOpenAiChatUrl(baseUrl)
  const useThinkingFlag = typeof enableThinking === 'boolean'
  const payload = {
    model,
    messages,
    temperature: 0,
    max_tokens: maxTokens,
    ...(useThinkingFlag
      ? { chat_template_kwargs: { enable_thinking: enableThinking } }
      : (effort ? { reasoning_effort: effort } : {})),
  }
  const bodyText = JSON.stringify(payload)
  const startedAt = performance.now()
  let lastError = null

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController()
    const timer = timeoutMs > 0
      ? setTimeout(() => controller.abort(new Error(`OpenAI chat request timed out after ${timeoutMs} ms`)), timeoutMs)
      : null
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: bodyText,
        signal: controller.signal,
      })
      if (response.status === 429 || response.status >= 500) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        lastError = new Error(`OpenAI chat answered ${response.status}: ${text}`)
        if (attempt < maxRetries) {
          const retryAfterSec = Number(response.headers?.get?.('retry-after'))
          const fallbackDelay = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 60_000)
            : fallbackDelay
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      if (!response.ok) {
        const text = (await response.text().catch(() => '')).slice(0, 300)
        const error = new Error(`OpenAI chat answered ${response.status}: ${text}`)
        error.nonRetryable = true
        throw error
      }
      const raw = await response.text()
      let body
      try {
        body = JSON.parse(raw)
      } catch (parseError) {
        lastError = new Error(`OpenAI chat returned invalid HTTP JSON: ${parseError.message}`)
        if (attempt < maxRetries) {
          const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
          await sleepImpl(delayMs)
          continue
        }
        throw lastError
      }
      const latencyMs = Math.round(performance.now() - startedAt)
      const choice = body?.choices?.[0] ?? {}
      const message = choice?.message ?? {}
      const rawContent = typeof message.content === 'string' ? message.content : ''
      const { cleaned, inlineReasoning } = stripThinkBlocks(rawContent)
      const apiReasoning = typeof message.reasoning_content === 'string' && message.reasoning_content.trim()
        ? message.reasoning_content
        : typeof message.reasoning === 'string' && message.reasoning.trim()
          ? message.reasoning
          : ''
      const reasoningContent = [apiReasoning.trim(), inlineReasoning].filter(Boolean).join('\n')
      const usageRaw = body?.usage ?? {}
      const promptTokens = Number(usageRaw.prompt_tokens) || 0
      const completionTokens = Number(usageRaw.completion_tokens) || 0
      const reasoningTokens = Number(usageRaw.completion_tokens_details?.reasoning_tokens)
        || Number(usageRaw.reasoning_tokens)
        || 0
      const totalTokens = Number(usageRaw.total_tokens) || (promptTokens + completionTokens)
      return {
        content: cleaned,
        rawContent,
        reasoningContent,
        reasoningChars: reasoningContent.length,
        finishReason: choice?.finish_reason ?? null,
        usage: { promptTokens, completionTokens, reasoningTokens, totalTokens },
        latencyMs,
        model: body?.model ?? model,
        error: null,
      }
    } catch (error) {
      if (error?.nonRetryable || attempt >= maxRetries) {
        const latencyMs = Math.round(performance.now() - startedAt)
        return {
          content: '',
          rawContent: '',
          reasoningContent: '',
          reasoningChars: 0,
          finishReason: 'error',
          usage: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, totalTokens: 0 },
          latencyMs,
          model,
          error: error?.message ?? String(error),
        }
      }
      lastError = error
      const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000
      await sleepImpl(delayMs)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  return {
    content: '',
    rawContent: '',
    reasoningContent: '',
    reasoningChars: 0,
    finishReason: 'error',
    usage: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, totalTokens: 0 },
    latencyMs: Math.round(performance.now() - startedAt),
    model,
    error: lastError?.message ?? 'OpenAI chat request failed',
  }
}

// ---- 3. Normalization, entity/unit resolution & deduplication -----------------------------------------------

function foldText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
}

function stripLeadingArticle(folded) {
  return folded.replace(/^(?:the|a|an)\s+/u, '').trim()
}

function buildLookupTable(entries, { allowStripArticle = false } = {}) {
  const exactId = new Map()
  const foldedId = new Map()
  const aliasMap = new Map()
  const ambiguousAliases = new Set()

  const registerAlias = (rawKey, canonicalId) => {
    const key = foldText(rawKey)
    if (!key) return
    const existing = aliasMap.get(key)
    if (existing && existing !== canonicalId) {
      ambiguousAliases.add(key)
    } else {
      aliasMap.set(key, canonicalId)
    }
  }

  for (const entry of entries ?? []) {
    if (!entry?.id) continue
    const id = String(entry.id)
    exactId.set(id, id)
    foldedId.set(foldText(id), id)
    registerAlias(entry.label, id)
    if (allowStripArticle && entry.label) registerAlias(stripLeadingArticle(foldText(entry.label)), id)
    for (const alias of entry.aliases ?? []) {
      registerAlias(alias, id)
      if (allowStripArticle) registerAlias(stripLeadingArticle(foldText(alias)), id)
    }
  }
  for (const key of ambiguousAliases) aliasMap.delete(key)

  return function resolveEntity(raw) {
    if (raw === null || raw === undefined) return null
    const str = String(raw).trim()
    if (!str) return null
    if (exactId.has(str)) return exactId.get(str)
    const folded = foldText(str)
    if (foldedId.has(folded)) return foldedId.get(folded)
    if (aliasMap.has(folded)) return aliasMap.get(folded)
    if (allowStripArticle) {
      const stripped = stripLeadingArticle(folded)
      if (foldedId.has(stripped)) return foldedId.get(stripped)
      if (aliasMap.has(stripped)) return aliasMap.get(stripped)
    }
    return null
  }
}

/** Resolves unit IDs, person IDs/labels/aliases, and place IDs/labels/aliases for one scene. */
export function createSceneResolvers(scene) {
  const exactUnit = new Map()
  const foldedUnit = new Map()
  const unitOrder = new Map()
  const unitById = new Map()
  const normalizedPunctUnit = new Map()
  const ambiguousPunctUnit = new Set()

  for (const [idx, unit] of (scene.units ?? []).entries()) {
    const id = String(unit.id)
    exactUnit.set(id, id)
    foldedUnit.set(foldText(id), id)
    unitOrder.set(id, idx)
    unitById.set(id, unit)
    const punctKey = foldText(id).replace(/[\s:/._-]+/gu, '/')
    if (normalizedPunctUnit.has(punctKey) && normalizedPunctUnit.get(punctKey) !== id) {
      ambiguousPunctUnit.add(punctKey)
    } else {
      normalizedPunctUnit.set(punctKey, id)
    }
  }
  for (const key of ambiguousPunctUnit) normalizedPunctUnit.delete(key)

  const resolveUnitSingle = (raw) => {
    if (raw === null || raw === undefined) return null
    const cleaned = String(raw).trim().replace(/^\[+|\]+$/gu, '').trim()
    if (!cleaned) return null
    if (exactUnit.has(cleaned)) return exactUnit.get(cleaned)
    const folded = foldText(cleaned)
    if (foldedUnit.has(folded)) return foldedUnit.get(folded)
    const punctKey = folded.replace(/[\s:/._-]+/gu, '/')
    if (normalizedPunctUnit.has(punctKey)) return normalizedPunctUnit.get(punctKey)
    return null
  }

  const resolveUnit = (raw) => {
    const direct = resolveUnitSingle(raw)
    if (direct) return direct
    const str = String(raw ?? '').trim().replace(/^\[+|\]+$/gu, '').trim()
    if (str.includes('|')) {
      return resolveUnitSingle(str.split('|')[0].trim())
    }
    return null
  }

  const resolvePersonSingle = buildLookupTable(scene.people ?? [], { allowStripArticle: false })
  const resolvePlaceSingle = buildLookupTable(scene.places ?? [], { allowStripArticle: true })

  // Expands array or comma/semicolon-separated IDs/labels only when single lookup fails.
  const expandAndResolve = (raw, resolveSingle) => {
    if (Array.isArray(raw)) {
      const ids = []
      for (const item of raw) {
        const hit = resolveSingle(item)
        if (hit && !ids.includes(hit)) ids.push(hit)
      }
      return ids
    }
    const single = resolveSingle(raw)
    if (single) return [single]
    if (typeof raw === 'string' && /[,;]/u.test(raw)) {
      const parts = raw.split(/[,;]/u).map((part) => part.trim()).filter(Boolean)
      const ids = parts.map((part) => resolveSingle(part))
      if (ids.length > 0 && ids.every(Boolean)) return [...new Set(ids)]
    }
    return []
  }

  return {
    resolveUnit,
    resolvePerson: resolvePersonSingle,
    resolvePlace: resolvePlaceSingle,
    resolvePeople: (raw) => expandAndResolve(raw, resolvePersonSingle),
    resolvePlaces: (raw) => expandAndResolve(raw, resolvePlaceSingle),
    unitOrder,
    unitById,
    personLabel: (id) => scene.people?.find((p) => p.id === id)?.label ?? id,
    placeLabel: (id) => scene.places?.find((p) => p.id === id)?.label ?? id,
  }
}

export function normalizeRole(raw, { allowLegacyTravelsTo = false } = {}) {
  const token = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/gu, '-')
  if (ALL_ROLE_SET.has(token)) return token
  if (token === 'passed-through' || token === 'pass-through') return 'passes-through'
  if (token === 'depart-from') return 'departed-from'
  if (token === 'arrive-at') return 'arrived-at'
  if (allowLegacyTravelsTo && token === LEGACY_TRAVEL_ROLE) return LEGACY_TRAVEL_ROLE
  return null
}

export function normalizeFrame(raw, { defaultFrame = 'current' } = {}) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return defaultFrame
  const token = String(raw).trim().toLowerCase()
  if (ACCEPTED_FRAME_SET.has(token)) return token
  if (token === 'past' || token === 'recollection' || token === 'retrospective') return 'flashback'
  if (token === 'present' || token === 'narrative' || token === 'actual') return 'current'
  if (token === 'plan' || token === 'planned' || token === 'prophecy' || token === 'command') return 'future'
  if (token === 'conditional' || token === 'counterfactual' || token === 'negated' || token === 'unreal') return 'hypothetical'
  return null
}

export function normalizeConfidence(raw) {
  const token = String(raw ?? '').trim().toLowerCase()
  return CONFIDENCE_SET.has(token) ? token : 'medium'
}

/** Whether a prediction represents an actual physical presence claim (active role + active frame). */
export function isPhysicalPresenceClaim(pred) {
  if (!pred) return false
  const rolePhysical = PHYSICAL_ROLE_SET.has(pred.role) || pred.role === LEGACY_TRAVEL_ROLE
  const frameActive = ACTIVE_FRAME_SET.has(pred.frame ?? 'current')
  return rolePhysical && frameActive
}

const DEDUP_ROLE_RANK = Object.freeze({
  'departed-from': 5,
  'arrived-at': 5,
  'passes-through': 5,
  'located-at': 4,
  'travels-to': 4,
  'origin-of': 2,
  'mentioned-with': 1,
})

const DEDUP_CONF_RANK = Object.freeze({ high: 3, medium: 2, low: 1 })

/** Deduplicates predictions by `(unit, person, place)` keeping the strongest/earliest claim. */
export function deduplicatePredictions(predictions) {
  const bestByKey = new Map()
  const orderedKeys = []
  for (const pred of predictions) {
    const key = `${pred.unit}\0${pred.person}\0${pred.place}`
    const existing = bestByKey.get(key)
    if (!existing) {
      bestByKey.set(key, pred)
      orderedKeys.push(key)
      continue
    }
    const existingPhys = isPhysicalPresenceClaim(existing) ? 1 : 0
    const nextPhys = isPhysicalPresenceClaim(pred) ? 1 : 0
    const existingScore = existingPhys * 100 + (DEDUP_ROLE_RANK[existing.role] ?? 0) * 10 + (DEDUP_CONF_RANK[existing.confidence] ?? 0)
    const nextScore = nextPhys * 100 + (DEDUP_ROLE_RANK[pred.role] ?? 0) * 10 + (DEDUP_CONF_RANK[pred.confidence] ?? 0)
    if (nextScore > existingScore) {
      bestByKey.set(key, pred)
    }
  }
  return orderedKeys.map((key) => bestByKey.get(key))
}

function normalizePlaceMatchText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’‘`]/gu, "'")
    .replace(/(?<![\p{L}\p{N}])hierusalem/gu, 'ierusalem')
    .replace(/j/gu, 'i')
    .replace(/v/gu, 'u')
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Deterministically detects which roster places appear in a single unit's text using strictly
 * `place.label` and `place.aliases` (zero gold/trap leakage), with case-insensitive Unicode
 * word-boundary matching, simple English/Norwegian inflections (`'s`, `’s`, `s`, `et`, `en`, `ne`),
 * and Early Modern spelling normalization (`I/J`, `U/V`, `Hierusalem -> Ierusalem`).
 * Returns canonical `place.id`s ordered by earliest match position in `unitText` (tie-breaking by roster order).
 */
export function detectUnitPlaces(unitText, places) {
  const normText = normalizePlaceMatchText(unitText)
  if (!normText.trim() || !Array.isArray(places) || places.length === 0) return []

  const hits = []
  const seenIds = new Set()

  for (let idx = 0; idx < places.length; idx += 1) {
    const place = places[idx]
    if (!place?.id) continue
    const id = String(place.id)
    if (seenIds.has(id)) continue

    const rawForms = [place.label, ...(Array.isArray(place.aliases) ? place.aliases : [])]
    const normForms = [...new Set(
      rawForms
        .map((form) => normalizePlaceMatchText(form).replace(/\s+/gu, ' ').trim())
        .filter(Boolean),
    )]

    let earliestIndex = Infinity
    for (const form of normForms) {
      const pattern = escapeRegExp(form).replace(/[\s-]+/gu, '[\\s-]+')
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?:'s|s|et|en|ne)?(?![\\p{L}\\p{N}])`, 'u')
      const match = re.exec(normText)
      if (match && match.index < earliestIndex) {
        earliestIndex = match.index
      }
    }

    if (earliestIndex < Infinity) {
      seenIds.add(id)
      hits.push({ id, pos: earliestIndex, idx })
    }
  }

  hits.sort((a, b) => a.pos - b.pos || a.idx - b.idx)
  return hits.map((h) => h.id)
}

function buildScenePlaceDetectionMap(scene) {
  const map = new Map()
  for (const unit of scene.units ?? []) {
    map.set(unit.id, detectUnitPlaces(unit.text, scene.places ?? []))
  }
  return map
}

// ---- 4. Sliding window chunking & prompt formatting ---------------------------------------------------------

/**
 * Splits a scene's units into overlapping windows (`chunkSize` default 25, `overlap` default 3).
 * Each unit has a single primary owner chunk (`ownedUnitIds`) to avoid double-counting overlap context.
 */
export function chunkSceneUnits(units, { chunkSize = 25, overlap = 3 } = {}) {
  const list = Array.isArray(units) ? units : []
  if (list.length === 0) return []
  const size = Math.max(1, Math.floor(Number(chunkSize) || 25))
  const ov = Math.max(0, Math.min(size - 1, Math.floor(Number(overlap) || 0)))
  if (list.length <= size) {
    return [{
      chunkIndex: 0,
      startIndex: 0,
      endIndex: list.length,
      overlapPrefixCount: 0,
      units: list,
      ownedUnitIds: new Set(list.map((u) => u.id)),
    }]
  }
  const step = Math.max(1, size - ov)
  const chunks = []
  let ownedStart = 0
  for (let start = 0; start < list.length; start += step) {
    const end = Math.min(list.length, start + size)
    const slice = list.slice(start, end)
    const overlapPrefixCount = Math.max(0, ownedStart - start)
    const ownedUnitIds = new Set(slice.slice(overlapPrefixCount).map((u) => u.id))
    chunks.push({
      chunkIndex: chunks.length,
      startIndex: start,
      endIndex: end,
      overlapPrefixCount,
      units: slice,
      ownedUnitIds,
    })
    ownedStart = end
    if (end >= list.length) break
  }
  return chunks
}

export const DEFAULT_ROUND2_WINDOW_OPTIONS = Object.freeze({
  maxTargetUnits: 8,
  maxTargetWords: 750,
  contextUnits: 4,
})

/** Extracts the generic chapter/book prefix before the last `.` or `/` in a unit ID. */
export function unitChapterPrefix(unitId) {
  const id = String(unitId ?? '').trim()
  const lastSep = Math.max(id.lastIndexOf('.'), id.lastIndexOf('/'))
  return lastSep > 0 ? id.slice(0, lastSep) : ''
}

function countWords(text) {
  const trimmed = String(text ?? '').trim()
  return trimmed ? trimmed.split(/\s+/u).length : 0
}

/**
 * Splits `units` into non-overlapping `targetUnits` windows bounded by both unit count
 * (`maxTargetUnits`) and word count (`maxTargetWords`), splitting cleanly on discontinuous
 * chapter/book prefix jumps (comparing the prefix before the last `.` or `/`).
 * Each window receives up to `contextUnits` immediately preceding units from the SAME
 * continuous chapter/book prefix as read-only context. Never pre-filters target chunks.
 */
export function buildContextTargetWindows(
  units,
  {
    maxTargetUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits,
    maxTargetWords = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords,
    contextUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits,
  } = {},
) {
  const list = Array.isArray(units) ? units : []
  if (list.length === 0) return []

  const maxUnits = Math.max(1, Math.floor(Number(maxTargetUnits) || DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits))
  const maxWords = Math.max(1, Math.floor(Number(maxTargetWords) || DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords))
  const ctxLimit = contextUnits === undefined || contextUnits === null
    ? DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits
    : Math.max(0, Math.floor(Number(contextUnits) || 0))

  const windows = []
  let runStart = 0

  while (runStart < list.length) {
    const prefix = unitChapterPrefix(list[runStart]?.id)
    let runEnd = runStart + 1
    while (runEnd < list.length && unitChapterPrefix(list[runEnd]?.id) === prefix) {
      runEnd += 1
    }

    let cursor = runStart
    while (cursor < runEnd) {
      const chunkStart = cursor
      const targetUnits = []
      let targetWordCount = 0

      while (cursor < runEnd) {
        const words = countWords(list[cursor]?.text)
        if (targetUnits.length > 0 && (targetUnits.length >= maxUnits || targetWordCount + words > maxWords)) {
          break
        }
        targetUnits.push(list[cursor])
        targetWordCount += words
        cursor += 1
      }

      const ctxStart = Math.max(runStart, chunkStart - ctxLimit)
      const ctxSlice = ctxLimit > 0 ? list.slice(ctxStart, chunkStart) : []

      windows.push({
        windowIndex: windows.length,
        chapterPrefix: prefix,
        startIndex: chunkStart,
        endIndex: cursor,
        contextUnits: ctxSlice,
        targetUnits,
        targetWordCount,
        targetUnitIds: new Set(targetUnits.map((u) => u.id)),
      })
    }

    runStart = runEnd
  }

  return windows
}

function formatSceneHeader(scene) {
  const era = scene.setting && Number.isInteger(scene.setting.startYear) && Number.isInteger(scene.setting.endYear)
    ? `${formatHistoricalYear(scene.setting.startYear)}–${formatHistoricalYear(scene.setting.endYear)}`
    : null
  const bits = [
    scene.title ? `Work/Scene: ${scene.title}` : null,
    scene.language ? `Language: ${scene.language}` : null,
    scene.genre ? `Genre: ${scene.genre}` : null,
    era ? `Setting: ${era}` : null,
  ].filter(Boolean)
  return bits.join(' | ')
}

function formatEntityRoster(title, entities) {
  const lines = [`${title} (use exact id):`]
  for (const entry of entities ?? []) {
    const aliases = [...new Set((entry.aliases ?? []).map((a) => String(a ?? '').trim()).filter((a) => a && a !== entry.label))]
    const suffix = aliases.length > 0 ? ` (aliases: ${aliases.join(', ')})` : ''
    lines.push(`- ${entry.id}: ${entry.label}${suffix}`)
  }
  return lines.join('\n')
}

function formatCompactRoster(title, entities) {
  const lines = [`${title} (exact id):`]
  for (const entry of entities ?? []) {
    const aliases = [...new Set((entry.aliases ?? []).map((a) => String(a ?? '').trim()).filter((a) => a && a !== entry.label))]
    const suffix = aliases.length > 0 ? ` (${aliases.join(', ')})` : ''
    lines.push(`${entry.id}: ${entry.label}${suffix}`)
  }
  return lines.join('\n')
}

function formatUnitLines(header, units) {
  const lines = [header]
  for (const unit of units) {
    lines.push(`[${unit.id}] ${String(unit.text ?? '').replace(/\s+/gu, ' ').trim()}`)
  }
  return lines.join('\n')
}

function formatUnitsBlock(units) {
  return formatUnitLines('Units:', units)
}

// ---- 5. Prompt builders & parsers for P0–P5 -----------------------------------------------------------------

// --- P0-baseline-pair ---

/**
 * Extracts explicit same-unit `(person, place)` co-occurrence candidates for a scene using the exact
 * Wave 3 `extractCoOccurrences` matcher from `enrich-work-relations.mjs`.
 */
export function extractP0Candidates(scene) {
  const people = (scene.people ?? [])
    .map((entry) => {
      const matchNames = [...new Set([entry.label, ...(entry.aliases ?? [])]
        .map((form) => String(form ?? '').trim())
        .filter((form) => form.length > 0 && isNameForm(form)))]
      return { key: entry.id, label: entry.label, matchNames }
    })
    .filter((entry) => entry.matchNames.length > 0)

  const places = (scene.places ?? [])
    .map((entry) => {
      const matchNames = [...new Set([entry.label, ...(entry.aliases ?? [])]
        .map((form) => String(form ?? '').trim())
        .filter((form) => form.length > 0 && isNameForm(form)))]
      return { key: entry.id, label: entry.label, matchNames }
    })
    .filter((entry) => entry.matchNames.length > 0)

  const prefix = '__bench__/'
  const books = [{
    slug: '__bench__',
    units: (scene.units ?? []).map((unit) => ({ unit: unit.id, text: unit.text })),
  }]
  const raw = extractCoOccurrences(books, people, places, {
    locatedOnly: false,
    skipStandaloneBracketNotes: false,
  })
  return raw.map((candidate) => ({
    ...candidate,
    unit: candidate.unit.startsWith(prefix) ? candidate.unit.slice(prefix.length) : candidate.unit,
  }))
}

async function runP0BaselinePair(scene, { callLlm, batchSize = 16, maxTokens = 4096 }) {
  const candidates = extractP0Candidates(scene)
  const batches = []
  for (let i = 0; i < candidates.length; i += batchSize) {
    batches.push(candidates.slice(i, i + batchSize))
  }

  const callLogs = []
  const parseErrors = []
  const predictions = []
  const seqCounters = new Map()

  const batchResults = await Promise.all(batches.map(async (batch, batchIndex) => {
    const prompt = buildRelationBatchPrompt(batch, {
      language: scene.language || 'English',
      setting: scene.setting ?? null,
    })
    const res = await callLlm({ prompt, effort: 'none', maxTokens, stage: 'p0-batch', label: `${scene.id}#b${batchIndex}` })
    const { parsed: rawJson, error: jsonError } = extractJsonPayload(res.content)
    const validJson = Boolean(rawJson) && !res.error
    let verdicts = parseRelationBatchReply(res.content, batch.length)
    if (verdicts.size === 0 && rawJson) {
      verdicts = parseRelationBatchReply(JSON.stringify(rawJson), batch.length)
    }
    const validSchema = validJson && verdicts.size > 0
    if (!validSchema) {
      parseErrors.push({
        sceneId: scene.id,
        stage: 'p0-batch',
        chunk: batchIndex,
        error: res.error ?? jsonError ?? 'parsed 0 valid relation verdicts',
        finishReason: res.finishReason,
      })
    }
    callLogs.push({
      stage: 'p0-batch',
      validJson,
      validSchema,
      truncated: res.finishReason === 'length',
      failed: Boolean(res.error),
      usage: res.usage,
      latencyMs: res.latencyMs,
      reasoningChars: res.reasoningChars,
    })
    return { batch, verdicts }
  }))

  for (const { batch, verdicts } of batchResults) {
    for (let pos = 0; pos < batch.length; pos += 1) {
      const candidate = batch[pos]
      const verdict = verdicts.get(pos)
      if (!verdict) continue
      const counterKey = `${candidate.unit}\0${candidate.person}`
      const seq = (seqCounters.get(counterKey) ?? 0) + 1
      seqCounters.set(counterKey, seq)
      predictions.push({
        unit: candidate.unit,
        person: candidate.person,
        place: candidate.place,
        role: verdict.role,
        frame: 'current',
        seq,
        confidence: verdict.confidence,
      })
    }
  }

  return {
    predictions: deduplicatePredictions(predictions),
    callLogs,
    parseErrors,
    unresolvedOutputs: [],
  }
}

// --- P1-window-flat ---

export function buildP1Prompt(scene, chunkUnits) {
  return [
    'Extract person–place relationships from this sequential text passage.',
    formatSceneHeader(scene),
    '',
    formatEntityRoster('People', scene.people),
    '',
    formatEntityRoster('Places', scene.places),
    '',
    'Allowed roles:',
    '- "departed-from": the person leaves or departs from the place.',
    '- "arrived-at": the person travels to, enters, or arrives at the place.',
    '- "passes-through": the person passes through or crosses the place on the way elsewhere.',
    '- "located-at": the person is physically present, staying, living, or acting at the place.',
    '- "origin-of": the place is named as the person\'s birthplace, homeland, epithet, or title (e.g. "X of Y") without physical presence there in this unit.',
    '- "mentioned-with": the person and place co-occur without physical presence or movement (e.g. dialogue mention, comparison, hearsay).',
    '',
    'Allowed frames:',
    '- "current": happening now in the main narrative timeline.',
    '- "flashback": a narrator or speaker recounts past physical travels or presence.',
    '- "future": a prophecy, command, plan, or intended journey not yet taken.',
    '- "hypothetical": conditional, negated, or imagined presence/movement.',
    '',
    'Use exact unit, person, and place IDs from the lists above. Set "seq" (1, 2, 3...) to the chronological order of places for that person within the same unit. Set "confidence" to "high", "medium", or "low".',
    'Answer with JSON only:',
    '{"relations":[{"unit":"unitId","person":"personId","place":"placeId","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","frame":"current|flashback|future|hypothetical","seq":1,"confidence":"high|medium|low"}]}',
    '',
    formatUnitsBlock(chunkUnits),
  ].join('\n')
}

// --- Shared domain-general rules & zero-leakage fictional few-shot examples (used by P2, P3, P4, P4b) ---

const DOMAIN_GENERAL_RULES = [
  'Rules:',
  '1. Grammatical subject ownership: attribute physical presence/movement ONLY to the person(s) actually performing or undergoing it. If Actor A speaks/preaches/writes about Person B while at Place P, Actor A is "located-at" P while Person B is "mentioned-with" P (NOT present). Reject subordinate "that"/"which"/"who" clauses belonging to a different subject.',
  '2. Pronoun & elided-subject coreference: track active actors across consecutive units and resolve pronouns (he, she, they, we, I; Norwegian han, hun, de, vi, jeg; etc.) and elided subjects back to the exact person ID(s) from earlier units. Match both canonical labels and archaic/variant aliases listed in the rosters.',
  '3. Multi-place legs & ordering: when a person moves across multiple places in one unit, emit each leg in chronological travel order with increasing "seq": "departed-from" (seq:1) -> "passes-through" (seq:2) -> "arrived-at" (seq:3). Use "located-at" for stationary presence or action.',
  '4. Temporal/modal frames: use "current" for events happening now in the scene; "flashback" when a narrator or speaker recounts real past travels/presence; "future" for prophecies, dream commands, letters of intent, or planned journeys not yet taken; "hypothetical" for negated, conditional, or imagined travel.',
  '5. Non-presence traps: label origin epithets and titles ("Marcus of Verona", "King of Capua") as "origin-of", never "located-at"; label epistle/letter greetings ("Elena to the citizens in Ravenna") as "mentioned-with"; label historical comparisons or hearsay about another traveler\'s route as "mentioned-with" for the narrator.',
  '6. Unit grounding: emit relations ONLY for places explicitly named (via canonical label or alias) in that unit. Do not repeat a previous unit\'s place on units that name no place.',
].join('\n')

// Zero-leakage generic fictional examples (Marcus, Elena, Tomas; Ostia, Tiber, Capua, Verona, Ravenna).
const P2_FEW_SHOT_EXAMPLES = [
  'Mini-examples (fictional):',
  'Ex1 (multi-hop order + cross-unit pronoun + origin epithet):',
  'People: marcus (Marcus) | Places: ostia (Ostia), tiber (Tiber), capua (Capua), ravenna (Ravenna), verona (Verona)',
  '[ex1/1] Marcus left Ostia, crossed the Tiber, and reached Capua.',
  '[ex1/2] The next morning he sailed to Ravenna, where a herald cried, "Marcus of Verona!"',
  '-> {"relations":[{"unit":"ex1/1","person":"marcus","place":"ostia","role":"departed-from","frame":"current","seq":1,"confidence":"high"},{"unit":"ex1/1","person":"marcus","place":"tiber","role":"passes-through","frame":"current","seq":2,"confidence":"high"},{"unit":"ex1/1","person":"marcus","place":"capua","role":"arrived-at","frame":"current","seq":3,"confidence":"high"},{"unit":"ex1/2","person":"marcus","place":"ravenna","role":"arrived-at","frame":"current","seq":1,"confidence":"high"},{"unit":"ex1/2","person":"marcus","place":"verona","role":"origin-of","frame":"current","seq":2,"confidence":"high"}]}',
  '',
  'Ex2 (wrong subject + future command + letter greeting):',
  'People: elena (Elena), tomas (Tomas) | Places: capua (Capua), ostia (Ostia), ravenna (Ravenna)',
  '[ex2/1] In Capua, Elena testified about Tomas. That night a voice told her, "Flee to Ostia."',
  '[ex2/2] Elena, messenger of Tomas, to the elders in Ravenna: peace be with you.',
  '-> {"relations":[{"unit":"ex2/1","person":"elena","place":"capua","role":"located-at","frame":"current","seq":1,"confidence":"high"},{"unit":"ex2/1","person":"tomas","place":"capua","role":"mentioned-with","frame":"current","seq":1,"confidence":"high"},{"unit":"ex2/1","person":"elena","place":"ostia","role":"arrived-at","frame":"future","seq":2,"confidence":"high"},{"unit":"ex2/2","person":"elena","place":"ravenna","role":"mentioned-with","frame":"current","seq":1,"confidence":"high"},{"unit":"ex2/2","person":"tomas","place":"ravenna","role":"mentioned-with","frame":"current","seq":1,"confidence":"high"}]}',
  '',
  'Ex3 (narrator flashback vs current setting):',
  'People: marcus (Marcus) | Places: ravenna (Ravenna), ostia (Ostia), verona (Verona)',
  '[ex3/1] Seated in the hall at Ravenna, Marcus began his story.',
  '[ex3/2] "Long ago storm winds drove me from Ostia to Verona."',
  '-> {"relations":[{"unit":"ex3/1","person":"marcus","place":"ravenna","role":"located-at","frame":"current","seq":1,"confidence":"high"},{"unit":"ex3/2","person":"marcus","place":"ostia","role":"departed-from","frame":"flashback","seq":1,"confidence":"high"},{"unit":"ex3/2","person":"marcus","place":"verona","role":"arrived-at","frame":"flashback","seq":2,"confidence":"high"}]}',
].join('\n')

export function buildP2Prompt(scene, chunkUnits) {
  return [
    'Extract person–place relationships from this sequential text passage.',
    formatSceneHeader(scene),
    '',
    DOMAIN_GENERAL_RULES,
    '',
    P2_FEW_SHOT_EXAMPLES,
    '',
    'Now analyze the real passage below using ONLY the IDs in the rosters.',
    formatEntityRoster('People', scene.people),
    '',
    formatEntityRoster('Places', scene.places),
    '',
    'Answer with JSON only:',
    '{"relations":[{"unit":"unitId","person":"personId","place":"placeId","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","frame":"current|flashback|future|hypothetical","seq":1,"confidence":"high|medium|low"}]}',
    '',
    formatUnitsBlock(chunkUnits),
  ].join('\n')
}

export function parseFlatRelationsReply(reply, resolvers, { sceneId = '' } = {}) {
  const { parsed, strict, error } = extractJsonPayload(reply)
  if (!parsed) {
    return { validJson: false, validSchema: false, predictions: [], unresolved: [], error }
  }
  const list = Array.isArray(parsed.relations)
    ? parsed.relations
    : Array.isArray(parsed)
      ? parsed
      : null
  if (!list) {
    return { validJson: true, validSchema: false, predictions: [], unresolved: [], error: 'missing relations array' }
  }
  const predictions = []
  const unresolved = []
  const seqCounters = new Map()

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const unit = resolvers.resolveUnit(item.unit)
    const people = resolvers.resolvePeople(item.person ?? item.actor)
    const places = resolvers.resolvePlaces(item.place)
    const role = normalizeRole(item.role)
    const frame = normalizeFrame(item.frame, { defaultFrame: 'current' })
    const confidence = normalizeConfidence(item.confidence)

    if (!unit || people.length === 0 || places.length === 0 || !role || !frame) {
      unresolved.push({
        sceneId,
        raw: item,
        reason: [
          !unit ? `unknown unit:${item.unit}` : null,
          people.length === 0 ? `unknown person:${item.person ?? item.actor}` : null,
          places.length === 0 ? `unknown place:${item.place}` : null,
          !role ? `invalid role:${item.role}` : null,
          !frame ? `invalid frame:${item.frame}` : null,
        ].filter(Boolean).join(', '),
      })
      continue
    }

    const explicitSeq = Number(item.seq)
    for (const person of people) {
      for (const place of places) {
        const counterKey = `${unit}\0${person}`
        const nextAuto = (seqCounters.get(counterKey) ?? 0) + 1
        const seq = Number.isFinite(explicitSeq) && explicitSeq > 0 ? explicitSeq : nextAuto
        seqCounters.set(counterKey, Math.max(nextAuto, seq))
        predictions.push({ unit, person, place, role, frame, seq, confidence })
      }
    }
  }

  return { validJson: true, validSchema: true, strict, predictions, unresolved, error: null }
}

// --- P3-window-events (also used by P4-window-events-low & P5 Pass 1) ---

const P3_FEW_SHOT_EXAMPLES = [
  'Mini-examples (fictional):',
  'Ex1 (multi-hop + cross-unit pronoun + origin epithet):',
  'People: marcus (Marcus) | Places: ostia (Ostia), tiber (Tiber), capua (Capua), ravenna (Ravenna), verona (Verona)',
  '[ex1/1] Marcus left Ostia, crossed the Tiber, and reached Capua.',
  '[ex1/2] The next morning he sailed to Ravenna, where a herald cried, "Marcus of Verona!"',
  '-> {"units":[{"unit":"ex1/1","active_location":"capua","events":[{"actor":"marcus","verb":"left","role":"departed-from","place":"ostia","frame":"current","seq":1,"confidence":"high"},{"actor":"marcus","verb":"crossed","role":"passes-through","place":"tiber","frame":"current","seq":2,"confidence":"high"},{"actor":"marcus","verb":"reached","role":"arrived-at","place":"capua","frame":"current","seq":3,"confidence":"high"}]},{"unit":"ex1/2","active_location":"ravenna","events":[{"actor":"marcus","verb":"sailed to","role":"arrived-at","place":"ravenna","frame":"current","seq":1,"confidence":"high"},{"actor":"marcus","verb":"called of","role":"origin-of","place":"verona","frame":"current","seq":2,"confidence":"high"}]}]}',
  '',
  'Ex2 (wrong subject + future command + letter greeting):',
  'People: elena (Elena), tomas (Tomas) | Places: capua (Capua), ostia (Ostia), ravenna (Ravenna)',
  '[ex2/1] In Capua, Elena testified about Tomas. That night a voice told her, "Flee to Ostia."',
  '[ex2/2] Elena, messenger of Tomas, to the elders in Ravenna: peace be with you.',
  '-> {"units":[{"unit":"ex2/1","active_location":"capua","events":[{"actor":"elena","verb":"testified in","role":"located-at","place":"capua","frame":"current","seq":1,"confidence":"high"},{"actor":"tomas","verb":"spoken of","role":"mentioned-with","place":"capua","frame":"current","seq":1,"confidence":"high"},{"actor":"elena","verb":"told to flee","role":"arrived-at","place":"ostia","frame":"future","seq":2,"confidence":"high"}]},{"unit":"ex2/2","active_location":null,"events":[{"actor":"elena","verb":"wrote to","role":"mentioned-with","place":"ravenna","frame":"current","seq":1,"confidence":"high"},{"actor":"tomas","verb":"named in greeting","role":"mentioned-with","place":"ravenna","frame":"current","seq":1,"confidence":"high"}]}]}',
  '',
  'Ex3 (narrator flashback vs current hall):',
  'People: marcus (Marcus) | Places: ravenna (Ravenna), ostia (Ostia), verona (Verona)',
  '[ex3/1] Seated in the hall at Ravenna, Marcus began his story.',
  '[ex3/2] "Long ago storm winds drove me from Ostia to Verona."',
  '-> {"units":[{"unit":"ex3/1","active_location":"ravenna","events":[{"actor":"marcus","verb":"seated in","role":"located-at","place":"ravenna","frame":"current","seq":1,"confidence":"high"}]},{"unit":"ex3/2","active_location":"ravenna","events":[{"actor":"marcus","verb":"driven from","role":"departed-from","place":"ostia","frame":"flashback","seq":1,"confidence":"high"},{"actor":"marcus","verb":"driven to","role":"arrived-at","place":"verona","frame":"flashback","seq":2,"confidence":"high"}]}]}',
].join('\n')

export function buildP3Prompt(scene, chunkUnits) {
  return [
    'Extract a structured Chain-of-Events log of person–place events from this sequential text passage.',
    'For every event, identify the grammatical "actor" and exact 1–3 word action "verb" BEFORE choosing "role" and "place".',
    'Track the scene\'s current narrative location in "active_location" (placeId or null), while emitting "events" ONLY for places explicitly named in that unit (you may omit units with no roster places, or emit them with "events": []).',
    formatSceneHeader(scene),
    '',
    DOMAIN_GENERAL_RULES,
    '',
    P3_FEW_SHOT_EXAMPLES,
    '',
    'Now analyze the real passage below using ONLY the IDs in the rosters.',
    formatEntityRoster('People', scene.people),
    '',
    formatEntityRoster('Places', scene.places),
    '',
    'Answer with JSON only:',
    '{"units":[{"unit":"unitId","active_location":"placeId|null","events":[{"actor":"personId","verb":"1-3 words","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","place":"placeId","frame":"current|flashback|future|hypothetical","seq":1,"confidence":"high|medium|low"}]}]}',
    '',
    formatUnitsBlock(chunkUnits),
  ].join('\n')
}

export function parseEventsReply(reply, resolvers, { sceneId = '' } = {}) {
  const { parsed, strict, error } = extractJsonPayload(reply)
  if (!parsed) {
    return { validJson: false, validSchema: false, predictions: [], unresolved: [], error }
  }
  if (!Array.isArray(parsed.units)) {
    return { validJson: true, validSchema: false, predictions: [], unresolved: [], error: 'missing units array' }
  }
  const predictions = []
  const unresolved = []
  const seqCounters = new Map()

  for (const unitBlock of parsed.units) {
    if (!unitBlock || typeof unitBlock !== 'object') continue
    const unit = resolvers.resolveUnit(unitBlock.unit)
    const events = Array.isArray(unitBlock.events) ? unitBlock.events : []
    if (!unit) {
      if (events.length > 0) {
        unresolved.push({ sceneId, raw: unitBlock, reason: `unknown unit:${unitBlock.unit}` })
      }
      continue
    }
    for (const event of events) {
      if (!event || typeof event !== 'object') continue
      const people = resolvers.resolvePeople(event.actor ?? event.person)
      const places = resolvers.resolvePlaces(event.place)
      const role = normalizeRole(event.role)
      const frame = normalizeFrame(event.frame, { defaultFrame: 'current' })
      const confidence = normalizeConfidence(event.confidence)
      const verb = typeof event.verb === 'string' ? event.verb.trim() : null

      if (people.length === 0 || places.length === 0 || !role || !frame) {
        unresolved.push({
          sceneId,
          unit,
          raw: event,
          reason: [
            people.length === 0 ? `unknown actor:${event.actor ?? event.person}` : null,
            places.length === 0 ? `unknown place:${event.place}` : null,
            !role ? `invalid role:${event.role}` : null,
            !frame ? `invalid frame:${event.frame}` : null,
          ].filter(Boolean).join(', '),
        })
        continue
      }

      const explicitSeq = Number(event.seq)
      for (const person of people) {
        for (const place of places) {
          const counterKey = `${unit}\0${person}`
          const nextAuto = (seqCounters.get(counterKey) ?? 0) + 1
          const seq = Number.isFinite(explicitSeq) && explicitSeq > 0 ? explicitSeq : nextAuto
          seqCounters.set(counterKey, Math.max(nextAuto, seq))
          predictions.push({
            unit,
            person,
            place,
            role,
            frame,
            seq,
            confidence,
            ...(verb ? { verb } : {}),
          })
        }
      }
    }
  }

  return { validJson: true, validSchema: true, strict, predictions, unresolved, error: null }
}

// --- Shared sliding-window runner for P1, P2, P3, P4, P4b ---

async function runWindowStrategy(scene, {
  callLlm,
  buildPrompt,
  parseReply,
  effort,
  maxTokens,
  chunkSize = 25,
  overlap = 3,
  stage = 'window',
}) {
  const resolvers = createSceneResolvers(scene)
  const chunks = chunkSceneUnits(scene.units ?? [], { chunkSize, overlap })
  const callLogs = []
  const parseErrors = []
  const unresolvedOutputs = []

  const chunkOutputs = await Promise.all(chunks.map(async (chunk) => {
    const prompt = buildPrompt(scene, chunk.units)
    const res = await callLlm({ prompt, effort, maxTokens, stage, label: `${scene.id}#c${chunk.chunkIndex}` })
    const parsed = res.error
      ? { validJson: false, validSchema: false, predictions: [], unresolved: [], error: res.error }
      : parseReply(res.content, resolvers, { sceneId: scene.id })

    if (!parsed.validSchema) {
      parseErrors.push({
        sceneId: scene.id,
        stage,
        chunk: chunk.chunkIndex,
        error: parsed.error ?? 'schema invalid',
        finishReason: res.finishReason,
      })
    }
    callLogs.push({
      stage,
      validJson: parsed.validJson,
      validSchema: parsed.validSchema,
      truncated: res.finishReason === 'length',
      failed: Boolean(res.error),
      usage: res.usage,
      latencyMs: res.latencyMs,
      reasoningChars: res.reasoningChars,
    })
    return { chunk, parsed }
  }))

  // Keep predictions for each chunk's owned units; fall back to overlap chunk only if owner chunk failed schema parse.
  const failedOwnerUnits = new Set()
  for (const { chunk, parsed } of chunkOutputs) {
    if (!parsed.validSchema) {
      for (const unitId of chunk.ownedUnitIds) failedOwnerUnits.add(unitId)
    }
  }

  const merged = []
  for (const { chunk, parsed } of chunkOutputs) {
    for (const item of parsed.unresolved) unresolvedOutputs.push(item)
    for (const pred of parsed.predictions) {
      if (chunk.ownedUnitIds.has(pred.unit) || failedOwnerUnits.has(pred.unit)) {
        merged.push(pred)
      }
    }
  }

  return {
    predictions: deduplicatePredictions(merged),
    callLogs,
    parseErrors,
    unresolvedOutputs,
  }
}

// --- P5-two-stage-verify ---

function surroundingUnits(units, unitIndex, windowLen = 3) {
  if (!Array.isArray(units) || units.length === 0 || unitIndex < 0) return []
  if (units.length <= windowLen) return units
  let start = unitIndex - 1
  if (start < 0) start = 0
  if (start + windowLen > units.length) start = units.length - windowLen
  return units.slice(start, start + windowLen)
}

export function buildP5VerifyPrompt(scene, claimsBatch, resolvers) {
  const lines = [
    'Verify each candidate physical person–place claim against its 3-unit surrounding context.',
    formatSceneHeader(scene),
    '',
    'For each item, verify whether <person> is truly physically at or moving with respect to <place> in the target unit marked ">>>":',
    '- Demote to "mentioned-with" (keep: false) if the location belongs to a DIFFERENT grammatical subject (wrong subject), is a letter/epistle greeting, dialogue hearsay, or a historical comparison.',
    '- Demote to "origin-of" (keep: false) if the place is only an origin epithet, hometown, or title ("X of Y", "King of Y") without physical presence in the target unit.',
    '- Set frame to "future" (keep: false) if it is a prophecy, dream command, plan, or intended travel not yet executed; set frame to "hypothetical" (keep: false) if negated or conditional.',
    '- Keep (keep: true) if the person is truly physically present or moving there — and correct "role" (departed-from | arrived-at | passes-through | located-at) or "frame" (current | flashback) if needed. Preserve the proposed "seq" unless the chronological order of multiple places in the same unit is clearly wrong.',
    '',
    'Answer with JSON only:',
    '{"verdicts":[{"id":0,"keep":true,"role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","frame":"current|flashback|future|hypothetical","seq":1,"reason":"brief reason"}]}',
    '',
    'Claims to verify:',
  ]

  for (const [idx, claim] of claimsBatch.entries()) {
    const uIdx = resolvers.unitOrder.get(claim.unit) ?? -1
    const ctx = surroundingUnits(scene.units ?? [], uIdx, 3)
    const personName = resolvers.personLabel(claim.person)
    const placeName = resolvers.placeLabel(claim.place)
    const verbHint = claim.verb ? ` | verb="${claim.verb}"` : ''
    lines.push(`--- Item ${idx} ---`)
    lines.push(`Claim: person=${claim.person} (${personName}) | place=${claim.place} (${placeName}) | unit=${claim.unit} | proposed role=${claim.role}, frame=${claim.frame}, seq=${claim.seq}${verbHint}`)
    lines.push('Context:')
    for (const u of ctx) {
      const marker = u.id === claim.unit ? '>>> ' : '    '
      lines.push(`${marker}[${u.id}] ${String(u.text ?? '').replace(/\s+/gu, ' ').trim()}`)
    }
  }
  return lines.join('\n')
}

export function parseVerifyReply(reply, expectedLength) {
  const { parsed, strict, error } = extractJsonPayload(reply)
  if (!parsed) return { validJson: false, validSchema: false, verdicts: new Map(), error }
  const list = Array.isArray(parsed.verdicts)
    ? parsed.verdicts
    : Array.isArray(parsed)
      ? parsed
      : null
  if (!list) return { validJson: true, validSchema: false, verdicts: new Map(), error: 'missing verdicts array' }

  const verdicts = new Map()
  for (const [pos, entry] of list.entries()) {
    if (!entry || typeof entry !== 'object') continue
    const id = Number.isInteger(entry.id) ? entry.id : (list.length === expectedLength ? pos : -1)
    if (id < 0 || id >= expectedLength) continue
    const keep = typeof entry.keep === 'boolean' ? entry.keep : null
    const role = normalizeRole(entry.role)
    const frame = normalizeFrame(entry.frame, { defaultFrame: null })
    const seq = Number.isFinite(Number(entry.seq)) && Number(entry.seq) > 0 ? Number(entry.seq) : null
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : null
    verdicts.set(id, { keep, role, frame, seq, reason })
  }
  return { validJson: true, validSchema: verdicts.size > 0 || expectedLength === 0, strict, verdicts, error: null }
}

async function runP5TwoStageVerify(scene, {
  callLlm,
  chunkSize = 25,
  overlap = 3,
  verifyBatchSize = 8,
  maxTokens = 4096,
  verifyMaxTokens = 8192,
}) {
  // Pass 1: high-recall P3-window-events with effort: 'none'.
  const pass1 = await runWindowStrategy(scene, {
    callLlm,
    buildPrompt: buildP3Prompt,
    parseReply: parseEventsReply,
    effort: 'none',
    maxTokens,
    chunkSize,
    overlap,
    stage: 'pass1-events',
  })

  const resolvers = createSceneResolvers(scene)
  const physicalClaims = []
  const passthrough = []
  for (const pred of pass1.predictions) {
    if (PHYSICAL_ROLE_SET.has(pred.role)) physicalClaims.push(pred)
    else passthrough.push(pred)
  }

  if (physicalClaims.length === 0) {
    return pass1
  }

  const batches = []
  for (let i = 0; i < physicalClaims.length; i += verifyBatchSize) {
    batches.push(physicalClaims.slice(i, i + verifyBatchSize))
  }

  const callLogs = [...pass1.callLogs]
  const parseErrors = [...pass1.parseErrors]
  const verified = []

  const verifyResults = await Promise.all(batches.map(async (batch, batchIndex) => {
    const prompt = buildP5VerifyPrompt(scene, batch, resolvers)
    const res = await callLlm({
      prompt,
      effort: 'low',
      maxTokens: verifyMaxTokens,
      stage: 'pass2-verify',
      label: `${scene.id}#v${batchIndex}`,
    })
    const parsed = res.error
      ? { validJson: false, validSchema: false, verdicts: new Map(), error: res.error }
      : parseVerifyReply(res.content, batch.length)

    if (!parsed.validSchema) {
      parseErrors.push({
        sceneId: scene.id,
        stage: 'pass2-verify',
        chunk: batchIndex,
        error: parsed.error ?? 'verify schema invalid',
        finishReason: res.finishReason,
      })
    }
    callLogs.push({
      stage: 'pass2-verify',
      validJson: parsed.validJson,
      validSchema: parsed.validSchema,
      truncated: res.finishReason === 'length',
      failed: Boolean(res.error),
      usage: res.usage,
      latencyMs: res.latencyMs,
      reasoningChars: res.reasoningChars,
    })
    return { batch, verdicts: parsed.verdicts }
  }))

  for (const { batch, verdicts } of verifyResults) {
    for (let i = 0; i < batch.length; i += 1) {
      const claim = batch[i]
      const verdict = verdicts.get(i)
      if (!verdict) {
        verified.push(claim)
        continue
      }
      let nextRole = verdict.role ?? claim.role
      let nextFrame = verdict.frame ?? claim.frame
      const nextSeq = verdict.seq ?? claim.seq
      // If verifier explicitly rejected physical presence without changing role/frame, demote cleanly.
      if (verdict.keep === false && PHYSICAL_ROLE_SET.has(nextRole) && ACTIVE_FRAME_SET.has(nextFrame)) {
        nextRole = 'mentioned-with'
      }
      verified.push({
        ...claim,
        role: nextRole,
        frame: nextFrame,
        seq: nextSeq,
        ...(verdict.reason ? { verifyReason: verdict.reason } : {}),
      })
    }
  }

  return {
    predictions: deduplicatePredictions([...passthrough, ...verified]),
    callLogs,
    parseErrors,
    unresolvedOutputs: pass1.unresolvedOutputs,
  }
}

// --- Round 2 Strategies: P6-ctx-focused-none, P7-ctx-focused-low, P8-ctx-grounded-none, P9-ctx-grounded-low ---

const ROUND2_RULES = [
  'Rules:',
  '1. Explicit place anchor: Emit an entry for target unit [U] ONLY when that place (by name, alias, archaic spelling variant such as early-modern I/J or U/V forms, or inflected/possessive/localized form such as "Bergens" or "Ostia\'s") is explicitly mentioned INSIDE unit [U] itself. NEVER carry over a place onto later units that do not mention that place.',
  '2. Physical events & origin only: Emit ONLY "departed-from", "arrived-at", "passes-through", "located-at", or "origin-of". OMIT merely mentioned places, future plans/dreams/prophecies, hypotheticals, epistle/letter greetings, negated/failed arrivals ("did not come"), and comparisons. NEVER use "future" as a "role".',
  '3. Strict subject ownership: Attribute a place ONLY to the grammatical actor(s) physically there or moving. Never attach a place from a relative clause ("citizens who dwelt in Verona"), a different clause\'s subject ("Tomas came from Capua ... spoke of Marcus"), or a greeting ("to the elders in Ravenna") to another person mentioned nearby.',
  '4. Pronouns, groups, attrition & secondary people: Resolve he/she/they/we/I/vi/jeg/de using CONTEXT and earlier units. When a group moves ("they entered Capua", "vi kom til Bergen"), emit for EACH named roster person currently in that group — and DROP anyone who stayed behind or parted ways earlier! Also extract physical events for secondary characters, quoted speakers (e.g. a quoted diary/letter where "I"/"we" is that speaker, not the book\'s author), and earlier explorers or historical figures.',
  '5. Multi-leg order & appositives: When one unit describes movement from A (via B) to C, emit SEPARATE entries with s: 1, 2, 3 ("departed-from" A s:1, "passes-through" B s:2, "arrived-at" C s:3). When a unit names both a town and its region together ("Ostia, a port of Latium"; "Verona, city of Venetia"), emit BOTH explicitly named places if both are in PLACES.',
  '6. "current" vs "flashback": f:"current" is the main storyline of the text, EVEN in past-tense or first-person memoir ("I sailed from Oslo", "vi drog fra Bergen"). Use f:"flashback" ONLY for an embedded recollection or backstory of an EARLIER journey/presence told from a different scene or time (e.g. a speaker recounting a past voyage while sitting elsewhere, or a historical note about an earlier explorer). ALWAYS extract real past presence/travel from recollections with f:"flashback" — do not skip flashbacks.',
  '7. Strict IDs: Use ONLY exact "id" strings from PEOPLE and PLACES, and exact unit IDs from TARGET UNITS.',
].join('\n')

// Zero-leakage generic fictional few-shot examples (marcus, elena, tomas, lucia; ostia, capua, ravenna, verona, tiber).
const P6_FEW_SHOT_EXAMPLES = [
  'Examples (fictional):',
  'Ex1 (multi-leg + group pronoun + attrition; DO NOT emit for CONTEXT):',
  'PEOPLE: marcus: Marcus | elena: Elena | tomas: Tomas',
  'PLACES: ostia: Ostia | capua: Capua | tiber: Tiber | ravenna: Ravenna',
  'CONTEXT: [ex1/1] Marcus, Tomas, and Elena reached Ostia, where Elena stayed behind to guard the ship.',
  'TARGET: [ex1/2] The next dawn they departed from Capua through the Tiber valley to Ravenna.',
  '-> {"r":[{"u":"ex1/2","p":"marcus","l":"capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"marcus","l":"tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"marcus","l":"ravenna","role":"arrived-at","f":"current","s":3},{"u":"ex1/2","p":"tomas","l":"capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"tomas","l":"tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"tomas","l":"ravenna","role":"arrived-at","f":"current","s":3}]}',
  '',
  'Ex2 (wrong-subject trap + quoted speaker flashback + omit future plan):',
  'PEOPLE: tomas: Tomas | marcus: Marcus',
  'PLACES: verona: Verona | ravenna: Ravenna | ostia: Ostia',
  'TARGET: [ex2/1] Tomas, who lived in Verona, told Marcus he hoped to visit Ravenna, saying, "Last winter I sailed to Ostia."',
  '-> {"r":[{"u":"ex2/1","p":"tomas","l":"verona","role":"located-at","f":"current","s":1},{"u":"ex2/1","p":"tomas","l":"ostia","role":"arrived-at","f":"flashback","s":2}]}',
  '',
  'Ex3 (origin epithet vs current location + no carry-over onto later unit):',
  'PEOPLE: marcus: Marcus | lucia: Lucia',
  'PLACES: ostia: Ostia | capua: Capua',
  'TARGET:',
  '[ex3/1] Marcus of Ostia met Lucia in Capua.',
  '[ex3/2] Then they spoke until nightfall.',
  '-> {"r":[{"u":"ex3/1","p":"marcus","l":"ostia","role":"origin-of","f":"current","s":1},{"u":"ex3/1","p":"marcus","l":"capua","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"lucia","l":"capua","role":"located-at","f":"current","s":1}]}',
].join('\n')

const P8_FEW_SHOT_EXAMPLES = [
  'Examples (fictional):',
  'Ex1 (multi-leg + group pronoun + attrition; DO NOT emit for CONTEXT):',
  'PEOPLE: marcus: Marcus | elena: Elena | tomas: Tomas',
  'PLACES: ostia: Ostia | capua: Capua | tiber: Tiber | ravenna: Ravenna',
  'CONTEXT: [ex1/1] Marcus, Tomas, and Elena reached Ostia, where Elena stayed behind to guard the ship.',
  'TARGET: [ex1/2] The next dawn they departed from Capua through the Tiber valley to Ravenna.',
  '-> {"r":[{"u":"ex1/2","p":"marcus","l":"capua","ev":"departed from Capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"marcus","l":"tiber","ev":"through the Tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"marcus","l":"ravenna","ev":"to Ravenna","role":"arrived-at","f":"current","s":3},{"u":"ex1/2","p":"tomas","l":"capua","ev":"departed from Capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"tomas","l":"tiber","ev":"through the Tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"tomas","l":"ravenna","ev":"to Ravenna","role":"arrived-at","f":"current","s":3}]}',
  '',
  'Ex2 (wrong-subject trap + quoted speaker flashback + omit future plan):',
  'PEOPLE: tomas: Tomas | marcus: Marcus',
  'PLACES: verona: Verona | ravenna: Ravenna | ostia: Ostia',
  'TARGET: [ex2/1] Tomas, who lived in Verona, told Marcus he hoped to visit Ravenna, saying, "Last winter I sailed to Ostia."',
  '-> {"r":[{"u":"ex2/1","p":"tomas","l":"verona","ev":"lived in Verona","role":"located-at","f":"current","s":1},{"u":"ex2/1","p":"tomas","l":"ostia","ev":"sailed to Ostia","role":"arrived-at","f":"flashback","s":2}]}',
  '',
  'Ex3 (origin epithet vs current location + no carry-over onto later unit):',
  'PEOPLE: marcus: Marcus | lucia: Lucia',
  'PLACES: ostia: Ostia | capua: Capua',
  'TARGET:',
  '[ex3/1] Marcus of Ostia met Lucia in Capua.',
  '[ex3/2] Then they spoke until nightfall.',
  '-> {"r":[{"u":"ex3/1","p":"marcus","l":"ostia","ev":"Marcus of Ostia","role":"origin-of","f":"current","s":1},{"u":"ex3/1","p":"marcus","l":"capua","ev":"met Lucia in Capua","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"lucia","l":"capua","ev":"met Lucia in Capua","role":"located-at","f":"current","s":1}]}',
].join('\n')

function normalizeWindowArg(windowOrUnits) {
  if (Array.isArray(windowOrUnits)) {
    return { contextUnits: [], targetUnits: windowOrUnits }
  }
  return {
    contextUnits: Array.isArray(windowOrUnits?.contextUnits) ? windowOrUnits.contextUnits : [],
    targetUnits: Array.isArray(windowOrUnits?.targetUnits)
      ? windowOrUnits.targetUnits
      : Array.isArray(windowOrUnits?.units)
        ? windowOrUnits.units
        : [],
  }
}

function buildRound2Prompt(scene, windowOrUnits, { grounded = false } = {}) {
  const { contextUnits, targetUnits } = normalizeWindowArg(windowOrUnits)
  const introLine = grounded
    ? 'Extract physical person–place events and origin epithets from TARGET UNITS. For each entry, copy a 2–4 word verbatim evidence cue "ev" from that target unit (e.g. "departed from Capua", "lived in Verona", "sailed to Ostia") BEFORE choosing "role" and "f".'
    : 'Extract physical person–place events and origin epithets from TARGET UNITS.'
  const schemaLine = grounded
    ? '{"r":[{"u":"unitId","p":"personId","l":"placeId","ev":"2-4 word cue","role":"departed-from|arrived-at|passes-through|located-at|origin-of","f":"current|flashback","s":1}]}'
    : '{"r":[{"u":"unitId","p":"personId","l":"placeId","role":"departed-from|arrived-at|passes-through|located-at|origin-of","f":"current|flashback","s":1}]}'

  const sections = [
    introLine,
    '',
    ROUND2_RULES,
    '',
    grounded ? P8_FEW_SHOT_EXAMPLES : P6_FEW_SHOT_EXAMPLES,
    '',
    'Output JSON only (return {"r":[]} if no target unit qualifies):',
    schemaLine,
    '',
    formatSceneHeader(scene),
    '',
    formatCompactRoster('PEOPLE', scene.people),
    '',
    formatCompactRoster('PLACES', scene.places),
  ]

  if (contextUnits.length > 0) {
    sections.push('')
    sections.push(formatUnitLines(
      'CONTEXT (read-only — use ONLY to resolve pronouns like he/she/they/we and track who stayed behind; DO NOT emit events for these units):',
      contextUnits,
    ))
  }

  sections.push('')
  sections.push(formatUnitLines('TARGET UNITS (emit events ONLY for these units):', targetUnits))

  return sections.join('\n')
}

export function buildP6Prompt(scene, windowOrUnits) {
  return buildRound2Prompt(scene, windowOrUnits, { grounded: false })
}

export function buildP8Prompt(scene, windowOrUnits) {
  return buildRound2Prompt(scene, windowOrUnits, { grounded: true })
}

/**
 * Parses Round 2 (`P6`–`P9`) replies accepting both compact keys (`r`, `u/p/l/role/f/s/ev`)
 * and long keys (`relations`, `unit/person/place/role/frame/seq/evidence`).
 */
export function parseCompactRelationsReply(reply, resolvers, { sceneId = '' } = {}) {
  const { parsed, strict, error } = extractJsonPayload(reply)
  if (!parsed) {
    return { validJson: false, validSchema: false, predictions: [], unresolved: [], error }
  }
  const list = Array.isArray(parsed.r)
    ? parsed.r
    : Array.isArray(parsed.relations)
      ? parsed.relations
      : Array.isArray(parsed.events)
        ? parsed.events
        : Array.isArray(parsed)
          ? parsed
          : null
  if (!list) {
    return { validJson: true, validSchema: false, predictions: [], unresolved: [], error: 'missing r/relations array' }
  }

  const predictions = []
  const unresolved = []
  const seqCounters = new Map()

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rawUnit = item.u ?? item.unit
    const rawPerson = item.p ?? item.person ?? item.actor
    const rawPlace = item.l ?? item.place ?? item.location
    const rawRole = item.role ?? item.rel
    const rawFrame = item.f ?? item.frame
    const rawSeq = item.s ?? item.seq
    const rawConf = item.c ?? item.confidence
    const rawEv = item.ev ?? item.evidence ?? item.cue ?? item.verb

    const unit = resolvers.resolveUnit(rawUnit)
    const people = resolvers.resolvePeople(rawPerson)
    const places = resolvers.resolvePlaces(rawPlace)
    const role = normalizeRole(rawRole)
    const frame = normalizeFrame(rawFrame, { defaultFrame: 'current' })
    const confidence = normalizeConfidence(rawConf)
    const ev = typeof rawEv === 'string' && rawEv.trim() ? rawEv.trim() : null

    if (!unit || people.length === 0 || places.length === 0 || !role || !frame) {
      unresolved.push({
        sceneId,
        raw: item,
        reason: [
          !unit ? `unknown unit:${rawUnit}` : null,
          people.length === 0 ? `unknown person:${rawPerson}` : null,
          places.length === 0 ? `unknown place:${rawPlace}` : null,
          !role ? `invalid role:${rawRole}` : null,
          !frame ? `invalid frame:${rawFrame}` : null,
        ].filter(Boolean).join(', '),
      })
      continue
    }

    const explicitSeq = Number(rawSeq)
    for (const person of people) {
      for (const place of places) {
        const counterKey = `${unit}\0${person}`
        const nextAuto = (seqCounters.get(counterKey) ?? 0) + 1
        const seq = Number.isFinite(explicitSeq) && explicitSeq > 0 ? explicitSeq : nextAuto
        seqCounters.set(counterKey, Math.max(nextAuto, seq))
        predictions.push({
          unit,
          person,
          place,
          role,
          frame,
          seq,
          confidence,
          ...(ev ? { ev } : {}),
        })
      }
    }
  }

  return { validJson: true, validSchema: true, strict, predictions, unresolved, error: null }
}

async function runContextTargetWindowStrategy(scene, {
  callLlm,
  buildPrompt,
  parseReply = parseCompactRelationsReply,
  effort,
  maxTokens,
  maxTargetUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits,
  maxTargetWords = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords,
  contextUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits,
  stage = 'ctx-window',
}) {
  const resolvers = createSceneResolvers(scene)
  const windows = buildContextTargetWindows(scene.units ?? [], {
    maxTargetUnits,
    maxTargetWords,
    contextUnits,
  })
  const callLogs = []
  const parseErrors = []
  const unresolvedOutputs = []

  const windowOutputs = await Promise.all(windows.map(async (win) => {
    const prompt = buildPrompt(scene, win)
    const res = await callLlm({ prompt, effort, maxTokens, stage, label: `${scene.id}#w${win.windowIndex}` })
    const parsed = res.error
      ? { validJson: false, validSchema: false, predictions: [], unresolved: [], error: res.error }
      : parseReply(res.content, resolvers, { sceneId: scene.id })

    if (!parsed.validSchema) {
      parseErrors.push({
        sceneId: scene.id,
        stage,
        chunk: win.windowIndex,
        error: parsed.error ?? 'schema invalid',
        finishReason: res.finishReason,
      })
    }
    callLogs.push({
      stage,
      validJson: parsed.validJson,
      validSchema: parsed.validSchema,
      truncated: res.finishReason === 'length',
      failed: Boolean(res.error),
      usage: res.usage,
      latencyMs: res.latencyMs,
      reasoningChars: res.reasoningChars,
    })
    return { win, parsed }
  }))

  const merged = []
  for (const { win, parsed } of windowOutputs) {
    for (const item of parsed.unresolved) unresolvedOutputs.push(item)
    for (const pred of parsed.predictions) {
      if (win.targetUnitIds.has(pred.unit)) {
        merged.push(pred)
      }
    }
  }

  return {
    predictions: deduplicatePredictions(merged),
    callLogs,
    parseErrors,
    unresolvedOutputs,
  }
}

// --- Round 3 Strategies: P10-anchored-bins-nothink, P11-anchored-bins-think, P12-anchored-grounded-think, P13-fast-extract-think-verify ---

const ROUND3_RULES = [
  'Rules:',
  '1. Strict place anchoring: Each target unit is pre-annotated with either `[unitId | places: p1, p2]` or `[unitId | no places]`. Emit entries ONLY for `(unit, place)` pairs explicitly listed in `[unitId | places: ...]` of TARGET UNITS. Skip all `[unitId | no places]` units (shown only for pronoun continuity) and NEVER emit for read-only CONTEXT units or carry over a place from another unit.',
  '2. Explicit reject bins: For EVERY `(unit, place)` listed in `[unitId | places: ...]`, assign each relevant person from `PEOPLE` either a physical spatial role (`departed-from`, `arrived-at`, `passes-through`, `located-at`), `origin-of`, OR explicitly put plans/orders/dreams/prophecies in `f: "future"`, hypotheticals/conditionals in `f: "hypothetical"`, and non-present mentions/wrong-subject clauses/epistle greetings/failed arrivals/comparisons in `role: "mentioned-with"`. NEVER use `"future"` as a `"role"`.',
  '3. Strict subject ownership & epithets: Attribute physical roles (`departed-from`, `arrived-at`, `passes-through`, `located-at`) ONLY to the grammatical actor(s) physically at or moving with respect to the place. Place non-present people from another clause\'s subject, relative clauses ("citizens who dwelt in Verona"), dialogue mentions, hearsay, comparisons, failed/negated arrivals ("did not come"), or letter/epistle greetings ("to the elders in Ravenna") in `role: "mentioned-with"`. Put origin epithets, homelands, and titles ("Marcus of Ostia", "King of Capua") in `role: "origin-of"`, never `located-at`.',
  '4. Pronouns, groups, attrition & secondary people: Resolve he/she/they/we/I (and Norwegian han/hun/de/vi/jeg) using CONTEXT and earlier target units. When a group moves or stays ("they departed from Capua", "vi kom til Bergen"), emit for EACH named roster person currently in that group — and DROP anyone who stayed behind or parted ways earlier! Also extract physical events for secondary characters, quoted narrators/speakers (in a quoted diary/letter/speech, "I"/"we" refers to that speaker, not the main narrator), and historical figures or earlier explorers.',
  '5. Multi-leg order (`s: 1, 2, 3`) & appositive parent regions: When one unit describes movement from A (via B) to C, emit SEPARATE entries in chronological travel order with increasing `s`: `departed-from` A (`s: 1`), `passes-through` B (`s: 2`), `arrived-at` C (`s: 3`). Use `located-at` for stationary presence or action. When a unit names both a town/site and its appositive parent region ("Capua, a town of Latium") and both are listed in `[places: ...]`, emit BOTH explicitly anchored places.',
  '6. `current` memoir/storyline vs `flashback` recollection: `f: "current"` is the main narrative storyline of the text, EVEN in past-tense or first-person memoir ("I sailed from Ostia", "vi drog fra Capua"). Use `f: "flashback"` ONLY for an embedded recollection, backstory, or recounted earlier voyage told from a different scene or time (e.g. a speaker recounting past travels while sitting elsewhere, or an account of an earlier explorer). ALWAYS extract real past presence/travel from recollections with `f: "flashback"`. Use `f: "future"` for plans/commands/dreams/prophecies not yet undertaken, and `f: "hypothetical"` for conditional or counterfactual travel.',
  '7. Strict IDs: Use ONLY exact `id` strings from `PEOPLE` and `PLACES`, and exact unit IDs (without the `| places: ...` annotation) from `TARGET UNITS`.',
].join('\n')

// Zero-leakage generic fictional examples (marcus, elena, tomas, lucia; ostia, capua, tiber, ravenna, verona, latium).
const P10_FEW_SHOT_EXAMPLES = [
  'Examples (fictional):',
  'Ex1 (multi-leg + group pronoun + attrition + [no places] skipped; DO NOT emit for CONTEXT):',
  'PEOPLE: marcus: Marcus | elena: Elena | tomas: Tomas',
  'PLACES: ostia: Ostia | capua: Capua | tiber: Tiber | ravenna: Ravenna',
  'CONTEXT: [ex1/1] Marcus, Tomas, and Elena reached Ostia, where Elena stayed behind to guard the ship.',
  'TARGET:',
  '[ex1/2 | places: capua, tiber, ravenna] The next dawn they departed from Capua through the Tiber valley to Ravenna.',
  '[ex1/3 | no places] There they rested until evening.',
  '-> {"r":[{"u":"ex1/2","p":"marcus","l":"capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"marcus","l":"tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"marcus","l":"ravenna","role":"arrived-at","f":"current","s":3},{"u":"ex1/2","p":"tomas","l":"capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"tomas","l":"tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"tomas","l":"ravenna","role":"arrived-at","f":"current","s":3}]}',
  '',
  'Ex2 (explicit reject bins: wrong-subject mentioned-with + future plan + epistle greeting + quoted flashback):',
  'PEOPLE: tomas: Tomas | marcus: Marcus',
  'PLACES: verona: Verona | ravenna: Ravenna | ostia: Ostia',
  'TARGET:',
  '[ex2/1 | places: verona, ravenna, ostia] Tomas, who lived in Verona, told Marcus he planned to visit Ravenna, saying, "Last winter I sailed to Ostia."',
  '[ex2/2 | places: ravenna] Tomas sent greetings to the elders in Ravenna.',
  '-> {"r":[{"u":"ex2/1","p":"tomas","l":"verona","role":"located-at","f":"current","s":1},{"u":"ex2/1","p":"marcus","l":"verona","role":"mentioned-with","f":"current","s":1},{"u":"ex2/1","p":"tomas","l":"ravenna","role":"arrived-at","f":"future","s":2},{"u":"ex2/1","p":"tomas","l":"ostia","role":"arrived-at","f":"flashback","s":3},{"u":"ex2/2","p":"tomas","l":"ravenna","role":"mentioned-with","f":"current","s":1}]}',
  '',
  'Ex3 (origin epithet + appositive parent region + [no places] skipped):',
  'PEOPLE: marcus: Marcus | lucia: Lucia',
  'PLACES: ostia: Ostia | capua: Capua | latium: Latium',
  'TARGET:',
  '[ex3/1 | places: ostia, capua, latium] Marcus of Ostia met Lucia in Capua, a town of Latium.',
  '[ex3/2 | no places] Then they spoke until nightfall.',
  '-> {"r":[{"u":"ex3/1","p":"marcus","l":"ostia","role":"origin-of","f":"current","s":1},{"u":"ex3/1","p":"marcus","l":"capua","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"marcus","l":"latium","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"lucia","l":"capua","role":"located-at","f":"current","s":1},{"u":"ex3/1","p":"lucia","l":"latium","role":"located-at","f":"current","s":1}]}',
].join('\n')

const P12_FEW_SHOT_EXAMPLES = [
  'Examples (fictional):',
  'Ex1 (multi-leg + group pronoun + attrition + [no places] skipped; DO NOT emit for CONTEXT):',
  'PEOPLE: marcus: Marcus | elena: Elena | tomas: Tomas',
  'PLACES: ostia: Ostia | capua: Capua | tiber: Tiber | ravenna: Ravenna',
  'CONTEXT: [ex1/1] Marcus, Tomas, and Elena reached Ostia, where Elena stayed behind to guard the ship.',
  'TARGET:',
  '[ex1/2 | places: capua, tiber, ravenna] The next dawn they departed from Capua through the Tiber valley to Ravenna.',
  '[ex1/3 | no places] There they rested until evening.',
  '-> {"r":[{"u":"ex1/2","p":"marcus","l":"capua","ev":"departed from Capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"marcus","l":"tiber","ev":"through the Tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"marcus","l":"ravenna","ev":"to Ravenna","role":"arrived-at","f":"current","s":3},{"u":"ex1/2","p":"tomas","l":"capua","ev":"departed from Capua","role":"departed-from","f":"current","s":1},{"u":"ex1/2","p":"tomas","l":"tiber","ev":"through the Tiber","role":"passes-through","f":"current","s":2},{"u":"ex1/2","p":"tomas","l":"ravenna","ev":"to Ravenna","role":"arrived-at","f":"current","s":3}]}',
  '',
  'Ex2 (explicit reject bins: wrong-subject mentioned-with + future plan + epistle greeting + quoted flashback):',
  'PEOPLE: tomas: Tomas | marcus: Marcus',
  'PLACES: verona: Verona | ravenna: Ravenna | ostia: Ostia',
  'TARGET:',
  '[ex2/1 | places: verona, ravenna, ostia] Tomas, who lived in Verona, told Marcus he planned to visit Ravenna, saying, "Last winter I sailed to Ostia."',
  '[ex2/2 | places: ravenna] Tomas sent greetings to the elders in Ravenna.',
  '-> {"r":[{"u":"ex2/1","p":"tomas","l":"verona","ev":"lived in Verona","role":"located-at","f":"current","s":1},{"u":"ex2/1","p":"marcus","l":"verona","ev":"told Marcus","role":"mentioned-with","f":"current","s":1},{"u":"ex2/1","p":"tomas","l":"ravenna","ev":"planned to visit Ravenna","role":"arrived-at","f":"future","s":2},{"u":"ex2/1","p":"tomas","l":"ostia","ev":"sailed to Ostia","role":"arrived-at","f":"flashback","s":3},{"u":"ex2/2","p":"tomas","l":"ravenna","ev":"greetings to elders","role":"mentioned-with","f":"current","s":1}]}',
  '',
  'Ex3 (origin epithet + appositive parent region + [no places] skipped):',
  'PEOPLE: marcus: Marcus | lucia: Lucia',
  'PLACES: ostia: Ostia | capua: Capua | latium: Latium',
  'TARGET:',
  '[ex3/1 | places: ostia, capua, latium] Marcus of Ostia met Lucia in Capua, a town of Latium.',
  '[ex3/2 | no places] Then they spoke until nightfall.',
  '-> {"r":[{"u":"ex3/1","p":"marcus","l":"ostia","ev":"Marcus of Ostia","role":"origin-of","f":"current","s":1},{"u":"ex3/1","p":"marcus","l":"capua","ev":"met Lucia in Capua","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"marcus","l":"latium","ev":"town of Latium","role":"located-at","f":"current","s":2},{"u":"ex3/1","p":"lucia","l":"capua","ev":"met Lucia in Capua","role":"located-at","f":"current","s":1},{"u":"ex3/1","p":"lucia","l":"latium","ev":"town of Latium","role":"located-at","f":"current","s":1}]}',
].join('\n')

function formatAnchoredTargetUnits(header, targetUnits, places, detectedPlacesByUnit = null) {
  const lines = [header]
  for (const unit of targetUnits) {
    const rawDetected = detectedPlacesByUnit?.has?.(unit.id)
      ? [...detectedPlacesByUnit.get(unit.id)]
      : detectUnitPlaces(unit.text, places)
    const tag = rawDetected.length > 0 ? `places: ${rawDetected.join(', ')}` : 'no places'
    const cleanText = String(unit.text ?? '').replace(/\s+/gu, ' ').trim()
    lines.push(`[${unit.id} | ${tag}] ${cleanText}`)
  }
  return lines.join('\n')
}

function buildRound3Prompt(scene, windowOrUnits, { grounded = false, detectedPlacesByUnit = null } = {}) {
  const { contextUnits, targetUnits } = normalizeWindowArg(windowOrUnits)
  const introLine = grounded
    ? 'Classify person–place relationships for every place-anchored target unit `[unitId | places: ...]` in TARGET UNITS. For each entry, copy a compact 2–4 word verbatim evidence cue "ev" from that target unit BEFORE choosing "role" and "f".'
    : 'Classify person–place relationships for every place-anchored target unit `[unitId | places: ...]` in TARGET UNITS.'
  const schemaLine = grounded
    ? '{"r":[{"u":"unitId","p":"personId","l":"placeId","ev":"2-4 word cue","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","f":"current|flashback|future|hypothetical","s":1}]}'
    : '{"r":[{"u":"unitId","p":"personId","l":"placeId","role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","f":"current|flashback|future|hypothetical","s":1}]}'

  const sections = [
    introLine,
    '',
    ROUND3_RULES,
    '',
    grounded ? P12_FEW_SHOT_EXAMPLES : P10_FEW_SHOT_EXAMPLES,
    '',
    'Output JSON only (return {"r":[]} if no person in PEOPLE relates to any anchored place):',
    schemaLine,
    '',
    formatSceneHeader(scene),
    '',
    formatCompactRoster('PEOPLE', scene.people),
    '',
    formatCompactRoster('PLACES', scene.places),
  ]

  if (contextUnits.length > 0) {
    sections.push('')
    sections.push(formatUnitLines(
      'CONTEXT (read-only — use ONLY to resolve pronouns like he/she/they/we and track who stayed behind; DO NOT emit events for these units):',
      contextUnits,
    ))
  }

  sections.push('')
  sections.push(formatAnchoredTargetUnits(
    'TARGET UNITS (emit ONLY for units annotated `[unitId | places: ...]`; skip `[unitId | no places]`):',
    targetUnits,
    scene.places ?? [],
    detectedPlacesByUnit,
  ))

  return sections.join('\n')
}

export function buildP10Prompt(scene, windowOrUnits, detectedPlacesByUnit = null) {
  return buildRound3Prompt(scene, windowOrUnits, { grounded: false, detectedPlacesByUnit })
}

export function buildP12Prompt(scene, windowOrUnits, detectedPlacesByUnit = null) {
  return buildRound3Prompt(scene, windowOrUnits, { grounded: true, detectedPlacesByUnit })
}

async function runAnchoredRound3Strategy(scene, {
  callLlm,
  buildPrompt,
  parseReply = parseCompactRelationsReply,
  enableThinking,
  maxTokens,
  maxTargetUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits,
  maxTargetWords = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords,
  contextUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits,
  stage = 'anchored-window',
}) {
  const resolvers = createSceneResolvers(scene)
  const detectedLists = buildScenePlaceDetectionMap(scene)
  const detectedSets = new Map(
    [...detectedLists.entries()].map(([unitId, placeIds]) => [unitId, new Set(placeIds)]),
  )

  const windows = buildContextTargetWindows(scene.units ?? [], {
    maxTargetUnits,
    maxTargetWords,
    contextUnits,
  })
  const activeWindows = windows.filter((win) =>
    win.targetUnits.some((unit) => (detectedSets.get(unit.id)?.size ?? 0) > 0),
  )

  const callLogs = []
  const parseErrors = []
  const unresolvedOutputs = []

  const windowOutputs = await Promise.all(activeWindows.map(async (win) => {
    const prompt = buildPrompt(scene, win, detectedLists)
    const res = await callLlm({
      prompt,
      enableThinking,
      maxTokens,
      stage,
      label: `${scene.id}#w${win.windowIndex}`,
    })
    const parsed = res.error
      ? { validJson: false, validSchema: false, predictions: [], unresolved: [], error: res.error }
      : parseReply(res.content, resolvers, { sceneId: scene.id })

    if (!parsed.validSchema) {
      parseErrors.push({
        sceneId: scene.id,
        stage,
        chunk: win.windowIndex,
        error: parsed.error ?? 'schema invalid',
        finishReason: res.finishReason,
      })
    }
    callLogs.push({
      stage,
      validJson: parsed.validJson,
      validSchema: parsed.validSchema,
      truncated: res.finishReason === 'length',
      failed: Boolean(res.error),
      usage: res.usage,
      latencyMs: res.latencyMs,
      reasoningChars: res.reasoningChars,
    })
    return { win, parsed }
  }))

  const merged = []
  for (const { win, parsed } of windowOutputs) {
    for (const item of parsed.unresolved) unresolvedOutputs.push(item)
    for (const pred of parsed.predictions) {
      if (!win.targetUnitIds.has(pred.unit)) continue
      // Deterministic per-unit place-anchor filter: drop any prediction whose place is not detected in that unit.
      if (!detectedSets.get(pred.unit)?.has(pred.place)) continue
      merged.push(pred)
    }
  }

  return {
    predictions: deduplicatePredictions(merged),
    callLogs,
    parseErrors,
    unresolvedOutputs,
  }
}

/**
 * Returns up to `windowLen` (default 4) surrounding units from the SAME continuous chapter/book
 * prefix around `unitIndex`, favoring preceding context (2 preceding + target + 1 following when available)
 * so pronoun coreference and group attrition remain visible without leaking across chapter jumps.
 */
export function surroundingSamePrefixUnits(units, unitIndex, windowLen = 4) {
  if (!Array.isArray(units) || units.length === 0 || unitIndex < 0 || unitIndex >= units.length) return []
  const prefix = unitChapterPrefix(units[unitIndex]?.id)
  let runStart = unitIndex
  while (runStart > 0 && unitChapterPrefix(units[runStart - 1]?.id) === prefix) runStart -= 1
  let runEnd = unitIndex + 1
  while (runEnd < units.length && unitChapterPrefix(units[runEnd]?.id) === prefix) runEnd += 1

  const runLen = runEnd - runStart
  if (runLen <= windowLen) return units.slice(runStart, runEnd)

  const beforeIdeal = Math.max(1, windowLen - 2)
  let start = unitIndex - beforeIdeal
  if (start < runStart) start = runStart
  if (start + windowLen > runEnd) start = runEnd - windowLen
  return units.slice(start, start + windowLen)
}

export function buildP13VerifyPrompt(scene, claimsBatch, resolvers) {
  const personAliasesById = new Map((scene.people ?? []).map((p) => [
    p.id,
    [...new Set((p.aliases ?? []).map((a) => String(a ?? '').trim()).filter((a) => a && a !== p.label))],
  ]))
  const placeAliasesById = new Map((scene.places ?? []).map((p) => [
    p.id,
    [...new Set((p.aliases ?? []).map((a) => String(a ?? '').trim()).filter((a) => a && a !== p.label))],
  ]))

  const lines = [
    'Audit each candidate physical person–place claim against its 4-unit surrounding context (target unit marked ">>>").',
    formatSceneHeader(scene),
    '',
    'Audit EVERY item against these 3 strict criteria:',
    '1. Grammatical subject & attrition: Is <person> truly the grammatical actor physically at or moving with respect to <place> in the ">>>" unit — or does <place> belong to another person, a relative clause ("citizens who dwelt in X"), a different clause\'s subject, or someone who stayed behind / parted ways in an earlier unit? If NOT physically present/moving, set keep: false and role: "mentioned-with".',
    '2. Actual presence/travel vs non-presence trap: Is this real present or flashback physical travel/presence — or is it a future plan/order/dream/prophecy (keep: false, frame: "future"), a hypothetical/conditional/negated/failed arrival (keep: false, frame: "hypothetical" or role: "mentioned-with"), an epistle/letter greeting or dialogue hearsay/comparison (keep: false, role: "mentioned-with"), or an origin epithet/title ("X of Y", "King of Y") without physical presence there (keep: false, role: "origin-of")?',
    '3. Exact role, frame & order: If keep: true, verify whether "role" (departed-from | arrived-at | passes-through | located-at) and "frame" ("current" for the main storyline/memoir even in past tense, vs "flashback" ONLY for an embedded recollection/backstory of an earlier journey told from another scene or time) are exact, and preserve "seq" unless the chronological within-unit order is clearly wrong.',
    '',
    'Answer with JSON only:',
    '{"verdicts":[{"id":0,"keep":true,"role":"departed-from|arrived-at|passes-through|located-at|origin-of|mentioned-with","frame":"current|flashback|future|hypothetical","seq":1,"reason":"brief reason"}]}',
    '',
    'Claims to audit:',
  ]

  for (const [idx, claim] of claimsBatch.entries()) {
    const uIdx = resolvers.unitOrder.get(claim.unit) ?? -1
    const ctx = surroundingSamePrefixUnits(scene.units ?? [], uIdx, 4)
    const personName = resolvers.personLabel(claim.person)
    const personAliases = personAliasesById.get(claim.person) ?? []
    const personDesc = personAliases.length > 0 ? `${personName}; aliases: ${personAliases.join(', ')}` : personName
    const placeName = resolvers.placeLabel(claim.place)
    const placeAliases = placeAliasesById.get(claim.place) ?? []
    const placeDesc = placeAliases.length > 0 ? `${placeName}; aliases: ${placeAliases.join(', ')}` : placeName
    const evHint = claim.ev ? ` | ev="${claim.ev}"` : ''

    lines.push(`--- Item ${idx} ---`)
    lines.push(`Claim: person=${claim.person} (${personDesc}) | place=${claim.place} (${placeDesc}) | unit=${claim.unit} | proposed role=${claim.role}, frame=${claim.frame}, seq=${claim.seq}${evHint}`)
    lines.push('Context:')
    for (const u of ctx) {
      const marker = u.id === claim.unit ? '>>> ' : '    '
      lines.push(`${marker}[${u.id}] ${String(u.text ?? '').replace(/\s+/gu, ' ').trim()}`)
    }
  }

  return lines.join('\n')
}

async function runP13FastExtractThinkVerify(scene, {
  callLlm,
  maxTargetUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits,
  maxTargetWords = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords,
  contextUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits,
  verifyBatchSize = 10,
  maxTokens = 4096,
  verifyMaxTokens = 8192,
  verifyEnableThinking = true,
  verifyStage = 'pass2-think-verify',
}) {
  // Pass 1: Fast P10-anchored-bins-nothink (enableThinking: false, high recall + place-anchored).
  const pass1 = await runAnchoredRound3Strategy(scene, {
    callLlm,
    buildPrompt: buildP10Prompt,
    parseReply: parseCompactRelationsReply,
    enableThinking: false,
    maxTokens,
    maxTargetUnits,
    maxTargetWords,
    contextUnits,
    stage: 'pass1-anchored-nothink',
  })

  const resolvers = createSceneResolvers(scene)
  const physicalClaims = []
  const passthrough = []
  for (const pred of pass1.predictions) {
    // Only audit active physical claims (departed-from | arrived-at | passes-through | located-at with frame in current | flashback).
    if (PHYSICAL_ROLE_SET.has(pred.role) && ACTIVE_FRAME_SET.has(pred.frame ?? 'current')) {
      physicalClaims.push(pred)
    } else {
      passthrough.push(pred)
    }
  }

  if (physicalClaims.length === 0) {
    return pass1
  }

  const batches = []
  for (let i = 0; i < physicalClaims.length; i += verifyBatchSize) {
    batches.push(physicalClaims.slice(i, i + verifyBatchSize))
  }

  const callLogs = [...pass1.callLogs]
  const parseErrors = [...pass1.parseErrors]
  const verified = []

  const verifyResults = await Promise.all(batches.map(async (batch, batchIndex) => {
    const prompt = buildP13VerifyPrompt(scene, batch, resolvers)
    const res = await callLlm({
      prompt,
      enableThinking: verifyEnableThinking,
      maxTokens: verifyMaxTokens,
      stage: verifyStage,
      label: `${scene.id}#v${batchIndex}`,
    })
    const parsed = res.error
      ? { validJson: false, validSchema: false, verdicts: new Map(), error: res.error }
      : parseVerifyReply(res.content, batch.length)

    if (!parsed.validSchema) {
      parseErrors.push({
        sceneId: scene.id,
        stage: verifyStage,
        chunk: batchIndex,
        error: parsed.error ?? 'verify schema invalid',
        finishReason: res.finishReason,
      })
    }
    callLogs.push({
      stage: verifyStage,
      validJson: parsed.validJson,
      validSchema: parsed.validSchema,
      truncated: res.finishReason === 'length',
      failed: Boolean(res.error),
      usage: res.usage,
      latencyMs: res.latencyMs,
      reasoningChars: res.reasoningChars,
    })
    return { batch, verdicts: parsed.verdicts }
  }))

  for (const { batch, verdicts } of verifyResults) {
    for (let i = 0; i < batch.length; i += 1) {
      const claim = batch[i]
      const verdict = verdicts.get(i)
      if (!verdict) {
        verified.push(claim)
        continue
      }
      let nextRole = verdict.role ?? claim.role
      let nextFrame = verdict.frame ?? claim.frame
      const nextSeq = verdict.seq ?? claim.seq
      if (verdict.keep === false && PHYSICAL_ROLE_SET.has(nextRole) && ACTIVE_FRAME_SET.has(nextFrame)) {
        nextRole = 'mentioned-with'
      }
      verified.push({
        ...claim,
        role: nextRole,
        frame: nextFrame,
        seq: nextSeq,
        ...(verdict.reason ? { verifyReason: verdict.reason } : {}),
      })
    }
  }

  return {
    predictions: deduplicatePredictions([...passthrough, ...verified]),
    callLogs,
    parseErrors,
    unresolvedOutputs: pass1.unresolvedOutputs,
  }
}

/** Executes a single strategy against one scene. */
export async function runStrategyOnScene(strategyId, scene, {
  callLlm,
  chunkSize = 25,
  overlap = 3,
  p0BatchSize = 16,
  verifyBatchSize = null,
  maxTargetUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits,
  maxTargetWords = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords,
  contextUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits,
  maxTokensOverride = null,
} = {}) {
  const meta = STRATEGIES[strategyId]
  if (!meta) throw new Error(`Unknown strategy: ${strategyId}`)

  const startedAt = performance.now()
  let result
  if (strategyId === 'P0-baseline-pair') {
    result = await runP0BaselinePair(scene, {
      callLlm,
      batchSize: p0BatchSize,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
    })
  } else if (strategyId === 'P1-window-flat') {
    result = await runWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP1Prompt,
      parseReply: parseFlatRelationsReply,
      effort: 'none',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      chunkSize,
      overlap,
      stage: 'window-flat',
    })
  } else if (strategyId === 'P2-window-rules-fewshot') {
    result = await runWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP2Prompt,
      parseReply: parseFlatRelationsReply,
      effort: 'none',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      chunkSize,
      overlap,
      stage: 'window-fewshot',
    })
  } else if (strategyId === 'P3-window-events') {
    result = await runWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP3Prompt,
      parseReply: parseEventsReply,
      effort: 'none',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      chunkSize,
      overlap,
      stage: 'window-events',
    })
  } else if (strategyId === 'P4-window-events-low') {
    result = await runWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP3Prompt,
      parseReply: parseEventsReply,
      effort: 'low',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      chunkSize,
      overlap,
      stage: 'window-events-low',
    })
  } else if (strategyId === 'P4b-window-fewshot-low') {
    result = await runWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP2Prompt,
      parseReply: parseFlatRelationsReply,
      effort: 'low',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      chunkSize,
      overlap,
      stage: 'window-fewshot-low',
    })
  } else if (strategyId === 'P5-two-stage-verify') {
    result = await runP5TwoStageVerify(scene, {
      callLlm,
      chunkSize,
      overlap,
      verifyBatchSize: verifyBatchSize ?? 8,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      verifyMaxTokens: maxTokensOverride ? Math.max(maxTokensOverride, meta.verifyMaxTokens) : meta.verifyMaxTokens,
    })
  } else if (strategyId === 'P6-ctx-focused-none') {
    result = await runContextTargetWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP6Prompt,
      parseReply: parseCompactRelationsReply,
      effort: 'none',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'ctx-focused-none',
    })
  } else if (strategyId === 'P7-ctx-focused-low') {
    result = await runContextTargetWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP6Prompt,
      parseReply: parseCompactRelationsReply,
      effort: 'low',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'ctx-focused-low',
    })
  } else if (strategyId === 'P8-ctx-grounded-none') {
    result = await runContextTargetWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP8Prompt,
      parseReply: parseCompactRelationsReply,
      effort: 'none',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'ctx-grounded-none',
    })
  } else if (strategyId === 'P9-ctx-grounded-low') {
    result = await runContextTargetWindowStrategy(scene, {
      callLlm,
      buildPrompt: buildP8Prompt,
      parseReply: parseCompactRelationsReply,
      effort: 'low',
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'ctx-grounded-low',
    })
  } else if (strategyId === 'P10-anchored-bins-nothink') {
    result = await runAnchoredRound3Strategy(scene, {
      callLlm,
      buildPrompt: buildP10Prompt,
      parseReply: parseCompactRelationsReply,
      enableThinking: false,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'anchored-bins-nothink',
    })
  } else if (strategyId === 'P10g-anchored-grounded-nothink') {
    result = await runAnchoredRound3Strategy(scene, {
      callLlm,
      buildPrompt: buildP12Prompt,
      parseReply: parseCompactRelationsReply,
      enableThinking: false,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'anchored-grounded-nothink',
    })
  } else if (strategyId === 'P10v-anchored-nothink-verify') {
    result = await runP13FastExtractThinkVerify(scene, {
      callLlm,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      verifyBatchSize: verifyBatchSize ?? meta.verifyBatchSize ?? 10,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      verifyMaxTokens: maxTokensOverride ?? meta.verifyMaxTokens,
      verifyEnableThinking: false,
      verifyStage: 'pass2-nothink-verify',
    })
  } else if (strategyId === 'P11-anchored-bins-think') {
    result = await runAnchoredRound3Strategy(scene, {
      callLlm,
      buildPrompt: buildP10Prompt,
      parseReply: parseCompactRelationsReply,
      enableThinking: true,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'anchored-bins-think',
    })
  } else if (strategyId === 'P12-anchored-grounded-think') {
    result = await runAnchoredRound3Strategy(scene, {
      callLlm,
      buildPrompt: buildP12Prompt,
      parseReply: parseCompactRelationsReply,
      enableThinking: true,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      stage: 'anchored-grounded-think',
    })
  } else if (strategyId === 'P13-fast-extract-think-verify') {
    result = await runP13FastExtractThinkVerify(scene, {
      callLlm,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      verifyBatchSize: verifyBatchSize ?? meta.verifyBatchSize ?? 10,
      maxTokens: maxTokensOverride ?? meta.maxTokens,
      verifyMaxTokens: maxTokensOverride ? Math.max(maxTokensOverride, meta.verifyMaxTokens) : meta.verifyMaxTokens,
    })
  } else {
    throw new Error(`Unhandled strategy: ${strategyId}`)
  }

  return {
    ...result,
    sceneDurationMs: Math.round(performance.now() - startedAt),
  }
}

// ---- 6. Rigorous scorer & error forensics -------------------------------------------------------------------

const NORWEGIAN_LANGS = new Set(['no', 'nb', 'nn', 'nor', 'nob', 'nno', 'norwegian'])

export function isNorwegianScene(scene) {
  if (NORWEGIAN_LANGS.has(normalizeLanguageCode(scene?.language))) return true
  const haystack = [scene?.id, scene?.corpusId, scene?.genre, scene?.language].filter(Boolean).join(' ')
  if (/\b(?:noblb|norwegian|bokm[aå]l|nynorsk)\b/iu.test(haystack)) return true
  const allItems = [...(scene?.gold ?? []), ...(scene?.traps ?? [])]
  return allItems.some((item) => (item.tags ?? []).some((tag) => String(tag).toLowerCase() === 'norwegian'))
}

export function isArchaicEnglishScene(scene) {
  const haystack = [scene?.id, scene?.title, scene?.workId, scene?.corpusId, scene?.language, scene?.genre].filter(Boolean).join(' ')
  if (/(?:enggnv|geneva|1599|archaic|early[-_\s]?modern)/iu.test(haystack)) return true
  const allItems = [...(scene?.gold ?? []), ...(scene?.traps ?? [])]
  return allItems.some((item) => (item.tags ?? []).some((tag) => /^archaic/iu.test(String(tag))))
}

export function isBibleScene(scene) {
  const haystack = [scene?.id, scene?.workId, scene?.corpusId, scene?.genre].filter(Boolean).join(' ')
  return /(?:bible|ebible)/iu.test(haystack)
}

export function safeRate(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : null
}

export function computePrf(tp, fp, fn) {
  const precision = tp + fp > 0 ? tp / (tp + fp) : (fn === 0 ? null : 0)
  const recall = tp + fn > 0 ? tp / (tp + fn) : (fp === 0 ? null : 0)
  const f1 = precision !== null && recall !== null
    ? (precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0)
    : null
  return { tp, fp, fn, precision, recall, f1 }
}

const tripleKey = (unit, person, place) => `${unit}\0${person}\0${place}`

/**
 * Scores a strategy's predictions on a single scene, returning detailed counts, ratios,
 * and full per-item error forensics (FPs, FNs, wrong roles, wrong frames, wrong orders, failed traps).
 */
export function scoreScene(scene, predictions) {
  const unitTextById = new Map((scene.units ?? []).map((u) => [u.id, u.text]))
  const deduped = deduplicatePredictions(predictions ?? [])

  const goldByKey = new Map()
  for (const g of scene.gold ?? []) {
    goldByKey.set(tripleKey(g.unit, g.person, g.place), {
      ...g,
      frame: g.frame ?? 'current',
      seq: Number.isFinite(Number(g.seq)) ? Number(g.seq) : 1,
      tags: Array.isArray(g.tags) ? g.tags : [],
    })
  }

  const trapByKey = new Map()
  for (const t of scene.traps ?? []) {
    trapByKey.set(tripleKey(t.unit, t.person, t.place), {
      ...t,
      tags: Array.isArray(t.tags) ? t.tags : [],
    })
  }

  const allPredByKey = new Map()
  const physPredByKey = new Map()
  for (const p of deduped) {
    const key = tripleKey(p.unit, p.person, p.place)
    allPredByKey.set(key, p)
    if (isPhysicalPresenceClaim(p)) {
      physPredByKey.set(key, p)
    }
  }

  // 1. Presence TP / FP / FN + Exact Role + Coarse Role + Frame + Flashback + Pronoun Coref
  let tp = 0
  let fp = 0
  let fn = 0
  let exactRoleCorrect = 0
  let coarseRoleCorrect = 0
  let frameCorrect = 0
  let flashbackGoldTotal = 0
  let flashbackMatched = 0
  let flashbackPresenceRecalled = 0
  let flashbackPredictedTotal = 0
  let pronounGoldTotal = 0
  let pronounRecalled = 0

  const falsePositives = []
  const falseNegatives = []
  const wrongRoles = []
  const wrongFrames = []

  for (const [key, g] of goldByKey.entries()) {
    const isFlashback = g.frame === 'flashback'
    const isPronoun = g.tags.some((tag) => String(tag).toLowerCase() === 'pronoun-coref')
    if (isFlashback) flashbackGoldTotal += 1
    if (isPronoun) pronounGoldTotal += 1

    const p = physPredByKey.get(key)
    if (p) {
      tp += 1
      if (isPronoun) pronounRecalled += 1
      if (isFlashback) flashbackPresenceRecalled += 1

      if (p.role === g.role) {
        exactRoleCorrect += 1
        coarseRoleCorrect += 1
      } else {
        if (p.role === LEGACY_TRAVEL_ROLE && MOTION_ROLE_SET.has(g.role)) {
          coarseRoleCorrect += 1
        }
        wrongRoles.push({
          sceneId: scene.id,
          unit: g.unit,
          person: g.person,
          place: g.place,
          goldRole: g.role,
          predRole: p.role,
          goldFrame: g.frame,
          predFrame: p.frame,
          tags: g.tags,
          ...(p.verb ? { verb: p.verb } : {}),
          ...(p.ev ? { ev: p.ev } : {}),
          unitText: unitTextById.get(g.unit) ?? '',
        })
      }

      if (p.frame === g.frame) {
        frameCorrect += 1
        if (isFlashback) flashbackMatched += 1
      } else {
        wrongFrames.push({
          sceneId: scene.id,
          unit: g.unit,
          person: g.person,
          place: g.place,
          goldFrame: g.frame,
          predFrame: p.frame,
          goldRole: g.role,
          predRole: p.role,
          tags: g.tags,
          ...(p.verb ? { verb: p.verb } : {}),
          ...(p.ev ? { ev: p.ev } : {}),
          unitText: unitTextById.get(g.unit) ?? '',
        })
      }
    } else {
      fn += 1
      const nonPhysPred = allPredByKey.get(key) ?? null
      falseNegatives.push({
        sceneId: scene.id,
        unit: g.unit,
        person: g.person,
        place: g.place,
        goldRole: g.role,
        goldFrame: g.frame,
        goldSeq: g.seq,
        tags: g.tags,
        predictedNonPhysical: nonPhysPred ? { role: nonPhysPred.role, frame: nonPhysPred.frame } : null,
        unitText: unitTextById.get(g.unit) ?? '',
      })
    }
  }

  for (const [key, p] of physPredByKey.entries()) {
    if (p.frame === 'flashback') flashbackPredictedTotal += 1
    if (!goldByKey.has(key)) {
      fp += 1
      const trap = trapByKey.get(key) ?? null
      falsePositives.push({
        sceneId: scene.id,
        unit: p.unit,
        person: p.person,
        place: p.place,
        predRole: p.role,
        predFrame: p.frame,
        predSeq: p.seq,
        ...(p.verb ? { verb: p.verb } : {}),
        ...(p.ev ? { ev: p.ev } : {}),
        isTrap: Boolean(trap),
        trapExpectedRole: trap?.expectedRole ?? null,
        trapExpectedFrame: trap?.expectedFrame ?? null,
        trapTags: trap?.tags ?? [],
        trapReason: trap?.reason ?? null,
        unitText: unitTextById.get(p.unit) ?? '',
      })
    }
  }

  // 2. Current-only Presence TP / FP / FN (penalizes flashbacks falsely tagged `current` as FPs!)
  let currTp = 0
  let currFp = 0
  let currFn = 0
  for (const [key, g] of goldByKey.entries()) {
    if (g.frame !== 'current') continue
    const p = physPredByKey.get(key)
    if (p && p.frame === 'current') currTp += 1
    else currFn += 1
  }
  for (const [key, p] of physPredByKey.entries()) {
    if (p.frame !== 'current') continue
    const g = goldByKey.get(key)
    if (!g || g.frame !== 'current') currFp += 1
  }

  // 3. Within-Unit Order Accuracy on multi-place gold (unit, person) groups with distinct gold seq values
  const goldGroups = new Map()
  for (const g of goldByKey.values()) {
    const gk = `${g.unit}\0${g.person}`
    let list = goldGroups.get(gk)
    if (!list) { list = []; goldGroups.set(gk, list) }
    list.push(g)
  }

  let totalMultiPlaceGroups = 0
  let evaluatedGroups = 0
  let correctGroups = 0
  let allRecalledAndOrderedGroups = 0
  const wrongOrders = []

  for (const group of goldGroups.values()) {
    const distinctSeqs = new Set(group.map((item) => item.seq))
    if (group.length < 2 || distinctSeqs.size < 2) continue
    totalMultiPlaceGroups += 1

    const recalled = group
      .map((g) => ({ g, p: physPredByKey.get(tripleKey(g.unit, g.person, g.place)) }))
      .filter((entry) => Boolean(entry.p))
    const recalledDistinctGoldSeqs = new Set(recalled.map((entry) => entry.g.seq))
    if (recalled.length < 2 || recalledDistinctGoldSeqs.size < 2) continue

    evaluatedGroups += 1
    const inversions = []
    for (let i = 0; i < recalled.length; i += 1) {
      for (let j = 0; j < recalled.length; j += 1) {
        if (recalled[i].g.seq < recalled[j].g.seq) {
          const pSeqA = Number(recalled[i].p.seq)
          const pSeqB = Number(recalled[j].p.seq)
          if (!(Number.isFinite(pSeqA) && Number.isFinite(pSeqB) && pSeqA < pSeqB)) {
            inversions.push({
              before: recalled[i].g.place,
              after: recalled[j].g.place,
              goldSeq: [recalled[i].g.seq, recalled[j].g.seq],
              predSeq: [pSeqA, pSeqB],
            })
          }
        }
      }
    }

    if (inversions.length === 0) {
      correctGroups += 1
      if (recalled.length === group.length) allRecalledAndOrderedGroups += 1
    } else {
      const sample = group[0]
      wrongOrders.push({
        sceneId: scene.id,
        unit: sample.unit,
        person: sample.person,
        expectedOrder: [...group]
          .sort((a, b) => a.seq - b.seq || a.place.localeCompare(b.place))
          .map((item) => ({ place: item.place, role: item.role, seq: item.seq })),
        predictedOrder: [...recalled]
          .sort((a, b) => a.p.seq - b.p.seq || a.p.place.localeCompare(b.p.place))
          .map((item) => ({ place: item.p.place, role: item.p.role, seq: item.p.seq })),
        inversions,
        unitText: unitTextById.get(sample.unit) ?? '',
      })
    }
  }

  // 4. Trap Rejection Rate (overall and by trap tag)
  let trapsTotal = 0
  let trapsRejected = 0
  let trapsFailed = 0
  const trapsByTag = {}
  const failedTraps = []

  for (const [key, trap] of trapByKey.entries()) {
    trapsTotal += 1
    const p = physPredByKey.get(key)
    const failed = Boolean(p)
    if (failed) {
      trapsFailed += 1
      failedTraps.push({
        sceneId: scene.id,
        unit: trap.unit,
        person: trap.person,
        place: trap.place,
        expectedRole: trap.expectedRole ?? null,
        expectedFrame: trap.expectedFrame ?? null,
        predRole: p.role,
        predFrame: p.frame,
        ...(p.verb ? { verb: p.verb } : {}),
        ...(p.ev ? { ev: p.ev } : {}),
        tags: trap.tags,
        reason: trap.reason ?? '',
        unitText: unitTextById.get(trap.unit) ?? '',
      })
    } else {
      trapsRejected += 1
    }
    for (const tag of trap.tags) {
      if (!trapsByTag[tag]) trapsByTag[tag] = { rejected: 0, failed: 0, total: 0 }
      trapsByTag[tag].total += 1
      if (failed) trapsByTag[tag].failed += 1
      else trapsByTag[tag].rejected += 1
    }
  }

  const presence = computePrf(tp, fp, fn)
  const currentOnly = computePrf(currTp, currFp, currFn)

  return {
    sceneId: scene.id,
    title: scene.title ?? scene.id,
    language: scene.language ?? 'unknown',
    genre: scene.genre ?? 'unknown',
    isNorwegian: isNorwegianScene(scene),
    isArchaicEnglish: isArchaicEnglishScene(scene),
    isBible: isBibleScene(scene),
    unitCount: (scene.units ?? []).length,
    charCount: (scene.units ?? []).reduce((sum, u) => sum + String(u.text ?? '').length, 0),
    goldCount: goldByKey.size,
    trapCount: trapByKey.size,
    predictedTotal: deduped.length,
    predictedPhysical: physPredByKey.size,
    presence,
    currentOnly,
    exactRole: { correct: exactRoleCorrect, total: tp, accuracy: safeRate(exactRoleCorrect, tp) },
    coarseRole: { correct: coarseRoleCorrect, total: tp, accuracy: safeRate(coarseRoleCorrect, tp) },
    frame: { correct: frameCorrect, total: tp, accuracy: safeRate(frameCorrect, tp) },
    flashback: {
      recalled: flashbackMatched,
      goldTotal: flashbackGoldTotal,
      recall: safeRate(flashbackMatched, flashbackGoldTotal),
      predictedTotal: flashbackPredictedTotal,
      precision: safeRate(flashbackMatched, flashbackPredictedTotal),
      presenceRecalled: flashbackPresenceRecalled,
    },
    withinUnitOrder: {
      correctGroups,
      evaluatedGroups,
      allRecalledAndOrderedGroups,
      totalMultiPlaceGroups,
      accuracy: safeRate(correctGroups, evaluatedGroups),
      endToEndAccuracy: safeRate(allRecalledAndOrderedGroups, totalMultiPlaceGroups),
    },
    pronounCoref: {
      recalled: pronounRecalled,
      total: pronounGoldTotal,
      recall: safeRate(pronounRecalled, pronounGoldTotal),
    },
    traps: {
      rejected: trapsRejected,
      failed: trapsFailed,
      total: trapsTotal,
      rejectionRate: safeRate(trapsRejected, trapsTotal),
      byTag: Object.fromEntries(
        Object.entries(trapsByTag).map(([tag, counts]) => [tag, { ...counts, rejectionRate: safeRate(counts.rejected, counts.total) }]),
      ),
    },
    forensics: {
      falsePositives,
      falseNegatives,
      wrongRoles,
      wrongFrames,
      wrongOrders,
      failedTraps,
    },
  }
}

function aggregateSceneScores(sceneScores) {
  let tp = 0; let fp = 0; let fn = 0
  let currTp = 0; let currFp = 0; let currFn = 0
  let exactRoleCorrect = 0; let coarseRoleCorrect = 0; let frameCorrect = 0
  let fbRecalled = 0; let fbGold = 0; let fbPred = 0; let fbPres = 0
  let orderCorrect = 0; let orderEval = 0; let orderAllRecalled = 0; let orderTotal = 0
  let pronounRecalled = 0; let pronounTotal = 0
  let trapsRej = 0; let trapsFail = 0; let trapsTot = 0
  const trapsByTag = {}

  for (const s of sceneScores) {
    tp += s.presence.tp; fp += s.presence.fp; fn += s.presence.fn
    currTp += s.currentOnly.tp; currFp += s.currentOnly.fp; currFn += s.currentOnly.fn
    exactRoleCorrect += s.exactRole.correct
    coarseRoleCorrect += s.coarseRole.correct
    frameCorrect += s.frame.correct
    fbRecalled += s.flashback.recalled
    fbGold += s.flashback.goldTotal
    fbPred += s.flashback.predictedTotal
    fbPres += s.flashback.presenceRecalled
    orderCorrect += s.withinUnitOrder.correctGroups
    orderEval += s.withinUnitOrder.evaluatedGroups
    orderAllRecalled += s.withinUnitOrder.allRecalledAndOrderedGroups
    orderTotal += s.withinUnitOrder.totalMultiPlaceGroups
    pronounRecalled += s.pronounCoref.recalled
    pronounTotal += s.pronounCoref.total
    trapsRej += s.traps.rejected
    trapsFail += s.traps.failed
    trapsTot += s.traps.total
    for (const [tag, counts] of Object.entries(s.traps.byTag ?? {})) {
      if (!trapsByTag[tag]) trapsByTag[tag] = { rejected: 0, failed: 0, total: 0 }
      trapsByTag[tag].rejected += counts.rejected
      trapsByTag[tag].failed += counts.failed
      trapsByTag[tag].total += counts.total
    }
  }

  return {
    sceneCount: sceneScores.length,
    presence: computePrf(tp, fp, fn),
    currentOnly: computePrf(currTp, currFp, currFn),
    exactRole: { correct: exactRoleCorrect, total: tp, accuracy: safeRate(exactRoleCorrect, tp) },
    coarseRole: { correct: coarseRoleCorrect, total: tp, accuracy: safeRate(coarseRoleCorrect, tp) },
    frame: { correct: frameCorrect, total: tp, accuracy: safeRate(frameCorrect, tp) },
    flashback: {
      recalled: fbRecalled,
      goldTotal: fbGold,
      recall: safeRate(fbRecalled, fbGold),
      predictedTotal: fbPred,
      precision: safeRate(fbRecalled, fbPred),
      presenceRecalled: fbPres,
    },
    withinUnitOrder: {
      correctGroups: orderCorrect,
      evaluatedGroups: orderEval,
      allRecalledAndOrderedGroups: orderAllRecalled,
      totalMultiPlaceGroups: orderTotal,
      accuracy: safeRate(orderCorrect, orderEval),
      endToEndAccuracy: safeRate(orderAllRecalled, orderTotal),
    },
    pronounCoref: {
      recalled: pronounRecalled,
      total: pronounTotal,
      recall: safeRate(pronounRecalled, pronounTotal),
    },
    traps: {
      rejected: trapsRej,
      failed: trapsFail,
      total: trapsTot,
      rejectionRate: safeRate(trapsRej, trapsTot),
      byTag: Object.fromEntries(
        Object.entries(trapsByTag)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([tag, counts]) => [tag, { ...counts, rejectionRate: safeRate(counts.rejected, counts.total) }]),
      ),
    },
  }
}

export function computeExtrapolation({
  wallClockSec,
  sceneScores,
  sceneDurationsMs = [],
  unitsPerBook = EXTRAPOLATION_TARGETS.unitsPerBookPlaceWindow,
}) {
  const totalUnits = sceneScores.reduce((sum, s) => sum + s.unitCount, 0)
  const totalChars = sceneScores.reduce((sum, s) => sum + s.charCount, 0)
  const secPerUnit = totalUnits > 0 ? wallClockSec / totalUnits : 0
  const secPer1kChars = totalChars > 0 ? wallClockSec / (totalChars / 1000) : 0

  // Estimate Bible-specific & book-specific throughput scaled by actual concurrency overlap factor.
  const sumSceneSec = sceneDurationsMs.reduce((sum, ms) => sum + (ms / 1000), 0)
  const concurrencySpeedup = wallClockSec > 0 && sumSceneSec > 0 ? sumSceneSec / wallClockSec : 1

  let bibleUnits = 0
  let bibleSceneSec = 0
  let bookUnits = 0
  let bookSceneSec = 0
  for (let i = 0; i < sceneScores.length; i += 1) {
    const s = sceneScores[i]
    const durSec = (sceneDurationsMs[i] ?? 0) / 1000
    if (s.isBible) { bibleUnits += s.unitCount; bibleSceneSec += durSec }
    else { bookUnits += s.unitCount; bookSceneSec += durSec }
  }

  const bibleSecPerUnit = bibleUnits > 0 && bibleSceneSec > 0
    ? (bibleSceneSec / concurrencySpeedup) / bibleUnits
    : secPerUnit
  const bookSecPerUnit = bookUnits > 0 && bookSceneSec > 0
    ? (bookSceneSec / concurrencySpeedup) / bookUnits
    : secPerUnit

  return {
    bibleVersesTarget: EXTRAPOLATION_TARGETS.bibleVerses,
    libraryBooksTarget: EXTRAPOLATION_TARGETS.libraryBooks,
    unitsPerBookAssumed: unitsPerBook,
    secPerUnit,
    secPer1kChars,
    bibleSecPerUnit,
    bookSecPerUnit,
    estBibleSec: bibleSecPerUnit * EXTRAPOLATION_TARGETS.bibleVerses,
    estLibrarySec: bookSecPerUnit * EXTRAPOLATION_TARGETS.libraryBooks * unitsPerBook,
    estLibraryFullBookSec: bookSecPerUnit * EXTRAPOLATION_TARGETS.libraryBooks * EXTRAPOLATION_TARGETS.unitsPerBookFullEntity,
  }
}

/**
 * Aggregates scene scores, operational metrics, and forensics for a full strategy run.
 */
export function scoreRun({
  strategyId,
  model,
  url = '',
  datasetPath = '',
  datasetVersion = 1,
  config = {},
  sceneResults,
  wallClockSec,
  unitsPerBook = EXTRAPOLATION_TARGETS.unitsPerBookPlaceWindow,
}) {
  const sceneScores = sceneResults.map((entry) => scoreScene(entry.scene, entry.predictions))
  const overall = aggregateSceneScores(sceneScores)

  const norwegianScores = sceneScores.filter((s) => s.isNorwegian)
  const archaicScores = sceneScores.filter((s) => s.isArchaicEnglish)

  const genreBuckets = new Map()
  const langBuckets = new Map()
  for (const s of sceneScores) {
    const gKey = s.genre || 'unknown'
    if (!genreBuckets.has(gKey)) genreBuckets.set(gKey, [])
    genreBuckets.get(gKey).push(s)
    const lKey = normalizeLanguageCode(s.language) || 'unknown'
    if (!langBuckets.has(lKey)) langBuckets.set(lKey, [])
    langBuckets.get(lKey).push(s)
  }

  const byGenre = Object.fromEntries(
    [...genreBuckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([genre, list]) => [genre, aggregateSceneScores(list)]),
  )
  const byLanguage = Object.fromEntries(
    [...langBuckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([lang, list]) => [lang, aggregateSceneScores(list)]),
  )

  const allCalls = sceneResults.flatMap((entry) => entry.callLogs ?? [])
  const stages = {}
  let validJsonCalls = 0
  let validSchemaCalls = 0
  let truncatedCalls = 0
  let failedCalls = 0
  let promptTokens = 0
  let completionTokens = 0
  let reasoningTokens = 0
  let totalTokens = 0
  let reasoningChars = 0
  let sumCallLatencyMs = 0

  for (const call of allCalls) {
    if (call.validJson) validJsonCalls += 1
    if (call.validSchema) validSchemaCalls += 1
    if (call.truncated) truncatedCalls += 1
    if (call.failed) failedCalls += 1
    promptTokens += call.usage?.promptTokens ?? 0
    completionTokens += call.usage?.completionTokens ?? 0
    reasoningTokens += call.usage?.reasoningTokens ?? 0
    totalTokens += call.usage?.totalTokens ?? 0
    reasoningChars += call.reasoningChars ?? 0
    sumCallLatencyMs += call.latencyMs ?? 0

    const st = call.stage ?? 'default'
    if (!stages[st]) {
      stages[st] = { calls: 0, validJsonCalls: 0, validSchemaCalls: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0, reasoningChars: 0, latencySec: 0 }
    }
    stages[st].calls += 1
    if (call.validJson) stages[st].validJsonCalls += 1
    if (call.validSchema) stages[st].validSchemaCalls += 1
    stages[st].promptTokens += call.usage?.promptTokens ?? 0
    stages[st].completionTokens += call.usage?.completionTokens ?? 0
    stages[st].reasoningTokens += call.usage?.reasoningTokens ?? 0
    stages[st].reasoningChars += call.reasoningChars ?? 0
    stages[st].latencySec = Number((stages[st].latencySec + (call.latencyMs ?? 0) / 1000).toFixed(3))
  }

  const totalUnits = sceneScores.reduce((sum, s) => sum + s.unitCount, 0)
  const totalChars = sceneScores.reduce((sum, s) => sum + s.charCount, 0)
  const totalGold = sceneScores.reduce((sum, s) => sum + s.goldCount, 0)
  const totalTraps = sceneScores.reduce((sum, s) => sum + s.trapCount, 0)
  const unresolvedOutputs = sceneResults.flatMap((entry) => entry.unresolvedOutputs ?? [])
  const parseErrors = sceneResults.flatMap((entry) => entry.parseErrors ?? [])

  const extrapolation = computeExtrapolation({
    wallClockSec,
    sceneScores,
    sceneDurationsMs: sceneResults.map((entry) => entry.sceneDurationMs ?? 0),
    unitsPerBook,
  })

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    strategy: strategyId,
    shortStrategy: STRATEGIES[strategyId]?.shortId ?? strategyId,
    model,
    url,
    dataset: {
      path: datasetPath,
      version: datasetVersion,
      sceneCount: sceneScores.length,
      unitCount: totalUnits,
      charCount: totalChars,
      goldCount: totalGold,
      trapCount: totalTraps,
    },
    config,
    metrics: {
      ...overall,
      slices: {
        norwegian: aggregateSceneScores(norwegianScores),
        archaicEnglish: aggregateSceneScores(archaicScores),
        byGenre,
        byLanguage,
      },
    },
    operational: {
      totalLlmCalls: allCalls.length,
      validJsonCalls,
      validSchemaCalls,
      jsonParseRate: safeRate(validJsonCalls, allCalls.length),
      schemaValidityRate: safeRate(validSchemaCalls, allCalls.length),
      truncatedCalls,
      failedCalls,
      unresolvedCount: unresolvedOutputs.length,
      promptTokens,
      completionTokens,
      reasoningTokens,
      totalTokens,
      reasoningChars,
      wallClockSec: Number(wallClockSec.toFixed(3)),
      sumCallLatencySec: Number((sumCallLatencyMs / 1000).toFixed(3)),
      totalUnits,
      totalChars,
      extrapolation,
      stages,
    },
    scenes: sceneScores.map((score, idx) => ({
      ...score,
      durationSec: Number(((sceneResults[idx].sceneDurationMs ?? 0) / 1000).toFixed(3)),
      llmCalls: (sceneResults[idx].callLogs ?? []).length,
      predictions: sceneResults[idx].predictions,
    })),
    forensics: {
      falsePositives: sceneScores.flatMap((s) => s.forensics.falsePositives),
      falseNegatives: sceneScores.flatMap((s) => s.forensics.falseNegatives),
      wrongRoles: sceneScores.flatMap((s) => s.forensics.wrongRoles),
      wrongFrames: sceneScores.flatMap((s) => s.forensics.wrongFrames),
      wrongOrders: sceneScores.flatMap((s) => s.forensics.wrongOrders),
      failedTraps: sceneScores.flatMap((s) => s.forensics.failedTraps),
      parseErrors,
      unresolvedOutputs,
    },
  }
}

/** Runs a full strategy across all selected scenes with bounded concurrency. */
export async function runStrategyBenchmark({
  strategyId,
  scenes,
  model,
  url,
  datasetPath = '',
  datasetVersion = 1,
  concurrency = 3,
  chunkSize = 25,
  overlap = 3,
  p0BatchSize = 16,
  verifyBatchSize = null,
  maxTargetUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits,
  maxTargetWords = DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords,
  contextUnits = DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits,
  timeoutMs = 5 * 60_000,
  maxTokensOverride = null,
  unitsPerBook = EXTRAPOLATION_TARGETS.unitsPerBookPlaceWindow,
  chatRequestImpl = benchChatRequest,
  onSceneComplete = null,
} = {}) {
  const limit = createLimiter(concurrency)
  const callLlm = ({ prompt, effort, enableThinking = null, maxTokens }) => limit(() => chatRequestImpl(url, {
    model,
    messages: [{ role: 'user', content: prompt }],
    effort,
    ...(typeof enableThinking === 'boolean' ? { enableThinking } : {}),
    maxTokens,
    timeoutMs,
  }))

  const startedAt = performance.now()
  let finishedCount = 0
  const sceneResults = await Promise.all(scenes.map(async (scene) => {
    const out = await runStrategyOnScene(strategyId, scene, {
      callLlm,
      chunkSize,
      overlap,
      p0BatchSize,
      verifyBatchSize,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      maxTokensOverride,
    })
    finishedCount += 1
    if (onSceneComplete) {
      onSceneComplete({ strategyId, sceneId: scene.id, done: finishedCount, total: scenes.length, durationMs: out.sceneDurationMs })
    }
    return { scene, ...out }
  }))
  const wallClockSec = (performance.now() - startedAt) / 1000

  const meta = STRATEGIES[strategyId]
  const isRound2 = strategyId === 'P6-ctx-focused-none'
    || strategyId === 'P7-ctx-focused-low'
    || strategyId === 'P8-ctx-grounded-none'
    || strategyId === 'P9-ctx-grounded-low'
  const isRound3 = strategyId === 'P10-anchored-bins-nothink'
    || strategyId === 'P11-anchored-bins-think'
    || strategyId === 'P12-anchored-grounded-think'
    || strategyId === 'P13-fast-extract-think-verify'
  const effectiveVerifyBatchSize = verifyBatchSize ?? meta?.verifyBatchSize ?? 8

  return scoreRun({
    strategyId,
    model,
    url,
    datasetPath,
    datasetVersion,
    config: {
      concurrency,
      ...(isRound3
        ? {
            maxTargetUnits,
            maxTargetWords,
            contextUnits,
            placeAnchored: true,
            enableThinking: meta?.enableThinking ?? false,
            ...(strategyId === 'P13-fast-extract-think-verify'
              ? {
                  verifyBatchSize: effectiveVerifyBatchSize,
                  verifyEnableThinking: true,
                  verifyMaxTokens: maxTokensOverride ? Math.max(maxTokensOverride, meta.verifyMaxTokens) : meta.verifyMaxTokens,
                }
              : {}),
          }
        : isRound2
          ? { maxTargetUnits, maxTargetWords, contextUnits }
          : { chunkSize, overlap, p0BatchSize, verifyBatchSize: effectiveVerifyBatchSize }),
      effort: meta?.effort ?? 'none',
      maxTokens: maxTokensOverride ?? meta?.maxTokens ?? 4096,
    },
    sceneResults,
    wallClockSec,
    unitsPerBook,
  })
}

// ---- 7. Markdown comparison reports & file persistence ------------------------------------------------------

function fmtPct(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'N/A'
}

function fmtDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return 'N/A'
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const mins = Math.floor(seconds / 60)
  const remSec = Math.round(seconds % 60)
  if (mins < 60) return `${mins}m ${remSec}s`
  const hrs = Math.floor(mins / 60)
  const remMin = mins % 60
  return `${hrs}h ${remMin}m`
}

function fmtTokens(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

function strategyRank(strategyId) {
  const idx = STRATEGY_ORDER.indexOf(strategyId)
  return idx >= 0 ? idx : 999
}

/** Formats one or more benchmark run reports into a unified Markdown comparison report. */
export function formatMarkdownReport(reports) {
  const sorted = [...reports].sort((a, b) =>
    String(a.model ?? '').localeCompare(String(b.model ?? ''))
    || strategyRank(a.strategy) - strategyRank(b.strategy)
    || String(a.strategy ?? '').localeCompare(String(b.strategy ?? '')),
  )
  const lines = []
  const sample = sorted[0]
  lines.push('# Relation Extraction Prompt Benchmark Summary')
  lines.push('')
  if (sample?.dataset) {
    lines.push(`- **Runs compared:** ${sorted.length}`)
    lines.push(`- **Dataset:** ${sample.dataset.sceneCount} scenes, ${sample.dataset.unitCount} units, ${sample.dataset.goldCount} gold events, ${sample.dataset.trapCount} traps`)
    lines.push(`- **Extrapolation targets:** ${EXTRAPOLATION_TARGETS.bibleVerses.toLocaleString('en-US')} Bible verses; ${EXTRAPOLATION_TARGETS.libraryBooks} books (~${sample.operational?.extrapolation?.unitsPerBookAssumed ?? EXTRAPOLATION_TARGETS.unitsPerBookPlaceWindow} place-window units/book)`)
    lines.push('')
  }

  // Table 1: Headline Quality Metrics
  lines.push('## 1. Headline Quality Metrics')
  lines.push('')
  lines.push('| Strategy | Model | Pres P | Pres R | Pres F1 | Curr-only F1 | Exact Role | Coarse Role | Frame Acc | Flashback R | Order Acc | Pronoun R | Trap Rej | NO F1 | Archaic-EN F1 |')
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const r of sorted) {
    const m = r.metrics
    lines.push([
      '',
      r.strategy,
      r.model,
      fmtPct(m.presence.precision),
      fmtPct(m.presence.recall),
      `**${fmtPct(m.presence.f1)}**`,
      fmtPct(m.currentOnly.f1),
      fmtPct(m.exactRole.accuracy),
      fmtPct(m.coarseRole.accuracy),
      fmtPct(m.frame.accuracy),
      fmtPct(m.flashback.recall),
      fmtPct(m.withinUnitOrder.accuracy),
      fmtPct(m.pronounCoref.recall),
      fmtPct(m.traps.rejectionRate),
      fmtPct(m.slices?.norwegian?.presence?.f1),
      fmtPct(m.slices?.archaicEnglish?.presence?.f1),
      '',
    ].join(' | ').trim())
  }
  lines.push('')

  // Table 2: Speed, Tokens, Validity & Library Extrapolation
  lines.push('## 2. Operational Cost, Validity & Full-Library Extrapolation')
  lines.push('')
  lines.push('| Strategy | Model | Schema Valid | JSON Valid | Calls | Prompt Tok | Compl Tok | Reason Chars | Wall Time | Est. 5,616 Bible | Est. 254 Books | TP / FP / FN | Failed Traps |')
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const r of sorted) {
    const op = r.operational
    const p = r.metrics.presence
    const t = r.metrics.traps
    lines.push([
      '',
      r.strategy,
      r.model,
      fmtPct(op.schemaValidityRate),
      fmtPct(op.jsonParseRate),
      String(op.totalLlmCalls),
      fmtTokens(op.promptTokens),
      fmtTokens(op.completionTokens),
      fmtTokens(op.reasoningChars),
      fmtDuration(op.wallClockSec),
      fmtDuration(op.extrapolation?.estBibleSec),
      fmtDuration(op.extrapolation?.estLibrarySec),
      `${p.tp}/${p.fp}/${p.fn}`,
      `${t.failed}/${t.total}`,
      '',
    ].join(' | ').trim())
  }
  lines.push('')

  // Table 3: Per-Genre Presence F1 Breakdown
  const allGenres = [...new Set(sorted.flatMap((r) => Object.keys(r.metrics?.slices?.byGenre ?? {})))].sort()
  if (allGenres.length > 0) {
    lines.push('## 3. Per-Genre Presence F1 Breakdown')
    lines.push('')
    lines.push(`| Strategy | Model | ${allGenres.join(' | ')} |`)
    lines.push(`| --- | --- | ${allGenres.map(() => '---:').join(' | ')} |`)
    for (const r of sorted) {
      const cells = allGenres.map((genre) => fmtPct(r.metrics?.slices?.byGenre?.[genre]?.presence?.f1))
      lines.push(`| ${r.strategy} | ${r.model} | ${cells.join(' | ')} |`)
    }
    lines.push('')
  }

  // Table 4: Per-Trap-Tag Rejection Rate Breakdown
  const allTrapTags = [...new Set(sorted.flatMap((r) => Object.keys(r.metrics?.traps?.byTag ?? {})))].sort()
  if (allTrapTags.length > 0) {
    lines.push('## 4. Trap Rejection Rate by Category')
    lines.push('')
    lines.push(`| Strategy | Model | ${allTrapTags.join(' | ')} |`)
    lines.push(`| --- | --- | ${allTrapTags.map(() => '---:').join(' | ')} |`)
    for (const r of sorted) {
      const cells = allTrapTags.map((tag) => fmtPct(r.metrics?.traps?.byTag?.[tag]?.rejectionRate))
      lines.push(`| ${r.strategy} | ${r.model} | ${cells.join(' | ')} |`)
    }
    lines.push('')
  }

  // Table 5: Error Forensics Counts
  lines.push('## 5. Error Forensics Summary')
  lines.push('')
  lines.push('| Strategy | Model | FPs | FNs | Wrong Role | Wrong Frame | Wrong Order | Failed Traps | Parse Errs | Unresolved |')
  lines.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const r of sorted) {
    const f = r.forensics ?? {}
    lines.push([
      '',
      r.strategy,
      r.model,
      String(f.falsePositives?.length ?? 0),
      String(f.falseNegatives?.length ?? 0),
      String(f.wrongRoles?.length ?? 0),
      String(f.wrongFrames?.length ?? 0),
      String(f.wrongOrders?.length ?? 0),
      String(f.failedTraps?.length ?? 0),
      String(f.parseErrors?.length ?? 0),
      String(f.unresolvedOutputs?.length ?? 0),
      '',
    ].join(' | ').trim())
  }
  lines.push('')

  return `${lines.join('\n')}`
}

export function writeRunArtifacts(outDir, reports) {
  mkdirSync(outDir, { recursive: true })
  const writtenFiles = []
  for (const report of reports) {
    const filename = `${sanitizeFileSegment(report.strategy)}__${sanitizeFileSegment(report.model)}.json`
    const filePath = join(outDir, filename)
    writeFileSync(filePath, `${JSON.stringify(report, null, 2)}\n`)
    writtenFiles.push(filePath)
  }
  const markdown = formatMarkdownReport(reports)
  const summaryPath = join(outDir, 'summary.md')
  writeFileSync(summaryPath, markdown)
  return { writtenFiles, summaryPath, markdown }
}

/** Loads all `<strategy>__<model>.json` reports from `dir`, re-aggregates them, and writes `summary.md`. */
export function compareResultDir(dir) {
  if (!existsSync(dir)) throw new Error(`Comparison directory does not exist: ${dir}`)
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json') && name.includes('__'))
    .sort()
  if (files.length === 0) throw new Error(`No benchmark result files (*__*.json) found in ${dir}`)

  const reports = []
  for (const name of files) {
    const raw = JSON.parse(readFileSync(join(dir, name), 'utf8'))
    if (raw && raw.strategy && raw.metrics && raw.operational) {
      reports.push(raw)
    }
  }
  if (reports.length === 0) throw new Error(`No valid benchmark result JSON files found in ${dir}`)
  const markdown = formatMarkdownReport(reports)
  const summaryPath = join(dir, 'summary.md')
  writeFileSync(summaryPath, markdown)
  return { reports, summaryPath, markdown }
}

export function validateDataset(dataset) {
  if (!dataset || typeof dataset !== 'object' || !Array.isArray(dataset.scenes) || dataset.scenes.length === 0) {
    throw new Error('Dataset must be a JSON object with a non-empty scenes[] array.')
  }
  for (const scene of dataset.scenes) {
    if (!scene?.id || !Array.isArray(scene.units) || !Array.isArray(scene.people) || !Array.isArray(scene.places)) {
      throw new Error(`Invalid scene entry "${scene?.id ?? 'unknown'}": requires id, units[], people[], places[].`)
    }
  }
  return dataset
}

// ---- 8. CLI -------------------------------------------------------------------------------------------------

const VALUE_OPTIONS = new Set([
  'dataset',
  'url',
  'model',
  'strategies',
  'scenes',
  'concurrency',
  'out',
  'compare',
  'chunk-size',
  'overlap',
  'p0-batch-size',
  'verify-batch-size',
  'max-target-units',
  'max-target-words',
  'context-units',
  'timeout-ms',
  'max-tokens',
  'units-per-book',
])
const BOOLEAN_FLAGS = new Set(['all', 'help', 'h'])

export function parseCliArgs(argv) {
  const options = new Map()
  const flags = new Set()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h') { flags.add('help'); continue }
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (BOOLEAN_FLAGS.has(name)) {
      flags.add(name)
      continue
    }
    if (eq >= 0) {
      options.set(name, arg.slice(eq + 1))
      continue
    }
    if (VALUE_OPTIONS.has(name)) {
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        options.set(name, next)
        i += 1
      }
      continue
    }
    flags.add(name)
  }
  return {
    option: (name) => options.get(name),
    flag: (name) => flags.has(name),
  }
}

function usageText() {
  return [
    'Usage:',
    '  bench-relation-prompts.mjs --model <id> [--strategies P0,P1,... | --all] [--url <url>] [--dataset <path>] [--scenes <csv>] [--concurrency <N>] [--out <dir>]',
    '  bench-relation-prompts.mjs --compare <results-dir>',
    '',
    'Strategies:',
    ...STRATEGY_ORDER.map((id) => `  ${STRATEGIES[id].shortId.padEnd(4)} (${id}): ${STRATEGIES[id].description}`),
    '',
    'Defaults:',
    `  --dataset     ${DEFAULT_DATASET_PATH}`,
    `  --url         ${DEFAULT_URL}`,
    `  --out         ${DEFAULT_OUT_DIR}`,
    '  --concurrency 3',
  ].join('\n')
}

async function main() {
  const { option, flag } = parseCliArgs(process.argv.slice(2))
  if (flag('help')) {
    console.log(usageText())
    return
  }

  const compareDir = option('compare')
  if (compareDir) {
    const { summaryPath, markdown, reports } = compareResultDir(resolve(compareDir))
    console.log(markdown)
    console.error(`Aggregated ${reports.length} benchmark result(s) -> ${summaryPath}`)
    return
  }

  const model = option('model')
  if (!model) {
    console.error('Error: --model <id> is required (or use --compare <dir> to aggregate existing results).\n')
    console.error(usageText())
    process.exit(2)
  }

  const datasetPath = resolve(option('dataset') ?? DEFAULT_DATASET_PATH)
  if (!existsSync(datasetPath)) {
    console.error(`Error: dataset file not found at ${datasetPath}`)
    process.exit(1)
  }
  const dataset = validateDataset(JSON.parse(readFileSync(datasetPath, 'utf8')))

  const sceneFilterRaw = option('scenes')
  let scenes = dataset.scenes
  if (sceneFilterRaw) {
    const wanted = new Set(sceneFilterRaw.split(',').map((s) => s.trim()).filter(Boolean))
    scenes = dataset.scenes.filter((scene) => wanted.has(scene.id))
    const missing = [...wanted].filter((id) => !scenes.some((s) => s.id === id))
    if (missing.length > 0) {
      console.error(`Error: unknown scene ID(s): ${missing.join(', ')}`)
      process.exit(2)
    }
  }

  const strategyIds = resolveStrategyIds(option('strategies'), { all: flag('all') })
  const url = option('url') ?? DEFAULT_URL
  const outDir = resolve(option('out') ?? DEFAULT_OUT_DIR)
  const concurrency = Math.max(1, Math.floor(Number(option('concurrency') ?? 3) || 3))
  const chunkSize = Math.max(1, Math.floor(Number(option('chunk-size') ?? 25) || 25))
  const overlap = Math.max(0, Math.floor(Number(option('overlap') ?? 3) || 0))
  const p0BatchSize = Math.max(1, Math.floor(Number(option('p0-batch-size') ?? 16) || 16))
  const verifyBatchSize = option('verify-batch-size') !== undefined
    ? Math.max(1, Math.floor(Number(option('verify-batch-size')) || 8))
    : null
  const maxTargetUnits = Math.max(1, Math.floor(Number(option('max-target-units') ?? DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits) || DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetUnits))
  const maxTargetWords = Math.max(1, Math.floor(Number(option('max-target-words') ?? DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords) || DEFAULT_ROUND2_WINDOW_OPTIONS.maxTargetWords))
  const contextUnits = option('context-units') !== undefined
    ? Math.max(0, Math.floor(Number(option('context-units')) || 0))
    : DEFAULT_ROUND2_WINDOW_OPTIONS.contextUnits
  const timeoutMs = Math.max(1000, Math.floor(Number(option('timeout-ms') ?? 300_000) || 300_000))
  const maxTokensOverride = option('max-tokens') ? Math.max(256, Math.floor(Number(option('max-tokens')))) : null
  const unitsPerBook = Math.max(1, Math.floor(Number(option('units-per-book') ?? EXTRAPOLATION_TARGETS.unitsPerBookPlaceWindow) || EXTRAPOLATION_TARGETS.unitsPerBookPlaceWindow))

  console.error(`Benchmarking model=${model} against ${url} on ${scenes.length} scenes (${strategyIds.join(', ')}), concurrency=${concurrency}`)
  const reports = []
  for (const strategyId of strategyIds) {
    console.error(`\n>>> Running ${strategyId} ...`)
    const report = await runStrategyBenchmark({
      strategyId,
      scenes,
      model,
      url,
      datasetPath,
      datasetVersion: dataset.version ?? 1,
      concurrency,
      chunkSize,
      overlap,
      p0BatchSize,
      verifyBatchSize,
      maxTargetUnits,
      maxTargetWords,
      contextUnits,
      timeoutMs,
      maxTokensOverride,
      unitsPerBook,
      onSceneComplete: ({ sceneId, done, total, durationMs }) => {
        console.error(`  [${strategyId}] ${done}/${total} ${sceneId} (${(durationMs / 1000).toFixed(1)}s)`)
      },
    })
    reports.push(report)
    writeRunArtifacts(outDir, [report])
    const m = report.metrics
    console.error(`  [${strategyId}] DONE in ${report.operational.wallClockSec.toFixed(1)}s | Pres F1=${fmtPct(m.presence.f1)} (P=${fmtPct(m.presence.precision)} R=${fmtPct(m.presence.recall)}) | Curr F1=${fmtPct(m.currentOnly.f1)} | Role=${fmtPct(m.exactRole.accuracy)} | Frame=${fmtPct(m.frame.accuracy)} | Order=${fmtPct(m.withinUnitOrder.accuracy)} | Pron=${fmtPct(m.pronounCoref.recall)} | Trap=${fmtPct(m.traps.rejectionRate)} | Valid=${fmtPct(report.operational.schemaValidityRate)}`)
  }

  const { writtenFiles, summaryPath, markdown } = writeRunArtifacts(outDir, reports)
  console.log(markdown)
  console.error(`\nWrote ${writtenFiles.length} forensics JSON file(s) and summary -> ${summaryPath}`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
