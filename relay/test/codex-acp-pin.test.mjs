// The install folder is fleet's cache key, and hooks/install.ts names it from the version in the package file:
// a lock bumped without the package file keeps every existing install on the old codex-acp.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))

test("codex-acp's lock installs the version its package file pins", () => {
  const pinned = read('relay/codex-acp/package.json').dependencies['@agentclientprotocol/codex-acp']
  const locked = read('relay/codex-acp/package-lock.json').packages['node_modules/@agentclientprotocol/codex-acp'].version
  assert.equal(locked, pinned)
})
