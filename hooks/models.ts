import type { EngineInterface } from 'claude-code'
import { isRecord } from './acp/json'
import { type Adapter, isSize, type ModelSize, type ModelSizes } from './adapter'
import { isModel } from './prompt'

// Each harness's own list, kept across sessions: a description names a model this person's harness
// offers, never one written into fleet that their account may not reach. Read at session start from the
// last refresh, since listing can take seconds and descriptions are fixed when the agent registers.
const key = (adapter: Pick<Adapter, 'name'>) => `models.${adapter.name}`

export async function cachedModels($: Pick<EngineInterface, 'store'>, adapter: Pick<Adapter, 'name'>): Promise<string[]> {
  const stored = await $.store.get(key(adapter)).catch(() => undefined)
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
}

const sizesKey = (adapter: Pick<Adapter, 'name'>) => `sizes.${adapter.name}`

// The limits the harness's list gave for each id at the last refresh; none for a harness whose list gives none.
export async function cachedSizes($: Pick<EngineInterface, 'store'>, adapter: Pick<Adapter, 'name'>): Promise<ModelSizes> {
  const stored = await $.store.get(sizesKey(adapter)).catch(() => undefined)
  if (!isRecord(stored)) return {}
  const sizes: Record<string, ModelSize> = {}
  for (const [id, size] of Object.entries(stored))
    if (isRecord(size) && isSize(size.context) && isSize(size.output)) sizes[id] = { context: size.context, output: size.output }
  return sizes
}

// A failed or empty listing keeps the last good one, and returns no list. Run from the home folder, so
// no project's own config loads before any agent is asked for.
export async function refreshModels(
  $: Pick<EngineInterface, 'store' | 'process' | 'env'>,
  adapter: Adapter,
): Promise<string[] | undefined> {
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  if (!home) return undefined
  const listed = await $.process.run([...adapter.catalogue.argv], { cwd: home, timeoutMs: 30_000 }).catch(() => undefined)
  if (listed?.exitCode !== 0) return undefined
  // The text rides on every request in the agent's description: model ids only.
  const ids = [...new Set(adapter.catalogue.ids(listed.stdout).filter(isModel))]
  if (ids.length === 0) return undefined
  await $.store.set(key(adapter), ids)
  const sizes = adapter.catalogue.sizes?.(listed.stdout)
  if (sizes) await $.store.set(sizesKey(adapter), sizes)
  return ids
}
