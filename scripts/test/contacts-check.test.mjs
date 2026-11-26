import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../contacts-check.mjs', import.meta.url))
const MODELS = JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', visibility: 'list', priority: 1 }] })

// Fake codex and pi on PATH, each a shell script answering by its arguments.
// A research run's argv names web_fetch; pi then reports the tools it gives the model.
// The personal-extension probe adds read-source.ts; pi then names where its read tool came from.
const RESEARCH_RUN = (tools, read = 'builtin') =>
  `case "$*" in *read-source*) echo 'READ=${read}' >&2; exit 0 ;; *web_fetch*) echo 'ACTIVE=${tools}' >&2; exit 0 ;; esac; `
function fakes({
  piVersion = '1.5.2',
  piRun = `${RESEARCH_RUN('["read","grep","find","ls","web_fetch"]')}echo '{"type":"session"}'; echo "No API key found for anthropic." >&2; exit 1`,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-fakes-'))
  const write = (name, body) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  write(
    'codex',
    `case "$*" in
  "--version") echo "codex-cli 0.169.0" ;;
  "debug models") echo '${MODELS}' ;;
  "mcp list --json --disable plugins") echo '[]' ;;
  "app-server --help") echo "Usage" ;;
  *) exit 2 ;;
esac`,
  )
  write(
    'pi',
    `case "$1" in
  --version) echo "${piVersion}" ;;
  --list-models) [ -n "$ANTHROPIC_API_KEY" ] && printf 'provider model\\nanthropic claude-x\\n' ;;
  -p) ${piRun} ;;
  *) exit 2 ;;
esac`,
  )
  return spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin` } })
}

test('every contact point passing exits 0 with one summary line', () => {
  const r = fakes()
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.equal(r.stdout, 'all 8 contact points pass\n')
})

test('a rejected flag and another pi major version each give one line and exit 1', () => {
  const r = fakes({ piVersion: '2.0.0', piRun: 'echo "Error: Unknown option: --no-mcp" >&2; exit 1' })
  assert.equal(r.status, 1)
  assert.deepEqual(r.stdout.trim().split('\n'), [
    'pi 2.0.0: the pi major version: fleet is built against pi 1.5.2',
    'pi 2.0.0: `pi -p --mode json` with the flags fleet passes: it did not stop at the credential check (exited 1: Error: Unknown option: --no-mcp)',
    'pi 2.0.0: `tools: read` and `tools: research` load no personal extension, so read stays built in: with tools: read, read came from nowhere (exited 1: Error: Unknown option: --no-mcp)',
    'pi 2.0.0: `tools: research` gives pi exactly read, grep, find, ls and web_fetch: pi did not report its tools (exited 1: Error: Unknown option: --no-mcp)',
  ])
})

test('a research run that gives pi a shell fails its contact point', () => {
  const piRun = `${RESEARCH_RUN('["read","bash","web_fetch"]')}echo '{"type":"session"}'; echo "No API key found for anthropic." >&2; exit 1`
  const r = fakes({ piRun })
  assert.equal(r.status, 1)
  assert.equal(r.stdout, 'pi 1.5.2: `tools: research` gives pi exactly read, grep, find, ls and web_fetch: pi gave ["read","bash","web_fetch"]\n')
})

test('a read-only run whose read comes from a personal extension fails its contact point', () => {
  const piRun = `${RESEARCH_RUN('["read","grep","find","ls","web_fetch"]', 'auto')}echo '{"type":"session"}'; echo "No API key found for anthropic." >&2; exit 1`
  const r = fakes({ piRun })
  assert.equal(r.status, 1)
  assert.equal(r.stdout, 'pi 1.5.2: `tools: read` and `tools: research` load no personal extension, so read stays built in: with tools: read, read came from auto\n')
})
