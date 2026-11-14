import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bump, nextVersion, versionsIn } from '../bump-version.mjs'

const realRoot = fileURLToPath(new URL('../..', import.meta.url))
const SCRIPT = join(realRoot, 'scripts/bump-version.mjs')

// A copy of the plugin's version files, so a bump never touches the checkout.
function copy() {
  const root = mkdtempSync(join(tmpdir(), 'bump-version-'))
  mkdirSync(join(root, '.claude-plugin'))
  for (const name of ['plugin.json', 'marketplace.json']) cpSync(join(realRoot, '.claude-plugin', name), join(root, '.claude-plugin', name))
  return root
}
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })

test('the checkout carries one version in every file', () => {
  const r = run('--check')
  assert.equal(r.status, 0, r.stderr)
})

test('bump words and explicit versions give the next version', () => {
  assert.equal(nextVersion('0.7.7', 'patch'), '0.7.8')
  assert.equal(nextVersion('0.7.7', 'minor'), '0.8.0')
  assert.equal(nextVersion('0.7.7', 'major'), '1.0.0')
  assert.equal(nextVersion('0.7.7', '2.0.1'), '2.0.1')
  assert.throws(() => nextVersion('0.7.7', 'next'))
})

test('a bump writes every file and changes only the version lines', () => {
  const root = copy()
  const before = readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8')
  assert.equal(bump(root, '1.2.3'), '1.2.3')
  assert.equal(bump(root, 'minor'), '1.3.0')
  const after = readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8')
  assert.equal(before.split('\n').length, after.split('\n').length)
  assert.deepEqual(versionsIn(root).map((f) => f.version), ['1.3.0', '1.3.0'])
  assert.equal(run('--check', '--root', root).status, 0)
})

test('--check exits 1 and names the files when they disagree', () => {
  const root = copy()
  const file = join(root, '.claude-plugin/marketplace.json')
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"version": "[^"]+"/, '"version": "9.9.9"'))
  const r = run('--check', '--root', root)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /marketplace\.json: 9\.9\.9/)
  assert.throws(() => bump(root, 'patch'), /different versions/)
})

test('a bad argument exits 2', () => {
  for (const args of [[], ['next'], ['--bogus'], ['--check', '1.2.3']]) assert.equal(run(...args).status, 2, args.join(' '))
})
