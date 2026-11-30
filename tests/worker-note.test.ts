import { expect, test } from 'claude-code/testing'
import { CODEX_READ_ONLY_NOTE, CODEX_WORKER_NOTE } from '../hooks/adapters/codex'
import { CLAUDE_MD_POINTER, notedPrompt, WORKER_NOTE_BREAK } from '../hooks/turn'
import { arrange, lines, onStat, run, type Spawn, STEP, split } from './helpers'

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

const FILE = { value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false } }
// The session folder's files: those listed are there, CLAUDE.md and AGENTS.md otherwise are not.
const folderHolds = (files: string[]) => (path: string) => {
  const name = path.split('/').at(-1) ?? path
  if (name !== 'CLAUDE.md' && name !== 'AGENTS.md') return undefined
  if (files.includes(name)) return FILE
  throw new Error('ENOENT')
}

test('a new session in a folder with CLAUDE.md and no AGENTS.md is pointed to CLAUDE.md, after the worker note', async ($, on) => {
  const spawns: Spawn[] = []
  arrange(on, spawns, split(lines))
  onStat(on, folderHolds(['CLAUDE.md']))
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'model: gpt-6-luna\nfix the bug' })
  await run($)
  await $.turn.start({ turnId: 't2', agentId: 'a1', text: 'and now the tests' })
  await run($, { ...STEP, turnId: 't2', messageCount: 2 })
  expect(spawns[0]?.input).toBe(`${CODEX_WORKER_NOTE} ${CLAUDE_MD_POINTER}${WORKER_NOTE_BREAK}fix the bug`)
  expect(spawns[1]?.input).toBe('and now the tests')
})

for (const files of [['CLAUDE.md', 'AGENTS.md'], []]) {
  test(`a folder holding [${files.join(', ')}] gets no CLAUDE.md pointer`, async ($, on) => {
    const spawns: Spawn[] = []
    arrange(on, spawns, split(lines))
    onStat(on, folderHolds(files))
    await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'model: gpt-6-luna\nfix the bug' })
    await run($)
    expect(spawns[0]?.input).toBe(`${CODEX_WORKER_NOTE}${WORKER_NOTE_BREAK}fix the bug`)
  })
}

test('the CLAUDE.md pointer is the whole note without a worker note, and never on a follow-up, slash command or empty prompt', () => {
  expect(notedPrompt({}, 'fix the bug', true, false, true)).toBe(`${CLAUDE_MD_POINTER}${WORKER_NOTE_BREAK}fix the bug`)
  const codexLike = { workerNote: () => CODEX_WORKER_NOTE }
  expect(notedPrompt(codexLike, 'fix the bug', true, false, true)).toBe(
    `${CODEX_WORKER_NOTE} ${CLAUDE_MD_POINTER}${WORKER_NOTE_BREAK}fix the bug`,
  )
  expect(notedPrompt({}, 'fix the bug', false, false, true)).toBe('fix the bug')
  expect(notedPrompt({}, '/compact', true, false, true)).toBe('/compact')
  expect(notedPrompt({}, '', true, false, true)).toBe('')
})
