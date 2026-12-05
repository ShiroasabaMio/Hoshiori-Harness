/**
 * Generic extension points for `compaction-basic`:
 * 1. Registerable summary templates (instruction + checkpoint preamble) keyed by style name.
 * 2. Injectable runtime policy resolvers scoped to a Cordis root context so product
 *    plugins can supply dynamic compaction thresholds/models without creating reverse
 *    dependencies inside the upstream engine.
 *
 * @module @deepseek-ai/dsh-compaction-basic/extensions
 */

import { Context } from '@deepseek-ai/cordis'
import type { BasicCompactionConfig } from './types.ts'

/** Custom summarization prompt and durable checkpoint preamble for a named summary style. */
export interface CompactionSummaryTemplate {
  /** Final user instruction appended to the replayed conversation prefix. */
  readonly instruction: string
  /** Framing text prepended to the synthesized checkpoint message. */
  readonly checkpointPreamble: string
}

/** Function returning a partial compaction policy override for the current runtime state. */
export type CompactionPolicyResolver = () => Partial<BasicCompactionConfig> | undefined

type PolicyListener = (patch: Partial<BasicCompactionConfig> | undefined) => void

interface RootPolicyHub {
  readonly resolvers: Set<CompactionPolicyResolver>
  readonly listeners: Set<PolicyListener>
}

const summaryTemplates = new Map<string, CompactionSummaryTemplate>()
const policyHubs = new WeakMap<object, RootPolicyHub>()

function rootKey(ctx: Context): object {
  return ctx[Context.root] ?? ctx
}

function getOrCreateHub(ctx: Context): RootPolicyHub {
  const key = rootKey(ctx)
  let hub = policyHubs.get(key)
  if (hub === undefined) {
    hub = { resolvers: new Set(), listeners: new Set() }
    policyHubs.set(key, hub)
  }
  return hub
}

function collectPolicyPatch(hub: RootPolicyHub): Partial<BasicCompactionConfig> | undefined {
  let merged: Partial<BasicCompactionConfig> | undefined
  for (const resolver of hub.resolvers) {
    const patch = resolver()
    if (patch !== undefined) {
      merged = merged === undefined ? { ...patch } : { ...merged, ...patch }
    }
  }
  return merged
}

/**
 * Register a named summary template (e.g. `'companion'`) used by `summarizeWithLlm`
 * and `frameSummary` when `summaryStyle` matches `name`.
 * @param name - Non-empty summary style identifier (must not be `'coding'`).
 * @param template - Summarization instruction and checkpoint preamble pair.
 * @returns Disposer that unregisters the template when it is still active.
 */
export function registerCompactionSummaryTemplate(
  name: string,
  template: CompactionSummaryTemplate,
): () => void {
  const normalized = name.trim()
  if (normalized.length === 0 || normalized === 'coding') {
    throw new Error(`CompactionSummaryTemplate: invalid template name ${JSON.stringify(name)}`)
  }
  const frozen: CompactionSummaryTemplate = Object.freeze({
    instruction: template.instruction,
    checkpointPreamble: template.checkpointPreamble,
  })
  summaryTemplates.set(normalized, frozen)
  return () => {
    if (summaryTemplates.get(normalized) === frozen) {
      summaryTemplates.delete(normalized)
    }
  }
}

/**
 * Look up a previously registered summary template by style name.
 * @param name - Summary style identifier.
 * @returns Registered template, or `undefined` when falling back to the built-in `'coding'` template.
 */
export function getCompactionSummaryTemplate(name: string): CompactionSummaryTemplate | undefined {
  return summaryTemplates.get(name)
}

/**
 * Register a dynamic compaction policy resolver scoped to `ctx`'s root context.
 * All active `BasicCompactionEngine` instances under that root (including preset-isolated
 * child contexts) immediately receive the resolved policy snapshot and future updates.
 * @param ctx - Any Cordis context belonging to the target host root.
 * @param resolver - Callback returning the current partial policy override.
 * @returns Disposer that removes the resolver.
 */
export function registerCompactionPolicyResolver(
  ctx: Context,
  resolver: CompactionPolicyResolver,
): () => void {
  const hub = getOrCreateHub(ctx)
  hub.resolvers.add(resolver)
  notifyCompactionPolicyChanged(ctx)
  return () => {
    hub.resolvers.delete(resolver)
    notifyCompactionPolicyChanged(ctx)
  }
}

/**
 * Re-evaluate registered policy resolvers on `ctx`'s root context and push the
 * merged snapshot (or `undefined` when all resolvers are unregistered) to all
 * subscribed compaction engines.
 * @param ctx - Any Cordis context belonging to the target host root.
 */
export function notifyCompactionPolicyChanged(ctx: Context): void {
  const hub = policyHubs.get(rootKey(ctx))
  if (hub === undefined) return
  const patch = collectPolicyPatch(hub)
  for (const listener of hub.listeners) {
    listener(patch)
  }
}

/**
 * Subscribe a compaction engine to initial and future runtime policy updates on `ctx`'s root.
 * @param ctx - Engine context.
 * @param listener - Handler invoked with each merged policy patch.
 * @returns Disposer that unsubscribes the engine.
 */
export function subscribeCompactionPolicyUpdates(
  ctx: Context,
  listener: PolicyListener,
): () => void {
  const hub = getOrCreateHub(ctx)
  hub.listeners.add(listener)
  const initial = collectPolicyPatch(hub)
  if (initial !== undefined) {
    listener(initial)
  }
  return () => {
    hub.listeners.delete(listener)
  }
}
