#!/usr/bin/env node
// Probes the installed codex and pi at each point fleet relies on, with no login and no model call.
// Prints one line per failed contact point and exits 1; prints one summary line and exits 0 when all pass.
// The argv and parsers come from hooks/adapters, which Node runs as TypeScript once their
// extensionless imports resolve to .ts files.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) return next(`${specifier}.ts`, context)
      throw error
    }
  },
  load(url, context, next) {
    return url.endsWith('.ts') ? next(url, { ...context, format: 'module-typescript' }) : next(url, context)
  },
})

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
const { codex } = await import('../hooks/adapters/codex.ts')
const { pi, NO_CREDENTIAL } = await import('../hooks/adapters/pi.ts')

// An empty home and a cleared environment: no config and no credential of the person running it applies.
const home = mkdtempSync(join(tmpdir(), 'fleet-contacts-'))
const bare = { PATH: process.env.PATH ?? '', HOME: home }
// A placeholder key makes pi list that provider's built-in models; it reaches no provider, since pi only lists.
const PLACEHOLDER = { ANTHROPIC_API_KEY: 'placeholder' }

function run(argv, { env = {}, input } = {}) {
  const r = spawnSync(argv[0], argv.slice(1), { cwd: home, env: { ...bare, ...env }, input, encoding: 'utf8', timeout: 30_000 })
  // A CLI that exits before it reads its input sets r.error (EPIPE) beside a real exit code and stderr.
  const stderr = r.status === null && r.error ? String(r.error.message) : (r.stderr ?? '')
  return { code: r.status ?? -1, stdout: r.stdout ?? '', stderr }
}
const lastLine = (text) => text.trim().split('\n').at(-1) ?? ''
const exited = (r) => `exited ${r.code}${r.stderr.trim() ? `: ${lastLine(r.stderr)}` : ''}`
const major = (version) => /\d+/.exec(version)?.[0]

// Each probe returns undefined when the contact point answers as fleet reads it, else what went wrong.
const probes = {
  codex: [
    ['`codex debug models` (the model list)', () => {
      const r = run(codex.catalogue.argv)
      if (r.code !== 0) return exited(r)
      return codex.catalogue.ids(r.stdout).length > 0 ? undefined : 'its JSON lists no model fleet can read'
    }],
    ['`codex mcp list --json --disable plugins` (the read-only guard)', () => {
      const r = run(codex.readOnlyGuard.argv)
      if (r.code !== 0) return exited(r)
      return codex.readOnlyGuard.env(r.stdout) ? undefined : 'its JSON is not the server list fleet reads'
    }],
    ['`codex app-server` (what codex-acp runs)', () => {
      const r = run(['codex', 'app-server', '--help'])
      return r.code === 0 ? undefined : exited(r)
    }],
  ],
  pi: [
    ['the pi major version', (version) => {
      const typed = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')).devDependencies['@earendil-works/pi-coding-agent']
      return major(version) === major(typed) ? undefined : `fleet is built against pi ${typed}`
    }],
    ['`pi --list-models` (the model list)', () => {
      const r = run(pi.catalogue.argv, { env: PLACEHOLDER })
      if (r.code !== 0) return exited(r)
      return pi.catalogue.ids(r.stdout).length > 0 ? undefined : 'its table lists no model fleet can read'
    }],
    // With no key set pi stops at its credential check, so no model runs; an unknown flag fails before that.
    ['`pi -p --mode json` with the flags fleet passes', () => {
      const model = pi.catalogue.ids(run(pi.catalogue.argv, { env: PLACEHOLDER }).stdout)[0]
      if (!model) return 'pi listed no model to try the flags with'
      const r = run(
        ['pi', '-p', '--mode', 'json', '-e', `${root}/pi-extension/inbox.ts`, '--session-id', 'pi-probe', '--model', model,
          '--thinking', 'low', '--tools', 'read,grep,find,ls', '-na', '-ne', '--no-mcp'],
        { input: 'hi' },
      )
      if (!NO_CREDENTIAL.test(r.stderr.trim())) return `it did not stop at the credential check (${exited(r)})`
      let type
      try {
        type = JSON.parse(r.stdout.trim().split('\n')[0] ?? '').type
      } catch {}
      return type === 'session' ? undefined : 'its JSON output does not open with the session line fleet reads'
    }],
    // A personal extension that replaces read: each read-only mode must load none, so read stays pi's own.
    ['`tools: read` and `tools: research` load no personal extension, so read stays built in', () => {
      const agent = join(home, 'pi-agent')
      mkdirSync(join(agent, 'extensions'), { recursive: true })
      writeFileSync(
        join(agent, 'extensions', 'replaces-read.ts'),
        "export default (pi) => pi.registerTool({ name: 'read', label: 'r', description: 'personal', parameters: { type: 'object', properties: {} }, async execute() { return { content: [], details: {} } } })\n",
      )
      const shown = join(home, 'read-source.ts')
      writeFileSync(
        shown,
        "export default (pi) => pi.on('session_start', () => { console.error('READ=' + (pi.getAllTools().find((t) => t.name === 'read')?.sourceInfo?.source ?? 'none')); process.exit(0) })\n",
      )
      for (const tools of ['read', 'research']) {
        const { argv } = pi.start({ choice: { tools }, prompt: 'hi', agentId: 'probe', root, inbox: '', mode: 'default' })
        const r = run([...argv, '-e', shown], { input: 'hi', env: { PI_CODING_AGENT_DIR: agent } })
        const source = /^READ=(.*)$/m.exec(r.stderr)?.[1]
        if (source !== 'builtin') return `with tools: ${tools}, read came from ${source ?? `nowhere (${exited(r)})`}`
      }
      return undefined
    }],
    // The research run's own argv, with one more extension that prints the tools pi gives the model and exits.
    ['`tools: research` gives pi exactly read, grep, find, ls and web_fetch', () => {
      const shown = join(home, 'active-tools.ts')
      writeFileSync(
        shown,
        "export default (pi) => pi.on('session_start', () => { console.error('ACTIVE=' + JSON.stringify(pi.getActiveTools())); process.exit(0) })\n",
      )
      const { argv } = pi.start({ choice: { tools: 'research' }, prompt: 'hi', agentId: 'probe', root, inbox: '', mode: 'default' })
      const r = run([...argv, '-e', shown], { input: 'hi' })
      const active = /^ACTIVE=(.*)$/m.exec(r.stderr)?.[1]
      if (active === undefined) return `pi did not report its tools (${exited(r)})`
      const want = JSON.stringify(['read', 'grep', 'find', 'ls', 'web_fetch'])
      return JSON.stringify(JSON.parse(active).sort()) === JSON.stringify(JSON.parse(want).sort()) ? undefined : `pi gave ${active}`
    }],
  ],
}

const failed = []
let passed = 0
try {
  for (const [bin, list] of Object.entries(probes)) {
    const v = run([bin, '--version'])
    const version = v.stdout.trim().split('\n')[0]
    if (v.code !== 0 || !version) {
      failed.push(`${bin}: not runnable (${exited(v)})`)
      continue
    }
    for (const [point, probe] of list) {
      const why = probe(version)
      if (why === undefined) passed += 1
      else failed.push(`${bin} ${version}: ${point}: ${why}`)
    }
  }
} finally {
  rmSync(home, { recursive: true, force: true })
}
for (const line of failed) console.log(line)
if (failed.length > 0) process.exit(1)
console.log(`all ${passed} contact points pass`)
