import type { EngineInterface } from 'claude-code'
import { isRecord } from './acp/json'
import type { Adapter } from './adapter'
import { isModel } from './prompt'

// One harness's named model combinations from ~/.claude/agent-fleet/models.json. model is a model id, or
// for a harness with tiers a tier word, resolved as a model line is.
export type Named = { readonly model: string; readonly thinking?: string; readonly about?: string }
export type NamedModels = { readonly default?: string; readonly models: Readonly<Record<string, Named>> }

export const MODEL_FILE = '.claude/agent-fleet/models.json'
const NAME = /^[A-Za-z0-9_.-]+$/

type Known = ReadonlyMap<string, Pick<Adapter, 'name' | 'thinking'>>

// Each invalid part is skipped with one line saying why; the valid parts are kept.
export function parseModelFile(text: string, adapters: Known): { named: Map<string, NamedModels>; skipped: string[] } {
  const named = new Map<string, NamedModels>()
  const skipped: string[] = []
  const skip = (why: string) => skipped.push(`fleet skipped ${why} in ~/${MODEL_FILE}.`)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    skip('the whole file: it is not valid JSON')
    return { named, skipped }
  }
  if (!isRecord(parsed)) {
    skip('the whole file: it is not a JSON object')
    return { named, skipped }
  }
  for (const [harness, given] of Object.entries(parsed)) {
    const adapter = adapters.get(harness)
    if (!adapter) {
      skip(`"${harness}": fleet has no harness of that name`)
      continue
    }
    if (!isRecord(given) || !isRecord(given.models)) {
      skip(`"${harness}": it has no "models" object`)
      continue
    }
    const models: Record<string, Named> = {}
    for (const [name, entry] of Object.entries(given.models)) {
      const at = `${harness} model "${name}"`
      if (!NAME.test(name)) skip(`${at}: a name has only letters, digits, _, - and .`)
      else if (!isRecord(entry) || typeof entry.model !== 'string' || !isModel(entry.model)) skip(`${at}: it has no valid "model"`)
      else if (entry.thinking !== undefined && (typeof entry.thinking !== 'string' || !adapter.thinking.includes(entry.thinking)))
        skip(`${at}: "thinking" must be one of ${adapter.thinking.join(', ') || 'nothing, as it takes no thinking level'}`)
      else if (entry.about !== undefined && typeof entry.about !== 'string') skip(`${at}: "about" must be text`)
      else
        models[name] = {
          model: entry.model,
          ...(typeof entry.thinking === 'string' ? { thinking: entry.thinking } : {}),
          ...(typeof entry.about === 'string' ? { about: entry.about } : {}),
        }
    }
    const fallback = given.default
    const valid = typeof fallback === 'string' && Object.hasOwn(models, fallback)
    if (fallback !== undefined && !valid) skip(`the ${harness} "default": it names no entry of its "models"`)
    named.set(harness, { ...(valid ? { default: fallback } : {}), models })
  }
  return { named, skipped }
}

// Read once at session start. A missing file is no model file.
export async function readModelFile(
  $: Pick<EngineInterface, 'env' | 'fs'>,
  adapters: Known,
): Promise<{ named: Map<string, NamedModels>; skipped: string[] }> {
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  const text = home ? await $.fs.read(`${home}/${MODEL_FILE}`).catch(() => undefined) : undefined
  return typeof text === 'string' ? parseModelFile(text, adapters) : { named: new Map(), skipped: [] }
}
