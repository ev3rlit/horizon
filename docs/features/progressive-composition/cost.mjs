// The same formatter and counting rule as baseline.ko.md. Count compatibility code
// in shared files too, even where the live open-section example already needs it.
import { readFileSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'
const root = 'examples/procedural-modeling/'
const bike = root + 'motorcycle/'
const compat = 'docs/features/live-authoring/ember/parts.mts'
const files = [
  root + 'author.mts',
  bike + 'design.ts',
  bike + 'commands.mts',
  bike + 'author.mts',
  compat,
  bike + 'upholstery.ts',
  bike + 'materials.ts',
  bike + 'events.ts',
  bike + 'standalone.ts',
  ...['wheels', 'frame', 'power', 'body', 'fixtures', 'workshop'].map((name) => bike + name + '.ts'),
]
for (const path of files) {
  const source = await format(readFileSync(path, 'utf8'), {
    ...(await resolveConfig(path)),
    filepath: path,
  })
  const code = source.split('\n').filter((line) => line.trim() && !line.trimStart().startsWith('//'))
  const count = (lines) => [lines.length, Buffer.byteLength(lines.join('\n'))]
  console.log(path, ...count(code))
  if ([root + 'author.mts', bike + 'commands.mts', compat].includes(path)) {
    const related = code.filter((line, index) => {
      if (path === compat) return true
      if (path === bike + 'commands.mts') return line.includes('partition')
      const between = (start, stop) =>
        index >= code.findIndex((x) => x.includes(start)) &&
        index < code.findIndex((x) => x.includes(stop))
      return (
        /partition|more|groups\.map|startsWith\('\+'\)/.test(line) ||
        between('const groups =', 'const controls =') ||
        between("} else if (action.startsWith('+'))", '} else if (controls.includes(action))')
      )
    })
    console.log('  including all per-group controls', ...count(related))
  }
}
