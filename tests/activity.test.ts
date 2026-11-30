import { expect, test } from 'claude-code/testing'
import { activityText, countModelCall, noActivity, tokensText } from '../hooks/report'
import { arrange, done, runTurn, SID, type Spawn, say, taskOf } from './helpers'

const did = (changed: string[] = [], commands: string[] = [], fetched = 0) => ({
  ...noActivity(),
  changed: new Set(changed),
  commands,
  fetched,
})

test('a run that changed, ran and fetched nothing has no activity line', () => {
  expect(activityText(did())).toBe('')
})

test('the activity line names each part that is not zero', () => {
  expect(activityText(did(['/w/a.ts']))).toBe('Worker activity: changed 1 file (a.ts).')
  expect(activityText(did([], [], 4))).toBe('Worker activity: fetched 4 URLs.')
  expect(activityText(did(['/w/a.ts', '/w/b.ts', '/w/c.md'], ['pnpm test', 'git status'], 1))).toBe(
    'Worker activity: changed 3 files (a.ts, b.ts, c.md); ran 2 commands (pnpm test, git status); fetched 1 URL.',
  )
})

test('long lists are capped, a long command is clipped, and two files of one name keep their paths', () => {
  const commands = Array.from({ length: 12 }, (_, i) => `cmd ${i}`)
  const files = Array.from({ length: 10 }, (_, i) => `/w/f${i}.ts`)
  const line = activityText(did(files, commands))
  expect(line).toBe(
    'Worker activity: changed 10 files (f0.ts, f1.ts, f2.ts, f3.ts, f4.ts, f5.ts, f6.ts, f7.ts, … 2 more); ran 12 commands (cmd 0, cmd 1, cmd 2, cmd 3, cmd 4, … 7 more).',
  )
  expect(activityText(did([], [`echo ${'x'.repeat(100)}`]))).toBe(`Worker activity: ran 1 command (echo ${'x'.repeat(54)}…).`)
  expect(activityText(did(['/w/a/index.ts', '/w/b/index.ts']))).toBe('Worker activity: changed 2 files (/w/a/index.ts, /w/b/index.ts).')
  const huge = activityText(did(Array.from({ length: 8 }, (_, i) => `/w/${'d'.repeat(200)}${i}/same.ts`)))
  expect(huge.length).toBe(800)
  expect(huge.endsWith('…')).toBe(true)
})

const CWD = '/work/repo'
const events = [
  { type: 'session', version: 3, id: 'pi-a1', cwd: CWD },
  { type: 'tool_execution_start', toolCallId: 'e1', toolName: 'edit', args: { path: 'src/a.ts' } },
  { type: 'tool_execution_end', toolCallId: 'e1', toolName: 'edit', result: { content: [] }, isError: false },
  { type: 'tool_execution_start', toolCallId: 'e2', toolName: 'edit', args: { path: 'src/a.ts' } },
  { type: 'tool_execution_end', toolCallId: 'e2', toolName: 'edit', result: { content: [] }, isError: false },
  { type: 'tool_execution_start', toolCallId: 'w1', toolName: 'write', args: { path: 'notes.md', content: 'x' } },
  { type: 'tool_execution_end', toolCallId: 'w1', toolName: 'write', result: { content: [] }, isError: false },
  // A failed edit changed nothing.
  { type: 'tool_execution_start', toolCallId: 'e3', toolName: 'edit', args: { path: 'broken.ts' } },
  { type: 'tool_execution_end', toolCallId: 'e3', toolName: 'edit', result: { content: [] }, isError: true },
  { type: 'tool_execution_start', toolCallId: 'b1', toolName: 'bash', args: { command: 'pnpm test' } },
  { type: 'tool_execution_end', toolCallId: 'b1', toolName: 'bash', result: { content: [] }, isError: true },
  { type: 'tool_execution_start', toolCallId: 'r1', toolName: 'read', args: { path: 'README.md' } },
  { type: 'tool_execution_end', toolCallId: 'r1', toolName: 'read', result: { content: [] }, isError: false },
  { type: 'message_start', message: { role: 'assistant', provider: 'google', model: 'flash' } },
  { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'done' } },
  { type: 'message_end', message: { role: 'assistant', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } },
]

test("a pi run's hand-back ends with what it changed and ran, before the signature, and the record keeps it", async ($, on) => {
  const spawns: Spawn[] = []
  const store = arrange(on, spawns, [{ stream: 'stdout', text: `${events.map((e) => JSON.stringify(e)).join('\n')}\n` }])
  store.seed('a1', { harness: 'pi' })
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  const { result } = await runTurn($)
  expect(taskOf(spawns[0]?.input)).toBe('go')
  const expected =
    'done\n\nWorker activity: changed 2 files (a.ts, notes.md); ran 1 command (pnpm test).\n\nWorker tokens: 1 in, 1 out, over 1 model call.\n\n— answered by pi, google/flash'
  expect(result.answer).toBe(expected)
  expect(store.record('a1')?.report).toBe(expected)
})

test('a codex edit of several files counts each, and a command is listed by its title', async ($, on) => {
  const relay = [
    { relay: 'session', sessionId: SID },
    { relay: 'model', name: 'gpt-6.1-sol' },
    { relay: 'steered' },
    {
      sessionId: SID,
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'edit',
        kind: 'edit',
        title: 'Editing files',
        status: 'in_progress',
        content: ['/w/a.ts', '/w/b.ts', '/w/c.ts'].map((path) => ({ type: 'diff', path, oldText: '', newText: 'x' })),
      },
    },
    { sessionId: SID, update: { sessionUpdate: 'tool_call_update', toolCallId: 'edit', status: 'completed' } },
    {
      sessionId: SID,
      update: { sessionUpdate: 'tool_call', toolCallId: 'x1', kind: 'execute', title: 'git status', status: 'in_progress' },
    },
    { sessionId: SID, update: { sessionUpdate: 'tool_call_update', toolCallId: 'x1', status: 'completed' } },
    say('m1', 'all done'),
    ...done(),
  ]
  arrange(on, [], [{ stream: 'stdout', text: `${relay.map((e) => JSON.stringify(e)).join('\n')}\n` }])
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  const { result } = await runTurn($)
  expect(result.answer).toBe(
    'all done\n\nWorker activity: changed 3 files (a.ts, b.ts, c.ts); ran 1 command (git status).\n\n— answered by codex, gpt-6.1-sol',
  )
})

test('model calls add up in one record, as the runs an interrupt restarts share it', () => {
  const turn = noActivity()
  countModelCall(turn, { input: 1200, cacheRead: 3000, cacheWrite: 500, output: 400 })
  // The run after an interrupt counts into the same record.
  countModelCall(turn, { input: 100, cacheRead: 9000, cacheWrite: 0, output: 1600 })
  expect(turn.tokens).toEqual({ input: 1300, cacheRead: 12000, cacheWrite: 500, output: 2000 })
  expect(turn.modelCalls).toBe(2)
  expect(tokensText(turn)).toBe('Worker tokens: 13,800 in (12,000 cached), 2,000 out, over 2 model calls.')
})

test('the tokens line drops the cached part when nothing was cached, says one call singly, and is empty with no call', () => {
  const one = noActivity()
  countModelCall(one, { input: 7, cacheRead: 0, cacheWrite: 2, output: 3 })
  expect(tokensText(one)).toBe('Worker tokens: 9 in, 3 out, over 1 model call.')
  expect(tokensText(noActivity())).toBe('')
})
