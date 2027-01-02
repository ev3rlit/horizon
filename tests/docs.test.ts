import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path/posix'

const documents = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join(dir, name))
/** Relative targets outside code, without their anchors. Development records
 * also point at local build output, which is not part of the repository. */
function targets(file: string) {
  const prose = readFileSync(file, 'utf8')
    .replace(/^ *```[\s\S]*?^ *```/gm, '')
    .replace(/`[^`\n]*`/g, '')
  return [...prose.matchAll(/(?:\]\(\s*<?|(?:src|href)=["'])([^)\s"'<>]+)/g)]
    .map(([, target]) => decodeURI(target.split(/[#?]/)[0]))
    .filter((target) => target && !/^([a-z][a-z\d+.-]*:|\/)/i.test(target))
    .map((target) => normalize(join(dirname(file), target)))
    .filter((target) => !target.startsWith('artifacts/'))
}

test('Only the index sits at the root of docs', () => {
  const files = readdirSync('docs', { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
  assert.deepEqual(files, ['README.md'])
})

test('Every relative link in the documentation leads to a file', () => {
  const files = [
    'README.md',
    'AGENTS.md',
    ...documents('rules'),
    ...documents('libraries'),
    ...documents('packs'),
    'examples/README.md',
    'examples/studio/README.md',
    ...documents('examples/studio/docs'),
    ...documents('docs'),
  ]
  const broken = files.flatMap((file) =>
    targets(file)
      .filter((target) => !existsSync(target))
      .map((target) => file + ' -> ' + target),
  )
  assert.deepEqual(broken, [])
})

test('Each documentation section links to every page from its index', () => {
  const sections = ['guides', 'ideas', 'features', 'benchmarks', 'improvements', 'roadmap', 'records']
  const missing = sections.flatMap((name) => {
    const seen = new Set<string>()
    const open = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      for (const target of targets(file))
        if (target.startsWith('docs/' + name + '/') && target.endsWith('.md') && existsSync(target))
          open(target)
    }
    open('docs/' + name + '/README.md')
    return documents('docs/' + name).filter((file) => !seen.has(file))
  })
  assert.deepEqual(missing, [])
})
