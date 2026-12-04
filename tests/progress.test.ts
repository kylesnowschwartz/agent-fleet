import { expect, mock, type TestBody, test } from 'claude-code/testing'
import { drawCall, drawGroup, NO_OUTPUT } from '../hooks/acp/render'
import { codex } from '../hooks/adapters/codex'
import { shortModelOf, stepOf } from '../hooks/progress'
import { run as runHook } from '../hooks/run'
import { done, ENTRY, ENV, hang, hold, run, SID, type Spawn, say, testWorld, type Write } from './helpers'

const START = { relay: 'session', sessionId: SID }
// The relay's interrupt line is a text tool line, which feeds the panel row; codex's own calls are steps.
const TOOL = { relay: 'interrupted' }
const END = done()[0]
const TEXT = say('m1', 'done')
type TestOn = Parameters<TestBody>[1]
type TestApi = Parameters<TestBody>[0]

const ENGINE = 'engine words'
const AGENT = {
  description: 'run the tests',
  type: 'fleet:codex',
  status: 'running',
  kind: 'local_agent',
  taskStatus: 'running',
  label: ENGINE,
  startTime: 0,
  cwd: '/',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: true,
  isHidden: false,
}

// Beneath the plugins, as the engine's own row: it draws the label the chain hands it.
function engineRow(on: TestOn) {
  on('ui.render', { component: 'AgentRow' }, (_, e) => ({ type: 'Text', children: [e.props.label] }) as never)
}

// The words an agent's row in the agent list shows beside its name.
async function label($: TestApi, id = 'a1') {
  const props = { ...AGENT, id, rowIds: [id] }
  const drawn = (await $.ui.render({ surface: 'terminal', component: 'AgentRow', requestId: id, props } as never)) as unknown as {
    children: string[]
  }
  return drawn.children[0]
}

async function spawn($: Parameters<typeof run>[0], description: string, prompt = 'run the tests') {
  await $.agent.spawn({
    tool_use_id: 'toolu_spawn',
    subagentType: 'fleet:codex',
    prompt,
    description,
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'haiku',
    background: false,
    fork: false,
  })
}

test('a running fleet agent writes its latest step to its agent-panel row', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, TOOL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run the tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  expect(await label($)).toBe('fleet:codex · run the tests · ▸ interrupted · 1 step')
  release()
  await pending
})

test('a finished fleet agent clears its agent-panel row', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, TOOL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run the tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  release()
  await pending
  expect(await label($)).toBe(ENGINE)
})

test('a description with escape sequences reaches the row without control characters', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, TOOL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run\u001b[2J tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  const content = await label($)
  expect(content).toBe('fleet:codex · run[2J tests · ▸ interrupted · 1 step')
  expect(content).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
  release()
  await pending
})

test("a run shows the engine's row until its first step", async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START], [TOOL, TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run the tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  expect(await label($)).toBe(ENGINE)
  release()
  await pending
})

test('an aborted run clears its agent-panel row', async () => {
  const drawn: string[] = []
  const stop = new AbortController()
  let stepped!: () => void
  const step = new Promise<void>((resolve) => {
    stepped = resolve
  })
  const world = testWorld({ adapters: new Map([['codex', codex]]) })
  const $ = {
    env: { get: async () => undefined },
    fs: { write: async () => {} },
    ui: {
      invalidate: () => {
        const row = world.rows.get('a1') ?? ''
        drawn.push(row)
        if (row.includes('▸ interrupted')) stepped()
      },
    },
    clock: { after: () => ({ cancel: () => {} }) },
    process: {
      spawn: async function* () {
        yield { stream: 'stdout' as const, text: `${[START, TOOL].map((event) => JSON.stringify(event)).join('\n')}\n` }
        await new Promise<void>((resolve) => {
          if (stop.signal.aborted) resolve()
          else stop.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        return { code: 0, signal: null }
      },
    },
    plugin: { root: '/' },
  } as unknown as Parameters<typeof runHook>[2]
  const input = {
    agentId: 'a1',
    choice: {},
    prompt: 'go',
    signal: stop.signal,
    inbox: undefined,
    session: undefined,
    guard: undefined,
    mode: 'default' as const,
    installed: ENTRY,
  }
  const stream = runHook(world, codex, $, { ...input, save: async () => {} })
  const pending = (async () => {
    for (;;) if ((await stream.next()).done) return
  })()
  await step
  stop.abort()
  await pending
  expect(drawn).toEqual([expect.stringContaining('▸ interrupted'), ''])
  expect(world.rows.has('a1')).toBe(false)
})

test('a run stopped at the time limit clears its agent-panel row', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  hang(on, spawns, writes, ENV, [START, TOOL])
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: 'go' })
  const pending = run($)
  await clock.settle()
  await clock.advance(30 * 60 * 1000)
  await pending
  expect(await label($)).toBe(ENGINE)
})

test('an empty description leaves out its agent-panel row segment', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, TOOL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, '')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  expect(await label($)).toBe('fleet:codex · ▸ interrupted · 1 step')
  release()
  await pending
})

test("another agent's row is the engine's, untouched, while a fleet agent runs", async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, TOOL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run the tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  expect(await label($, 'other')).toBe(ENGINE)
  expect(await label($)).toContain('▸ interrupted')
  release()
  await pending
})

test('a step drops control characters, so a harness tool name cannot send escape sequences to the terminal', () => {
  expect(stepOf('\n▸ evil\u001b[2J\u001b]0;pwned\u0007: {"a":1}\n')).toBe('evil[2J]0;pwned: {"a":1}')
})

const call = (over: Partial<Parameters<typeof drawCall>[0]>): Parameters<typeof drawCall>[0] => ({
  tool_use_id: 't',
  tool: 'mcp__plugin_fleet_step__step',
  input: { kind: 'execute', title: 'npm test' },
  isRunning: false,
  isErrored: false,
  isInterrupted: false,
  ...over,
})
const texts = (node: unknown): string[] =>
  typeof node === 'string'
    ? [node]
    : typeof node === 'object' && node !== null && 'children' in node
      ? ((node as { children?: unknown[] }).children ?? []).flatMap(texts)
      : []

test("a harness command's row says it runs, then ran; any other call shows its own title", () => {
  expect(texts(drawCall(call({ isRunning: true }))).join('')).toBe('Running npm test')
  expect(texts(drawCall(call({ output: 'ok' }))).join('|')).toBe('Ran| |npm test|  ⎿  ok')
  expect(texts(drawCall(call({ input: { kind: 'read', title: "Read file 'src/a.ts'" } }))).join('')).toBe("Read file 'src/a.ts'")
  expect(texts(drawCall(call({ input: { kind: 'read', title: 'List files' }, isRunning: true }))).join('')).toBe('List files…')
  expect(texts(drawCall(call({ isErrored: true }))).join('')).toBe('Failed npm test')
  // A call that reported nothing shows no output line.
  expect(texts(drawCall(call({ output: NO_OUTPUT }))).join('|')).toBe('Ran| |npm test')
})

test("a harness call's row shows three lines of output unless expanded, and no control characters", () => {
  const output = 'a\nb\nc\nd\ne'
  expect(texts(drawCall(call({ output }))).join('|')).toBe('Ran| |npm test|  ⎿  a|     b|     c|     … 2 more lines (ctrl+o to expand)')
  expect(texts(drawCall(call({ output, isExpanded: true }))).length).toBe(8)
  expect(texts(drawCall(call({ input: { kind: 'execute', title: 'rm\u001b[2J -rf' } }))).join('')).toBe('Ran rm[2J -rf')
  // Nor bidirectional, zero-width or tag characters, which could make a row read as another command.
  expect(
    texts(drawCall(call({ input: { kind: 'execute', title: 'ls \u202egnp.exe\u200b\u{e0041}' }, output: 'ok\u2066' }))).join('|'),
  ).toBe('Ran| |ls gnp.exe|  ⎿  ok')
})

test("an edit's row colours the lines it took out and put in, and shows more of them before folding", () => {
  const row = drawCall(call({ input: { kind: 'edit', title: 'Edit notes.txt' }, output: 'notes.txt\n- a\n+ A' }))
  const found = (node: unknown, color: string): string[] =>
    typeof node === 'object' && node !== null
      ? [
          ...((node as { props?: { color?: string } }).props?.color === color ? texts(node) : []),
          ...((node as { children?: unknown[] }).children ?? []).flatMap((child) => found(child, color)),
        ]
      : []
  expect(found(row, 'diffRemoved')).toEqual(['- a'])
  expect(found(row, 'diffAdded')).toEqual(['+ A'])
  const long = Array.from({ length: 20 }, (_, i) => `+ line ${i}`).join('\n')
  expect(texts(drawCall(call({ input: { kind: 'edit', title: 'Edit a.ts' }, output: long }))).join('|')).toContain('… 8 more lines')
})

test("a plan's row is titled Plan and lists its entries", () => {
  expect(texts(drawCall(call({ input: { kind: 'plan', title: 'Plan' }, output: '☑ read\n◐ fix' }))).join('|')).toBe(
    'Plan|  ⎿  ☑ read|     ◐ fix',
  )
})

test('a call that names a file links its title to it', () => {
  const row = drawCall(call({ input: { kind: 'read', title: "Read file 'a.ts'", path: '/repo/a.ts' } })) as {
    children: { children: unknown[] }[]
  }
  const link = JSON.stringify(row.children[0])
  expect(link).toContain('"type":"Link"')
  expect(link).toContain('file:///repo/a.ts')
  const odd = JSON.stringify(drawCall(call({ input: { kind: 'read', title: 'x', path: '/my repo/#1.ts' } })))
  expect(odd).toContain('file:///my%20repo/%231.ts')
  expect(JSON.stringify(drawCall(call({ input: { kind: 'read', title: 'x', path: '/a/what?.ts' } })))).toContain('file:///a/what%3F.ts')
  expect(JSON.stringify(drawCall(call({ input: { kind: 'read', title: 'x', path: 'rel/a.ts' } })))).not.toContain('Link')
})

const group = (kinds: unknown[], isActive = false): Parameters<typeof drawGroup>[0] => ({
  calls: kinds.map((kind) => ({
    tool: 'mcp__plugin_fleet_step__step',
    input: { kind, title: 'x' },
    isRunning: false,
    isErrored: false,
    isInterrupted: false,
  })),
  isActive,
  isExpanded: false,
  isCallsOnly: true,
})

test('a folded run of harness calls is counted by what each did, in the order each kind first came', () => {
  expect(texts(drawGroup(group(['read', 'read', 'search']))).join('')).toBe('Read 2 files, searched 1 pattern')
  expect(texts(drawGroup(group(['execute', 'read', 'execute']))).join('')).toBe('Ran 2 commands, read 1 file')
  expect(texts(drawGroup(group(['read'], true))).join('')).toBe('Reading 1 file…')
  // A kind ACP adds later, or none at all, still counts.
  expect(texts(drawGroup(group(['think', undefined]))).join('')).toBe('2 other steps')
})

test('a run ended from outside while parked between pieces stops its harness', async () => {
  let killed = false
  const world = testWorld({ adapters: new Map([['codex', codex]]) })
  const $ = {
    env: { get: async () => undefined },
    fs: { write: async () => {} },
    ui: { invalidate: () => {} },
    clock: { after: () => ({ cancel: () => {} }) },
    process: {
      spawn: async function* () {
        try {
          yield { stream: 'stdout' as const, text: `${[START, TOOL].map((event) => JSON.stringify(event)).join('\n')}\n` }
          await new Promise(() => {})
        } finally {
          // The engine kills the child when its stream is returned.
          killed = true
        }
      },
    },
    plugin: { root: '/' },
  } as unknown as Parameters<typeof runHook>[2]
  const input = {
    agentId: 'a1',
    choice: {},
    prompt: 'go',
    signal: new AbortController().signal,
    mode: 'default' as const,
    installed: ENTRY,
  }
  const stream = runHook(world, codex, $, { ...input, save: async () => {} } as never)
  // Parked at its first chunk, as after a step that read this far; then ended, as endJob or an Esc does.
  await stream.next()
  await stream.return(undefined as never)
  expect(killed).toBe(true)
})

const CALL = {
  sessionId: SID,
  update: { toolCallId: 'c1', title: 'gh repo list', kind: 'execute', status: 'in_progress', sessionUpdate: 'tool_call' },
}

test('a tool call is a step of the agent-panel row, and its row names the model the run started with', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, { relay: 'steered' }, CALL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run the tests', 'model: gpt-6.1-sol\n\nrun the tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  expect(await label($)).toBe('fleet:codex · gpt-6.1-sol · run the tests · ▸ execute: gh repo list · 1 step')
  release()
  await pending
})

test('a row with no model leaves out its model segment', async ($, on) => {
  engineRow(on)
  const clock = mock.clock(on)
  const spawns: Spawn[] = []
  const writes: Write[] = []
  const { release } = hold(on, spawns, writes, [START, { relay: 'steered' }, CALL], [TEXT, END])
  on('agent.spawn', () => ({ model: 'haiku', agentId: 'a1' }))
  await spawn($, 'run the tests')
  await $.turn.start({ turnId: 't1', agentId: 'a1', text: '' })
  const pending = run($)
  await clock.settle()
  expect(await label($)).toBe('fleet:codex · run the tests · ▸ execute: gh repo list · 1 step')
  release()
  await pending
})

test('a short model keeps what follows the last slash, without a region prefix', () => {
  expect(shortModelOf('bedrock-open/us.moonshotai.kimi-k3.1')).toBe('moonshotai.kimi-k3.1')
  expect(shortModelOf('bedrock-open/deepseek.v3.2')).toBe('deepseek.v3.2')
  expect(shortModelOf('google/gemini-3.8-flash')).toBe('gemini-3.8-flash')
  expect(shortModelOf('gpt-6.1-sol')).toBe('gpt-6.1-sol')
  expect(shortModelOf('a/eu.x\u001b[2J')).toBe('x[2J')
  expect(shortModelOf(undefined)).toBe('')
})
