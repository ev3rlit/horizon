import { spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { openCatalogs } from '../packages/engine/src/game-data'
import { front, cycle } from '../works/forecast'
import { brushes, brushSchema, strokeSchema, strokes, contactLab } from '../works/contacts'
import { compileGame, expandGame, EngineFault } from '../packages/engine/src/composition'
import { gamePlugins } from '../works/plugins'
import { declarationReader } from '../packages/engine/src/authoring'
import { compileScenario } from '../packages/engine/src/scenario'
import { featuresFor } from '../works/features'

// The generic Go mapper owns source diagnostics and the transfer format.
// Only this project knows which strings are game durations or which scene IDs must exist.
const tool = fileURLToPath(new URL('./game-data.mjs', import.meta.url))
const {
  values: { check },
} = parseArgs({ options: { check: { type: 'boolean' } } })
const dir = 'works/data'
const output = join(dir, 'catalog.json')
const stage = check ? undefined : await mkdtemp(join(dir, '.candidate-'))
const candidate = stage ? join(stage, 'catalog.json') : output

async function build() {
  if (stage) {
    // The same protection for a handwritten output is enforced by the Go writer.
    await copyFile(output, candidate).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
    })
  }
  const result = spawnSync(
    process.execPath,
    [
      tool,
      'bundle',
      '--config',
      join(dir, 'game-data.yaml'),
      '--output',
      candidate,
      '--format',
      'json',
      ...(check ? ['--check'] : []),
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  if (result.error) throw result.error
  if (result.status !== 0) {
    if (result.status === 3) console.error(output + ' · 원본과 다릅니다. npm run data:build')
    else console.error(result.stdout)
    process.exitCode = result.status ?? 2
    return
  }
  const report = JSON.parse(result.stdout)
  for (const issue of report.Diagnostics) console.warn(issue)
  const data = openCatalogs(JSON.parse(await readFile(candidate, 'utf8')), 1)
  for (const [name, schema] of [
    ['fronts', front],
    ['cycles', cycle],
    ['brushes', brushSchema],
    ['strokes', strokeSchema],
  ] as const) {
    for (const row of data.collection(name)) {
      const parsed = schema.safeParse(row)
      if (!parsed.success) throw new Error(name + '[' + row.id + '] · ' + z.prettifyError(parsed.error))
    }
  }
  for (const brush of brushes) strokes(data, brush)
  compileGame(contactLab(data))
  const defaults = featuresFor(data)
  const works = data.collection('works')
  const files = [...(await readdir('works')), ...(await readdir('examples/studio/works'))].sort()
  async function read<T>(file: string, interpret: (input: unknown) => T) {
    const text = await readFile(join('works', file), 'utf8')
    try {
      return declarationReader(interpret)[/\.json$/i.test(file) ? 'json' : 'yaml'](text)
    } catch (error) {
      const message = error instanceof z.ZodError ? z.prettifyError(error) : (error as Error).message
      const context = error instanceof EngineFault ? ' ' + JSON.stringify(error.data) : ''
      throw new Error(file + ' · ' + message + context)
    }
  }
  const selections = new Map<
    string,
    { file: string; features: ReturnType<typeof gamePlugins.link>['features'] }
  >()
  for (const file of files) {
    const name = file.match(/^(.+)\.plugins\.(?:json|ya?ml)$/i)?.[1]
    if (!name) continue
    const previous = selections.get(name)
    if (previous) throw new Error(previous.file + ' · ' + file + ' 두 파일에서 플러그인을 선택했습니다.')
    const { features } = await read(file, gamePlugins.link)
    selections.set(name, { file, features })
  }
  for (const file of files) {
    const declaration = file.match(/^(.+)\.(scenario|compose)\.(?:json|ya?ml)$/i)
    if (declaration) {
      const features = selections.get(declaration[1])?.features ?? defaults
      await read(file, (source) =>
        declaration[2].toLowerCase() === 'scenario'
          ? compileScenario(source, { features, data })
          : compileGame(expandGame(features, source)),
      )
    }
    if (!/^\d\d-[a-z0-9-]+\.ts$/.test(file)) continue
    const work = works.get(file.slice(0, -3))
    for (const name of ['Front', 'Cycle'])
      if (data.related(work, name).length !== 1) throw Error(file + ' · ' + name + ' 연결이 필요합니다.')
  }
  if (stage && report.Change === 'written') await rename(candidate, output)
  console.log(report.Change + ' · ' + output + ' · ' + report.Rows + ' rows')
}

try {
  await build()
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
} finally {
  if (stage) await rm(stage, { force: true, recursive: true })
}
