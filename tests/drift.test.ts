import type { ProcessRunInit, ProcessRunResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { driftLines } from '../hooks/drift'

const ok = (stdout = '', stderr = ''): ProcessRunResult => ({
  exitCode: 0,
  stdout,
  stderr,
  isStdoutTruncated: false,
  isStderrTruncated: false,
})
const fail = (stderr: string, exitCode = 1): ProcessRunResult => ({ ...ok('', stderr), exitCode })

const MODELS = JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', visibility: 'list', priority: 1 }] })
const PI_TABLE = 'provider  model  context\ngoogle  gemini-3  1M\nmine  local-1  8K\n'
const SESSION = '{"type":"session","version":3,"id":"pi-probe"}\n'
const NO_KEY = "Warning: No project session found with id 'pi-probe'\nNo API key found for google.\n"

// A fake host: each answer keyed by the command with its leading `env -i PATH=… HOME=…` dropped.
function host(over: Record<string, ProcessRunResult> = {}) {
  const calls: { argv: readonly string[]; init?: ProcessRunInit }[] = []
  const answers: Record<string, ProcessRunResult> = {
    'codex --version': ok('codex-cli 0.170.0\n'),
    'pi --version': ok('1.6.0\n'),
    'codex debug models': ok(MODELS),
    'codex mcp list --json --disable plugins': ok('[{"name":"a"}]'),
    'codex app-server --help': ok('Usage'),
    'codex login status': ok('Logged in using ChatGPT'),
    'pi --list-models': ok(PI_TABLE),
    'sh -c': ok('/usr/bin'),
    'mktemp -d': ok('/tmp/probe\n'),
    'rm -rf': ok(),
    'pi -p': ok(SESSION, NO_KEY),
    ...over,
  }
  const run = async (argv: readonly string[], init?: ProcessRunInit) => {
    calls.push({ argv, init })
    const bare = argv[0] === 'env' ? argv.slice(4) : argv
    const key = Object.keys(answers)
      .filter((k) => bare.join(' ').startsWith(k))
      .sort((a, b) => b.length - a.length)[0]
    if (key === undefined) throw new Error(`not found: ${bare.join(' ')}`)
    return answers[key] as ProcessRunResult
  }
  return { run, calls }
}

test('unchanged versions run no probe and stay silent', async () => {
  const { run, calls } = host()
  const stored = { codex: 'codex-cli 0.170.0', pi: '1.6.0' }
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', stored)
  expect(lines).toEqual([])
  expect(passed).toEqual(stored)
  expect(calls.map((c) => c.argv.join(' ')).sort()).toEqual(['codex --version', 'codex login status', 'pi --version'])
})

test('changed versions that pass every probe are recorded, silently', async () => {
  const { run, calls } = host()
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', { codex: 'codex-cli 0.169.0', pi: '1.5.2' })
  expect(lines).toEqual([])
  expect(passed).toEqual({ codex: 'codex-cli 0.170.0', pi: '1.6.0' })
  // pi's flags are tried in an empty home with a cleared environment, so no credential can reach a model.
  const piRun = calls.find((c) => c.argv.includes('-p'))
  expect(piRun?.argv.slice(0, 4)).toEqual(['env', '-i', 'PATH=/usr/bin', 'HOME=/tmp/probe'])
  expect(piRun?.argv).toEqual(
    expect.arrayContaining(['--session-id', '--model', 'google/gemini-3', '--thinking', '--tools', '-na', '--no-mcp']),
  )
  expect(piRun?.init?.cwd).toBe('/tmp/probe')
  expect(calls.some((c) => c.argv.join(' ') === 'rm -rf /tmp/probe')).toBe(true)
})

test('a failed probe names the tool, the contact point and the version, and keeps the old version', async () => {
  const { run } = host({ 'codex mcp list --json --disable plugins': fail("error: unexpected argument '--disable'", 2) })
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', { codex: 'codex-cli 0.169.0', pi: '1.6.0' })
  expect(lines).toEqual([
    "fleet: codex codex-cli 0.170.0 changed what fleet relies on. `codex mcp list --json --disable plugins` (the read-only guard): exited 2: error: unexpected argument '--disable'. Update fleet, or install the codex version it last worked with (codex-cli 0.169.0).",
  ])
  expect(passed.codex).toBe('codex-cli 0.169.0')
})

test('output fleet can no longer read is a failure, even with exit code 0', async () => {
  const { run } = host({ 'codex debug models': ok('{"items":[]}'), 'pi -p': fail('Error: Unknown option: --no-mcp') })
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', {})
  expect(lines).toHaveLength(2)
  expect(lines.find((l) => l.startsWith('fleet: codex'))).toContain(
    '`codex debug models` (the model list): its JSON no longer lists any model',
  )
  expect(lines.find((l) => l.startsWith('fleet: pi 1.6.0'))).toContain('Unknown option: --no-mcp')
  expect(passed).toEqual({})
})

test('a pi model unknown in an empty home is skipped for the next provider; none known is no failure', async () => {
  const unknown = fail('Error: Model "google/gemini-3" not found. Use --list-models to see available models.')
  const { run } = host({ 'pi -p': unknown })
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', { codex: 'codex-cli 0.170.0' })
  expect(lines).toEqual([])
  expect(passed.pi).toBe('1.6.0')
})

test('a CLI that is not installed is not probed', async () => {
  const { run, calls } = host({ 'pi --version': fail('not found', 127), 'codex --version': fail('not found', 127) })
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', {})
  expect(lines).toEqual([])
  expect(passed).toEqual({})
  expect(calls).toHaveLength(2)
})

test('codex without a login is said every session, with its version', async () => {
  const { run } = host({ 'codex login status': fail('Not logged in') })
  const { lines } = await driftLines(run, '/home/u', '/plugin', { codex: 'codex-cli 0.170.0', pi: '1.6.0' })
  expect(lines).toEqual(['fleet: codex codex-cli 0.170.0 is not signed in, so Codex agents will fail. Run `codex login`.'])
})

test('a pi of another major version than fleet is built against is a failure', async () => {
  const { run } = host({ 'pi --version': ok('2.0.0\n') })
  const { lines, passed } = await driftLines(run, '/home/u', '/plugin', { codex: 'codex-cli 0.170.0', pi: '1.6.0' })
  expect(lines).toEqual([
    expect.stringContaining('fleet: pi 2.0.0 changed what fleet relies on. the pi version: fleet is built against pi 1.5.2'),
  ])
  expect(passed.pi).toBe('1.6.0')
})

test('a probe that cannot start is a failure, not a crash', async () => {
  const { run } = host()
  const throwing = async (argv: readonly string[], init?: ProcessRunInit) => {
    if (argv.join(' ') === 'codex app-server --help') throw new Error('timed out')
    return run(argv, init)
  }
  const { lines } = await driftLines(throwing, '/home/u', '/plugin', { pi: '1.6.0' })
  expect(lines).toEqual([expect.stringContaining('`codex app-server` (what codex-acp runs): exited -1: timed out')])
})
