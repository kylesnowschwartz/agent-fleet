import type { EngineInterface, ProcessRunInit, ProcessRunResult } from 'claude-code'
import { codex } from './adapters/codex'
import { NO_CREDENTIAL, pi } from './adapters/pi'

type Engine = Pick<EngineInterface, 'process' | 'env' | 'fs' | 'ui' | 'plugin'>
type Run = (argv: readonly string[], init?: ProcessRunInit) => Promise<ProcessRunResult>

// The versions whose contact points last passed every probe, per CLI.
export const STATE_FILE = '.claude/agent-fleet/versions.json'
// The pi release fleet's types and tests are built against (package.json devDependencies); another major is untested.
export const PI_TYPED = '1.5.2'
const PROBE_TIMEOUT = 15_000

// A probe returns undefined when the contact point answers as fleet reads it, else what went wrong.
type Probe = { point: string; check: (run: Run, home: string, root: string, version: string) => Promise<string | undefined> }

const ran = (run: Run, argv: readonly string[], init?: ProcessRunInit) =>
  run(argv, { timeoutMs: PROBE_TIMEOUT, ...init }).catch((error: unknown) => ({
    exitCode: -1,
    stdout: '',
    stderr: String((error as { message?: unknown })?.message ?? error),
  }))

const firstLine = (text: string) => text.trim().split('\n')[0] ?? ''
const lastLine = (text: string) => text.trim().split('\n').at(-1) ?? ''
const UNKNOWN_MODEL = /^Error: Model ".*" not found/m
const exited = (r: { exitCode: number; stderr: string }) => `exited ${r.exitCode}${r.stderr.trim() ? `: ${lastLine(r.stderr)}` : ''}`

export const CODEX_PROBES: readonly Probe[] = [
  {
    point: '`codex debug models` (the model list)',
    check: async (run, home) => {
      const r = await ran(run, codex.catalogue.argv, { cwd: home })
      if (r.exitCode !== 0) return exited(r)
      return codex.catalogue.ids(r.stdout).length > 0 ? undefined : 'its JSON no longer lists any model fleet can read'
    },
  },
  {
    point: '`codex mcp list --json --disable plugins` (the read-only guard)',
    check: async (run, home) => {
      const r = await ran(run, codex.readOnlyGuard.argv, { cwd: home })
      if (r.exitCode !== 0) return exited(r)
      return codex.readOnlyGuard.env(r.stdout) ? undefined : 'its JSON is not the server list fleet reads, so read-only runs are refused'
    },
  },
  {
    point: '`codex app-server` (what codex-acp runs)',
    check: async (run, home) => {
      const r = await ran(run, ['codex', 'app-server', '--help'], { cwd: home })
      return r.exitCode === 0 ? undefined : exited(r)
    },
  },
]

// pi's run flags, tried in an empty home with a cleared environment: no credential exists, so pi stops
// at its credential check and no model runs. An unknown flag fails before that.
const PI_RUN_FLAGS = (model: string, root: string) => [
  'pi',
  '-p',
  '--mode',
  'json',
  '-e',
  `${root}/pi-extension/inbox.ts`,
  '--session-id',
  'pi-probe',
  '--model',
  model,
  '--thinking',
  'low',
  '--tools',
  'read,grep,find,ls',
  '-na',
  '--no-mcp',
]

export const PI_PROBES: readonly Probe[] = [
  {
    point: '`pi --list-models` (the model list)',
    check: async (run, home) => {
      const r = await ran(run, pi.catalogue.argv, { cwd: home })
      if (r.exitCode !== 0) return exited(r)
      return pi.catalogue.ids(r.stdout).length > 0 ? undefined : 'its table no longer lists any model fleet can read'
    },
  },
  {
    point: '`pi -p --mode json` with the flags fleet passes',
    check: async (run, home, root) => {
      const listed = await ran(run, pi.catalogue.argv, { cwd: home })
      // One model per provider this person's pi lists: a provider their own config adds is unknown in an empty home.
      const byProvider = new Map(pi.catalogue.ids(listed.stdout).map((id) => [id.split('/')[0], id]))
      const models = [...byProvider.values()].slice(0, 4)
      const path = await ran(run, ['sh', '-c', 'printf %s "$PATH"'])
      const empty = await ran(run, ['mktemp', '-d'])
      const dir = empty.stdout.trim()
      if (models.length === 0 || path.exitCode !== 0 || empty.exitCode !== 0 || !dir) return undefined
      const bare = ['env', '-i', `PATH=${path.stdout}`, `HOME=${dir}`]
      let r: { exitCode: number; stdout: string; stderr: string } | undefined
      for (const model of models) {
        r = await ran(run, [...bare, ...PI_RUN_FLAGS(model, root)], { cwd: dir, stdin: 'hi' })
        if (!UNKNOWN_MODEL.test(r.stderr)) break
      }
      await ran(run, ['rm', '-rf', dir])
      // No listed model is one pi knows without the person's config: nothing to try.
      if (!r || UNKNOWN_MODEL.test(r.stderr)) return undefined
      let session = false
      try {
        session = (JSON.parse(firstLine(r.stdout)) as { type?: unknown }).type === 'session'
      } catch {}
      if (!NO_CREDENTIAL.test(r.stderr.trim())) return `it did not stop at the credential check as fleet expects (${exited(r)})`
      return session ? undefined : 'its JSON output no longer opens with the session line fleet reads'
    },
  },
]

const major = (version: string) => /\d+/.exec(version)?.[0]
export const PI_RANGE: Probe = {
  point: 'the pi version',
  check: async (_run, _home, _root, version) =>
    major(version) === major(PI_TYPED)
      ? undefined
      : `fleet is built against pi ${PI_TYPED}, and another major version may change what it prints`,
}

const TOOLS: Record<'codex' | 'pi', readonly Probe[]> = { codex: CODEX_PROBES, pi: [PI_RANGE, ...PI_PROBES] }

async function versionOf(run: Run, bin: string): Promise<string | undefined> {
  const r = await ran(run, [bin, '--version'])
  return r.exitCode === 0 ? firstLine(r.stdout) || undefined : undefined
}

// Lines to show: Codex's login each session, and the probes of each CLI whose version changed since its last clean check. A CLI that passes has its version recorded; one that fails is probed again next session.
export async function driftLines(
  run: Run,
  home: string,
  root: string,
  stored: Readonly<Record<string, string>>,
): Promise<{ lines: string[]; passed: Record<string, string> }> {
  const lines: string[] = []
  const passed: Record<string, string> = { ...stored }
  await Promise.all(
    (Object.keys(TOOLS) as (keyof typeof TOOLS)[]).map(async (bin) => {
      const version = await versionOf(run, bin)
      if (version === undefined) return
      // Every session: a login only shows as missing, since an expired one is found only by a model call.
      if (bin === 'codex') {
        const login = await ran(run, ['codex', 'login', 'status'], { cwd: home })
        if (login.exitCode !== 0) lines.push(`fleet: codex ${version} is not signed in, so Codex agents will fail. Run \`codex login\`.`)
      }
      if (stored[bin] === version) return
      const failed: string[] = []
      for (const probe of TOOLS[bin]) {
        const why = await probe.check(run, home, root, version)
        if (why !== undefined) failed.push(`${probe.point}: ${why}`)
      }
      if (failed.length === 0) passed[bin] = version
      else
        lines.push(
          `fleet: ${bin} ${version} changed what fleet relies on. ${failed.join('; ')}. Update fleet, or install the ${bin} version it last worked with${stored[bin] ? ` (${stored[bin]})` : ''}.`,
        )
    }),
  )
  return { lines, passed }
}

function parseState(text: string | undefined): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(text ?? '')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

// Not awaited by session start, and never throws: a probe that cannot run only stays quiet.
export function checkContacts($: Engine): void {
  void (async () => {
    const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
    if (!home) return
    const file = `${home}/${STATE_FILE}`
    const stored = parseState(await $.fs.read(file).catch(() => undefined))
    const { lines, passed } = await driftLines((argv, init) => $.process.run(argv, init), home, $.plugin.root, stored)
    for (const line of lines) $.ui.log(line)
    if (JSON.stringify(passed) !== JSON.stringify(stored)) await $.fs.write(file, `${JSON.stringify(passed, null, 2)}\n`)
  })().catch(() => undefined)
}
