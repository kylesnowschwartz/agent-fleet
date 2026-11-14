import type { EngineInterface } from 'claude-code'
import { isRecord } from './acp/json'
import type { Adapter } from './adapter'
import { refreshModels } from './models'
import type { World } from './world'

// When each harness's model file ids were last compared with its live list, in epoch milliseconds.
const CHECKED = '.claude/agent-fleet/models-checked.json'
const DAY = 24 * 60 * 60 * 1000
// Harnesses check side by side, so one may overwrite another's time: that harness checks again next session.

// The model file's ids that the live list lacks. A tier word is resolved against the list, so never one.
// pi lists only providers it holds a credential for here, so an id whose provider the list lacks counts
// as unreachable, not retired, and is left out.
const providerOf = (id: string) => (id.includes('/') ? id.slice(0, id.indexOf('/')) : undefined)
export function retiredIds(adapter: Pick<Adapter, 'name' | 'tiers'>, ids: readonly string[], listed: readonly string[]): string[] {
  const live = new Set(listed)
  const providers = new Set(listed.map(providerOf))
  const tiers = Object.keys(adapter.tiers?.about ?? {})
  return [...new Set(ids)].filter((id) => !tiers.includes(id) && !live.has(id) && providers.has(providerOf(id)))
}

// Refreshes the harness's cached list, then at most once a day logs each model file name whose id the
// list lacks. Silent when the harness cannot list its models; never rejects.
export async function refreshAndCheckModels(
  $: Pick<EngineInterface, 'store' | 'process' | 'env' | 'fs' | 'clock' | 'ui'>,
  world: World,
  adapter: Adapter,
): Promise<void> {
  try {
    const listed = await refreshModels($, adapter)
    const named = world.named.get(adapter.name)
    const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
    if (!listed || !named || !home) return
    const path = `${home}/${CHECKED}`
    const text = await $.fs.read(path).catch(() => '{}')
    let checked: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed)) checked = parsed
    } catch {}
    const now = await $.clock.now()
    const last = checked[adapter.name]
    if (typeof last === 'number' && now - last < DAY) return
    await $.fs.write(path, `${JSON.stringify({ ...checked, [adapter.name]: now })}\n`)
    const retired = retiredIds(
      adapter,
      Object.values(named.models).map((n) => n.model),
      listed,
    )
    if (retired.length === 0) return
    const names = Object.entries(named.models)
      .filter(([, n]) => retired.includes(n.model))
      .map(([name, n]) => `${name} (${n.model})`)
    $.ui.log(
      `fleet: ${adapter.name} no longer lists ${names.join(', ')} from ~/.claude/agent-fleet/models.json. Run /fleet:models to compare and fix the file.`,
    )
  } catch {}
}
