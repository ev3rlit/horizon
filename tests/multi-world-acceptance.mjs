// Full regression entry point for the Node, worker, live, browser and installed
// examples. Keep this opt-in because it opens loopback ports and uses Chrome.
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, open, readFile, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { join, resolve } from 'node:path'

const base = 'artifacts/multi-world-runtime'
await mkdir(base, { recursive: true })
const out = resolve(process.env.WORLD_EVIDENCE ?? (await mkdtemp(base + '/acceptance-')))
await mkdir(out, { recursive: true })
const manifest = join(out, 'acceptance.json')
const report = {
  started: new Date(),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  release: release(),
  cpu: cpus()[0].model,
  seed: 71,
  results: [],
}
const save = (flag) => writeFile(manifest, JSON.stringify(report, null, 2) + '\n', { flag })
await save('wx')
console.log('Evidence', out)
async function run(name, command, graphics) {
  const [program, ...args] = command.split(' ')
  const log = join(out, name + '.log')
  const file = await open(log, 'wx')
  const start = performance.now()
  console.log(name, command, graphics ?? '')
  let child
  try {
    const npm = program === 'npm' && process.env.npm_execpath
    child = spawnSync(
      npm || program === 'node' ? process.execPath : program,
      npm ? [npm, ...args] : args,
      {
        env: { ...process.env, WORLD_EVIDENCE: join(out, name), WORLD_GRAPHICS: graphics ?? 'default' },
        stdio: ['ignore', file.fd, file.fd],
      },
    )
  } finally {
    await file.close()
  }
  report.results.push({
    name,
    command,
    graphics,
    ms: performance.now() - start,
    status: child.status,
    signal: child.signal,
  })
  await save('w')
  if (child.status !== 0) {
    console.error((await readFile(log, 'utf8')).slice(-2500))
    throw child.error ?? new Error('Failed ' + name + ' (see ' + log + ')')
  }
}
await run('runtime', 'npm run test:world-runtime')
await run(
  'clients',
  'node --import tsx --test packages/cli/tests/runtime-project.test.ts packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts',
)
await run('build', 'npm run build:world-runtime:tools')
await run('declaration-interfaces', 'node --import tsx tests/multi-world-interfaces.mjs')
await run('headless', 'node examples/multi-world-runtime/headless.mjs')
await run('live', 'node tests/multi-world-live.mjs')
for (const graphics of ['default', 'swiftshader', 'canvas'])
  await run('game-' + graphics, 'node tests/multi-world-browser.mjs', graphics)
await run('editor', 'node tests/multi-world-editor.mjs')
await run('portals', 'node tests/multi-world-portals.mjs')
await run('laboratory-model', 'node --import tsx --test tests/multi-world-lab.mts')
await run('laboratory-view', 'node tests/multi-world-lab.mjs')
await run('render', 'node tests/multi-world-render.mjs')
await run('package', 'npm run package:core')
await run('installed', 'node tests/multi-world-consumer.mjs --browser')
await run('bench', 'node --expose-gc --import tsx tests/multi-world-bench.mjs')
report.finished = new Date()
await save('w')
console.log('Verified', report.results.length, 'steps in', out)
