// Tools that identify a plugin's agents by their files find each harness's agent type in agents/<name>.md.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

// Each harness in the registry, by the name its adapter declares.
function harnessNames() {
  const registry = read('hooks/harnesses.ts')
  const sources = new Map([...registry.matchAll(/import \{ (\w+) \} from '\.\/(adapters\/[\w-]+)'/g)].map((m) => [m[1], m[2]]))
  const listed =
    registry
      .match(/HARNESSES = \[([^\]]*)\]/)?.[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? []
  assert.ok(listed.length > 0, 'hooks/harnesses.ts lists no harness')
  return listed.map((id) => {
    const source = read(`hooks/${sources.get(id)}.ts`)
    const name = source.match(new RegExp(`export const ${id} = \\{\\s*name: '([^']+)'`))?.[1]
    assert.ok(name, `hooks/${sources.get(id)}.ts declares no name for ${id}`)
    return name
  })
}

test('every harness ships an agent file that declares its name', () => {
  for (const name of harnessNames()) {
    let text = ''
    try {
      text = read(`agents/${name}.md`)
    } catch {
      assert.fail(`agents/${name}.md is missing`)
    }
    const front = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
    assert.match(front, new RegExp(`^name: ${name}$`, 'm'), `agents/${name}.md does not declare name: ${name}`)
    assert.match(front, /^description: .+$/m, `agents/${name}.md has no description`)
  }
})
