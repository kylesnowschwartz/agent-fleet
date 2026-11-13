import { expect, test } from 'claude-code/testing'
import { arrange, lines, run, type Spawn, STEP, split } from './helpers'

const BAD = 'tools: readRead hello.txt\nsummarize it'
const REMINDER = [{ role: 'user' as const, text: 'Your final report is delivered through SubagentHandback.', toolUses: [] }]

test('an invalid prompt line is handed back once, as a SubagentHandback carrying the refusal, when the spawn hands back', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  store.seed('a1', { handback: true })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: BAD })
  const { result } = await run($)
  expect(result.stopReason).toBe('tool_use')
  expect(result.toolUses).toHaveLength(1)
  expect(result.toolUses[0]?.name).toBe('SubagentHandback')
  expect(result.toolUses[0]?.input).toEqual({ message: expect.stringContaining('Invalid codex prompt line') })
  expect(spawns).toEqual([])
})

test('an invalid prompt line answers as plain text when the agent does not hand back', async ($, on) => {
  const spawns: Spawn[] = []
  arrange(on, spawns, split(lines))
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: BAD })
  const { result } = await run($)
  expect(result.stopReason).toBe('end_turn')
  expect(result.toolUses).toEqual([])
  expect(result.answer).toContain('Invalid codex prompt line')
  expect(spawns).toEqual([])
})

test('a later step of the turn after a handed-back refusal hands back nothing more and starts no harness', async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, split(lines))
  store.seed('a1', { handback: true })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: BAD })
  const first = await run($)
  expect(first.result.toolUses[0]?.name).toBe('SubagentHandback')
  const again = await run($, { ...STEP, index: 1 })
  expect(again.result.toolUses).toEqual([])
  expect(again.result.answer).toBe(first.result.answer)
  expect(spawns).toEqual([])
})

test("the help line is handed back when the engine's reminder asks for a handback", async ($, on) => {
  const spawns: Spawn[] = []
  arrange(on, spawns, split(lines), 0, REMINDER)
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'fleet-help' })
  const { result } = await run($)
  expect(result.toolUses[0]?.name).toBe('SubagentHandback')
  expect(result.toolUses[0]?.input).toEqual({ message: expect.stringContaining('codex prompt lines') })
  expect(spawns).toEqual([])
})
