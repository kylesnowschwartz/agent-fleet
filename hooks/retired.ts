import type { Adapter } from './adapter'

// The model file's ids that the live list lacks. A tier word is resolved against the list, so never one.
// pi lists only providers it holds a credential for here, so an id whose provider the list lacks counts
// as unreachable, not retired, and is left out. An empty list proves nothing: no id is retired.
const providerOf = (id: string) => (id.includes('/') ? id.slice(0, id.indexOf('/')) : undefined)
export function retiredIds(adapter: Pick<Adapter, 'name' | 'tiers'>, ids: readonly string[], listed: readonly string[]): string[] {
  const live = new Set(listed)
  const providers = new Set(listed.map(providerOf))
  const tiers = Object.keys(adapter.tiers?.about ?? {})
  return [...new Set(ids)].filter((id) => !tiers.includes(id) && !live.has(id) && providers.has(providerOf(id)))
}
