#!/usr/bin/env node
// Sets the plugin version in every file that carries it, or with --check reports files that disagree.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const USAGE = `usage: node scripts/bump-version.mjs <version|patch|minor|major> [--root <folder>]
       node scripts/bump-version.mjs --check [--root <folder>]
  --check  exit 1 when the files carry different versions, and change nothing
  --root   the plugin folder (default: the folder above scripts/)`

const SEMVER = /^\d+\.\d+\.\d+$/

// Each file that carries the version: its path under the plugin folder, and where the version sits in its JSON.
export const VERSION_FILES = [
  { path: '.claude-plugin/plugin.json', get: (json) => json.version, set: (json, v) => void (json.version = v) },
  {
    path: '.claude-plugin/marketplace.json',
    get: (json) => json.plugins?.find((p) => p.name === 'fleet')?.version,
    set: (json, v) => void (json.plugins.find((p) => p.name === 'fleet').version = v),
  },
]

const load = (root, file) => JSON.parse(readFileSync(join(root, file.path), 'utf8'))

// The version each file carries, by path.
export function versionsIn(root) {
  return VERSION_FILES.map((file) => ({ path: file.path, version: file.get(load(root, file)) }))
}

// The next version after `current` for a bump word, or the given version itself.
export function nextVersion(current, request) {
  if (SEMVER.test(request)) return request
  const [major, minor, patch] = current.split('.').map(Number)
  if (request === 'major') return `${major + 1}.0.0`
  if (request === 'minor') return `${major}.${minor + 1}.0`
  if (request === 'patch') return `${major}.${minor}.${patch + 1}`
  throw new Error(`${request} is not a version like 1.2.3, or patch, minor or major`)
}

// Writes the version into every file and returns it. Refuses to guess from files that already disagree.
export function bump(root, request) {
  const found = new Set(versionsIn(root).map((f) => f.version))
  if (found.size !== 1 || !SEMVER.test([...found][0] ?? '')) throw new Error('the files carry different versions; run --check')
  const version = nextVersion([...found][0], request)
  for (const file of VERSION_FILES) {
    const json = load(root, file)
    file.set(json, version)
    writeFileSync(join(root, file.path), `${JSON.stringify(json, null, 2)}\n`)
  }
  return version
}

function main(argv) {
  let root = fileURLToPath(new URL('..', import.meta.url))
  let check = false
  const words = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--check') check = true
    else if (arg === '--root' && argv[i + 1]) root = argv[++i]
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(`${USAGE}\n`)
      return 0
    } else if (arg.startsWith('--')) return fail(`unknown or incomplete argument: ${arg}`)
    else words.push(arg)
  }
  try {
    if (check) {
      if (words.length) return fail('--check takes no version')
      const files = versionsIn(root)
      if (new Set(files.map((f) => f.version)).size === 1) {
        process.stdout.write(`every version file is ${files[0].version}\n`)
        return 0
      }
      process.stderr.write(`version-check: the files disagree\n${files.map((f) => `  ${f.path}: ${f.version}`).join('\n')}\n`)
      return 1
    }
    if (words.length !== 1) return fail('give one version, or patch, minor or major')
    process.stdout.write(`${bump(root, words[0])}\n`)
    return 0
  } catch (error) {
    return fail(error.message, false)
  }
}

function fail(message, usage = true) {
  process.stderr.write(`bump-version: ${message}\n${usage ? `${USAGE}\n` : ''}`)
  return 2
}

// The plugin folder can sit behind a symlink, so both paths are resolved before they are compared.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) process.exitCode = main(process.argv.slice(2))
