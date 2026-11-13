import type { EngineInterface } from 'claude-code'

// ~/.claude/agent-fleet/activity/<agentId>.jsonl: what each fleet agent's runs do, for tools that show a
// worker's state whatever its harness. $.fs writes only whole files, so each agent's lines are kept here
// for the life of the process, seeded from the file once so a new process keeps the earlier lines.
const written = new Map<string, Promise<string[]>>()

export type ActivityEvent =
  | { event: 'start'; session?: string; model?: string }
  | { event: 'session'; session: string }
  | { event: 'heartbeat' }
  | { event: 'step'; stepId: string; kind: string; title: string; path?: string }
  | { event: 'waiting'; title?: string }
  | { event: 'resumed' }
  | { event: 'end'; outcome: 'done' | 'error' | 'cancelled' | 'timeout' }

export type Activity = (line: ActivityEvent) => void

const isJson = (line: string) => {
  try {
    JSON.parse(line)
    return true
  } catch {
    return false
  }
}

// One agent's writer. Best effort and never awaited: a failed write leaves the run as it is.
export function activityOf(
  $: Pick<EngineInterface, 'fs' | 'clock' | 'session'>,
  home: string | undefined,
  agentId: string,
  harness: string,
): Activity {
  if (!home) return () => {}
  const path = `${home}/.claude/agent-fleet/activity/${agentId}.jsonl`
  // Without the owning session's id a line is no use to a reader, so none is written.
  const parentSessionId = Promise.resolve()
    .then(() => $.session.id())
    .catch(() => undefined)
  return (line) => {
    const at = Promise.resolve()
      .then(() => $.clock.now())
      .catch(() => Date.now())
    const earlier =
      written.get(agentId) ??
      Promise.resolve()
        .then(() => $.fs.read(path))
        .then((text) => text.split('\n').filter(isJson))
        .catch(() => [])
    const next = earlier.then(async (lines) => {
      const owner = await parentSessionId
      if (!owner) return lines
      const cwd =
        line.event === 'start'
          ? {
              cwd: await Promise.resolve()
                .then(() => $.session.cwd())
                .catch(() => ''),
            }
          : {}
      const common = { v: 1, ts: new Date(await at).toISOString(), agentId, parentSessionId: owner, harness }
      const all = [...lines, JSON.stringify({ ...common, ...line, ...cwd })]
      await $.fs.write(path, all.map((kept) => `${kept}\n`).join('')).catch(() => {})
      return all
    })
    written.set(
      agentId,
      next.catch(() => earlier),
    )
  }
}
