import { expect, test } from 'claude-code/testing'
import { CODEX_READ_ONLY_NOTE, CODEX_WORKER_NOTE } from '../hooks/adapters/codex'
import { notedPrompt, WORKER_NOTE_BREAK } from '../hooks/turn'
import { arrange, lines, run, type Spawn, STEP, split } from './helpers'

test("a new session's first prompt carries the worker note before the task, and a follow-up does not", async ($, on) => {
  const spawns: Spawn[] = []
  arrange(on, spawns, split(lines))
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'model: gpt-6-luna\nfix the bug' })
  await run($)
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'and now the tests' })
  await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(spawns[0]?.input).toBe(`${CODEX_WORKER_NOTE}${WORKER_NOTE_BREAK}fix the bug`)
  expect(spawns[1]?.input).toBe('and now the tests')
})

test('a read-only run gets the read-only note, which asks for no commits', () => {
  const codexLike = { workerNote: (readOnly: boolean) => (readOnly ? CODEX_READ_ONLY_NOTE : CODEX_WORKER_NOTE) }
  expect(notedPrompt(codexLike, 'review src', true, true)).toBe(`${CODEX_READ_ONLY_NOTE}${WORKER_NOTE_BREAK}review src`)
  expect(CODEX_READ_ONLY_NOTE).not.toContain('commit')
})

test('an adapter without a worker note sends the task unchanged', () => {
  expect(notedPrompt({}, 'fix the bug', true, false)).toBe('fix the bug')
})
