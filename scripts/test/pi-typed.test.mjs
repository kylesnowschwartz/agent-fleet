import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

test('the pi version the session check expects is the pi package fleet checks its types against', () => {
  const typed = /export const PI_TYPED = '([^']+)'/.exec(read('hooks/drift.ts'))?.[1]
  assert.equal(typed, JSON.parse(read('package.json')).devDependencies['@earendil-works/pi-coding-agent'])
})
