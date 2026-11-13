import { expect, test } from 'claude-code/testing'

import { codex } from '../hooks/adapters/codex'
import { run as runHook } from '../hooks/run'
import type { Inbox } from '../hooks/steer'
import { ENTRY, testWorld } from './helpers'

const SID = 'codex-s1'
const SESSION = { relay: 'session', sessionId: SID }
// Updates count only once the prompt is live, as the relay's steered line says.
const START = [SESSION, { relay: 'steered' }]
const call = (toolCallId: string, kind: string, title: string) => ({
  sessionId: SID,
  update: { toolCallId, title, kind, status: 'in_progress', content: [], sessionUpdate: 'tool_call' },
})
const said = {
  sessionId: SID,
  update: { content: { text: 'all done', type: 'text' }, messageId: 'm1', sessionUpdate: 'agent_message_chunk' },
}
const END = [
  {
    relay: 'prompt_done',
    stopReason: 'end_turn',
    usage: { totalTokens: 10, inputTokens: 3, outputTokens: 4, cachedReadTokens: 1, cachedWriteTokens: 2 },
  },
  { relay: 'done', stopReason: 'end_turn' },
]
const ask = (id: string, command: string) => ({
  relay: 'ask',
  id,
  title: 'Run command',
  kind: 'execute',
  command,
  options: [
    { optionId: 'approved', name: 'Yes', kind: 'allow_once' },
    { optionId: 'abort', name: 'No', kind: 'reject_once' },
  ],
})
const text = (events: unknown[]) => `${events.map((event) => JSON.stringify(event)).join('\n')}\n`
// The writes are never awaited by the run: a moment lets the last one land.
const settle = async () => {
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve()
}

type Options = {
  // What the harness says before it waits, and after.
  before: unknown[]
  after?: unknown[]
  until?: 'answer' | 'abort' | 'limit'
  failWrites?: boolean
  inbox?: boolean
  seed?: string // what an earlier process left in the file
}

function harness(agentId: string, o: Options) {
  const files = new Map<string, string>(o.seed ? [[`/home/u/.claude/agent-fleet/activity/${agentId}.jsonl`, o.seed]] : [])
  const beats: (() => void)[] = []
  const stop = new AbortController()
  let answered!: () => void
  const answer = new Promise<void>((resolve) => {
    answered = resolve
  })
  let limit: (() => void) | undefined
  let waiting!: () => void
  const parked = new Promise<void>((resolve) => {
    waiting = resolve
  })
  const $ = {
    env: { get: async (name: string) => (name === 'HOME' ? '/home/u' : undefined) },
    fs: {
      write: async (path: string, content: string) => {
        if (o.failWrites && path.includes('/activity/')) throw new Error('EROFS')
        files.set(path, content)
        if (content.includes('"answer"')) answered()
      },
      read: async (path: string) => {
        const content = files.get(path)
        if (content === undefined) throw new Error('ENOENT')
        return content
      },
    },
    clock: {
      now: async () => Date.parse('2026-11-13T01:02:03.456Z'),
      after: (_ms: number, fire: () => void) => {
        limit = fire
        return { cancel: () => {} }
      },
      every: (_ms: number, beat: () => void) => {
        beats.push(beat)
        return { cancel: () => {} }
      },
    },
    session: { id: async () => 'parent-1', cwd: async () => '/work' },
    ui: { notify: async () => {}, ask: async (_question: string, choices: string[]) => choices[0] },
    process: {
      spawn: () => {
        const child = (async function* () {
          yield { stream: 'stdout' as const, text: text(o.before) }
          if (o.until === 'answer') await answer
          if (o.until === 'abort' || o.until === 'limit') {
            waiting()
            await new Promise<void>((resolve) => {
              if (stop.signal.aborted) resolve()
              else stop.signal.addEventListener('abort', () => resolve(), { once: true })
            })
          }
          if (o.after) yield { stream: 'stdout' as const, text: text(o.after) }
        })()
        return Object.assign(child, { result: Promise.resolve({ code: 0, signal: null }) })
      },
    },
    plugin: { root: '/', name: 'fleet' },
  } as unknown as Parameters<typeof runHook>[2]
  const world = testWorld({ adapters: new Map([['codex', codex]]) })
  const go = async (session?: string) => {
    const inbox: Inbox | undefined = o.inbox ? { name: 'codex', path: `/home/u/inbox-${agentId}.jsonl`, lines: [] } : undefined
    if (inbox) world.inboxes.set(agentId, inbox)
    const stream = runHook(world, codex, $, {
      agentId,
      choice: {},
      prompt: 'go',
      signal: stop.signal,
      inbox,
      session,
      guard: undefined,
      mode: 'default',
      installed: ENTRY,
      save: async () => {},
    })
    const pending = (async () => {
      for (;;) {
        const step = await stream.next()
        if (step.done) return step.value
      }
    })()
    if (o.until === 'abort') {
      await parked
      stop.abort()
    }
    if (o.until === 'limit') {
      await parked
      for (const beat of beats) beat()
      limit?.()
    }
    const result = await pending
    await settle()
    return result
  }
  const activity = () =>
    (files.get(`/home/u/.claude/agent-fleet/activity/${agentId}.jsonl`) ?? '')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
  return { go, activity, files }
}

const COMMON = { v: 1, ts: '2026-11-13T01:02:03.456Z', parentSessionId: 'parent-1', harness: 'codex' }

test('a run writes start, its session, one step per tool call with its kind, and end done', async () => {
  const h = harness('act-1', { before: [...START, call('c1', 'read', 'Read a.ts'), call('c2', 'execute', 'npm test'), said, ...END] })
  await h.go()
  expect(h.activity()).toEqual([
    { ...COMMON, agentId: 'act-1', event: 'start', cwd: '/work' },
    { ...COMMON, agentId: 'act-1', event: 'session', session: SID },
    { ...COMMON, agentId: 'act-1', event: 'step', stepId: 'c1', kind: 'read', title: 'Read a.ts' },
    { ...COMMON, agentId: 'act-1', event: 'step', stepId: 'c2', kind: 'execute', title: 'npm test' },
    { ...COMMON, agentId: 'act-1', event: 'end', outcome: 'done' },
  ])
})

test('a follow-up appends a second start, with the session it resumes, to the same file', async () => {
  const h = harness('act-2', { before: [...START, said, ...END] })
  await h.go()
  await h.go(SID)
  const events = h.activity().map((line) => [line.event, line.session])
  expect(events).toEqual([
    ['start', undefined],
    ['session', SID],
    ['end', undefined],
    ['start', SID],
    ['end', undefined],
  ])
})

test('a question shown to the person writes waiting, then resumed when answered', async () => {
  const h = harness('act-3', { before: [...START, ask('q1', 'git push')], after: [said, ...END], until: 'answer', inbox: true })
  await h.go()
  const events = h.activity().map((line) => line.event)
  expect(events).toEqual(['start', 'session', 'waiting', 'resumed', 'end'])
  expect(h.activity()[2]).toMatchObject({ title: 'run `git push`' })
})

test('a git add fleet allows without asking writes neither waiting nor resumed', async () => {
  const h = harness('act-4', { before: [...START, ask('q1', 'git add a.py')], after: [said, ...END], until: 'answer', inbox: true })
  await h.go()
  expect(h.activity().map((line) => line.event)).toEqual(['start', 'session', 'end'])
})

test('an aborted run ends cancelled, and one stopped at the time limit ends timeout', async () => {
  const aborted = harness('act-5', { before: [...START, call('c1', 'execute', 'sleep 99')], until: 'abort' })
  await aborted.go()
  expect(aborted.activity().at(-1)).toMatchObject({ event: 'end', outcome: 'cancelled' })
  const limited = harness('act-6', { before: [...START, call('c1', 'execute', 'sleep 99')], until: 'limit' })
  await limited.go()
  expect(limited.activity().at(-1)).toMatchObject({ event: 'end', outcome: 'timeout' })
})

test('a run whose harness fails ends error', async () => {
  const h = harness('act-7', { before: [...START] })
  await h.go()
  expect(h.activity().at(-1)).toMatchObject({ event: 'end', outcome: 'error' })
})

test('a failed activity write does not fail the run', async () => {
  const h = harness('act-8', { before: [...START, call('c1', 'read', 'Read a.ts'), said, ...END], failWrites: true })
  const result = await h.go()
  expect(result.signed).toContain('all done')
  expect(h.activity()).toEqual([])
})

test('a run kept going writes a heartbeat; a new process keeps the lines an earlier one wrote', async () => {
  const earlier = JSON.stringify({ ...COMMON, agentId: 'act-9', event: 'end', outcome: 'done' })
  const h = harness('act-9', { before: [...START], until: 'limit', seed: `${earlier}\n` })
  await h.go()
  expect(h.activity().map((line) => line.event)).toEqual(['end', 'start', 'session', 'heartbeat', 'end'])
})

const CHILD = `${SID}:subagent:1`
test("a harness's own subagent writes no file and no step of its own", async () => {
  const h = harness('act-10', {
    before: [
      ...START,
      { sessionId: SID, update: { sessionId: CHILD, title: 'List acp', capabilities: {}, sessionUpdate: 'subagent_update' } },
      { sessionId: SID, update: { sessionId: CHILD, state: { state: 'running' }, sessionUpdate: 'subagent_update' } },
      call('w', 'other', 'wait'),
      {
        sessionId: CHILD,
        update: { toolCallId: 'x', title: 'List files', kind: 'read', status: 'in_progress', sessionUpdate: 'tool_call' },
      },
      { sessionId: SID, update: { sessionId: CHILD, state: { stopReason: 'end_turn', state: 'idle' }, sessionUpdate: 'subagent_update' } },
      said,
      ...END,
    ],
  })
  await h.go()
  expect([...h.files.keys()].filter((path) => path.includes('/activity/'))).toEqual(['/home/u/.claude/agent-fleet/activity/act-10.jsonl'])
  expect(
    h
      .activity()
      .filter((line) => line.event === 'step')
      .map((line) => line.stepId),
  ).toEqual(['w'])
})

test('every line carries the common fields', async () => {
  const h = harness('act-11', { before: [...START, call('c1', 'read', 'Read a.ts'), said, ...END] })
  await h.go()
  for (const line of h.activity()) expect(line).toMatchObject({ ...COMMON, agentId: 'act-11' })
})
