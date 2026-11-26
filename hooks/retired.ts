import type { Adapter } from './adapter'

// The model file's ids that the live list lacks. A tier word is resolved against the list, so never one.
// pi lists only providers it holds a credential for here, so an id whose provider the list lacks counts
// as unreachable, not retired, and is left out. pi resolves a provider/id that is part of a listed id of
// that provider to the listed model (google/gemini-2.5-fla runs google/gemini-2.5-flash-lite), so such an
// id is live too; an id with no provider, as Codex's are, must be listed whole. An empty list proves
// nothing: no id is retired.
const providerOf = (id: string) => (id.includes('/') ? id.slice(0, id.indexOf('/')) : undefined)
function resolves(id: string, listed: readonly string[]): boolean {
  const provider = providerOf(id)
  if (provider === undefined) return false
  const rest = id.slice(provider.length + 1).toLowerCase()
  return (
    rest !== '' &&
    listed.some(
      (l) =>
        providerOf(l) === provider &&
        l
          .slice(provider.length + 1)
          .toLowerCase()
          .includes(rest),
    )
  )
}
export function retiredIds(adapter: Pick<Adapter, 'name' | 'tiers'>, ids: readonly string[], listed: readonly string[]): string[] {
  const live = new Set(listed)
  const providers = new Set(listed.map(providerOf))
  const tiers = Object.keys(adapter.tiers?.about ?? {})
  return [...new Set(ids)].filter((id) => !tiers.includes(id) && !live.has(id) && providers.has(providerOf(id)) && !resolves(id, listed))
}
