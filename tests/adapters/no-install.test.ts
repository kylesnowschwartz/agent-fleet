import type { ProcessSpawnRequest } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { relayEvents } from '../../hooks/acp/events'
import { type AcpSpec, acpStart } from '../../hooks/acp/spec'
import type { Adapter } from '../../hooks/adapter'
import { relayReady } from '../../hooks/install'
import { run } from '../../hooks/run'
import { done, SID, say, testWorld } from '../helpers'

// A harness whose own binary speaks ACP: nothing to install, so start gets no entry point.
const SPEC: AcpSpec = {
  name: 'native',
  command: ['native', 'acp'],
  steer: 'prompt',
  modes: { readOnly: { policy: 'deny' }, bypassPermissions: { policy: 'allow' }, dontAsk: { policy: 'deny' }, default: { policy: 'ask' } },
}
const starts: { installed: string | undefined }[] = []
const native = {
  name: 'native',
  bin: 'native',
  usageReports: 'context-size',
  about: 'native CLI agent.',
  catalogue: { argv: ['native', 'models'], ids: (stdout: string) => stdout.split('\n') },
  tools: { read: 'native reads only.', write: 'native edits files.' },
  thinking: [],
  relay: {},
  start: ({ choice, prompt, session, root, inbox, mode, installed }) => {
    starts.push({ installed })
    return acpStart(SPEC, { root, prompt, readOnly: choice.tools === 'read', mode, inbox, session, model: choice.model })
  },
  events: () => relayEvents(),
} as const satisfies Adapter

const ran = (stdout: string) => ({ exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })

test('an adapter without install needs only Node: nothing is installed and no entry point is given', async () => {
  const runs: string[][] = []
  const $ = {
    process: {
      run: async (argv: string[]) => {
        runs.push(argv)
        return ran('26.12.1\n')
      },
    },
    env: { get: async () => '/home/u' },
    fs: {},
    plugin: { root: '/plugin' },
  } as unknown as Parameters<typeof relayReady>[1]
  expect(await relayReady(testWorld(), $, native, false)).toEqual({})
  expect(runs).toEqual([['node', '-p', 'process.versions.node']])
})

test("an adapter without install runs its own command behind the relay, and answers from the relay's lines", async () => {
  starts.length = 0
  const spawns: ProcessSpawnRequest[] = []
  const lines = [
    { relay: 'session', sessionId: SID },
    { relay: 'model', name: 'native-1' },
    { relay: 'steered' },
    say('m1', 'all done'),
    ...done(),
  ]
  const $ = {
    env: { get: async (name: string) => (name === 'HOME' ? '/home/u' : undefined) },
    fs: { write: async () => {} },
    clock: { after: () => ({ cancel: () => {} }) },
    process: {
      spawn: (request: ProcessSpawnRequest) => {
        spawns.push(request)
        const pieces = (async function* () {
          yield { stream: 'stdout' as const, text: `${lines.map((line) => JSON.stringify(line)).join('\n')}\n` }
        })()
        return Object.assign(pieces, { result: Promise.resolve({ code: 0, signal: null }) })
      },
    },
    plugin: { root: '/plugin' },
  } as unknown as Parameters<typeof run>[2]
  const stream = run(testWorld({ adapters: new Map([['native', native]]) }), native, $, {
    agentId: 'a1',
    choice: {},
    prompt: 'go',
    signal: new AbortController().signal,
    inbox: undefined,
    session: undefined,
    guard: undefined,
    mode: 'default',
    installed: undefined,
    save: async () => {},
  })
  let result: Awaited<ReturnType<typeof stream.next>>
  do result = await stream.next()
  while (!result.done)
  expect(starts).toEqual([{ installed: undefined }])
  expect(spawns[0]?.argv).toEqual(['node', '/plugin/relay/relay.mjs', '--', 'native', 'acp'])
  expect(spawns[0]?.env).toMatchObject({ RELAY_POLICY: 'ask' })
  expect(result.value.signed).toBe('all done\n\n— answered by native, native-1')
})
