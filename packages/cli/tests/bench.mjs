// npm --prefix packages/cli run bench. Each timing has an independent correctness check.
// This exercises the built package and the core session's existing public exports.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const root = resolve(import.meta.dirname, '../../..')
const output = join(root, 'artifacts/cli')
const load = (path) => import(pathToFileURL(path).href)
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const engine = await json(join(root, 'package.json'))
const cli = await json(join(root, 'packages/cli/package.json'))
const engineModule = (key) => load(join(root, engine.exports['./' + key].import))
const built = (id) => join(output, 'dist', id + '.mjs')
const { createRegistry, execute } = await load(built('index'))
const { localEnvironment } = await load(built('node'))
const { parseArgv, runCli } = await load(built('cli'))
const { compileGame, ref } = await engineModule('composition')
const { declarationReader } = await engineModule('authoring')
const registry = createRegistry()
const source = 'works/expedition.compose.yaml',
  replay = 'works/expedition.replay.json'
const scout = ['inspect', 'entity', 'Scout', '-f', source, '--replay', replay, '--at', '5.5s']
const dir = await mkdtemp(join(tmpdir(), 'everlight-bench-'))
const series = {}
const check = (body) => {
  assert.equal(body.ok, true, JSON.stringify(body.error))
  return body.value
}
const validateScout = (value) => {
  assert.equal(value.status.values.speed, 3.2)
  assert.equal(value.outputs.length, 1)
  assert.equal(value.outputs[0].name, 'cold')
}
const verifySpeed = (value) => assert.equal(value, 3.2)
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const median =
    (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
  const ms = (n) => Number(n.toFixed(6))
  return {
    count: sorted.length,
    medianMs: ms(median),
    p95Ms: ms(sorted[Math.ceil(sorted.length * 0.95) - 1]),
    minMs: ms(sorted[0]),
    maxMs: ms(sorted.at(-1)),
    samplesMs: values.map(ms),
  }
}
// Rotate the start of each round. Verify after timing so a response that
// arrived quickly because of a missing export cannot improve the figures.
async function measure(cases, warmup, count) {
  const samples = Object.fromEntries(cases.map(([name]) => [name, []]))
  for (let i = 0; i < warmup + count; i++) {
    for (let j = 0; j < cases.length; j++) {
      const [name, run, assertValue] = cases[(i + j) % cases.length]
      const start = performance.now()
      const result = await run()
      const elapsed = performance.now() - start
      assertValue(result)
      if (i >= warmup) samples[name].push(elapsed)
    }
  }
  for (const [name, values] of Object.entries(samples)) series[name] = { warmup, ...stats(values) }
}

const request = (argv, project = dir) => parseArgv(argv, registry, 'measurement', project).command
const host = localEnvironment(dir)
const memory = {
  project: dir,
  permissions: ['read'],
  read: async () => assert.fail('unexpected file read'),
}
const service = (argv, env = host) => {
  const command = request(argv, env.project)
  return () => execute(command, env, registry)
}
const child = (name, argv, checkValue, dev = false) => [
  name,
  () =>
    spawnSync(
      process.execPath,
      [
        ...(dev ? ['--import', 'tsx', 'packages/cli/src/main.ts'] : [built('everlight')]),
        ...argv,
        '--json',
      ],
      { cwd: root, encoding: 'utf8', timeout: 15000 },
    ),
  (result) => {
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr || result.stdout)
    assert.equal(result.stderr, '')
    checkValue(check(JSON.parse(result.stdout)))
  },
]
const version = (value) => assert.equal(value.version, cli.version)
try {
  const started = new Date().toISOString()
  const git = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const startCommit = git()
  await copyFile(join(root, source), join(dir, 'game.yaml'))
  await copyFile(join(root, replay), join(dir, 'replay.json'))
  const inputs = await json(join(root, replay))
  const raw = declarationReader((v) => v).yaml(
    await readFile(join(root, 'works/expedition.yaml'), 'utf8'),
  )
  const plan = compileGame(raw)
  const speed = ref('Scout', 'speed')
  function simulate(compiled) {
    const run = compiled.prepare({ inputs })
    try {
      run.advanceTo(5.5)
      return run.read(speed)
    } finally {
      run.dispose()
    }
  }
  const localArgs = ['-f', 'game.yaml', '--replay', 'replay.json', '--at', '5.5s']
  const first = check(await service(['create', 'session', 'bench', ...localArgs])())
  assert.equal(first.state.values['Scout.speed'], 3.2)
  const resume = ['inspect', 'session', 'bench']
  const reconnect = (value) => {
    assert.equal(value.revision, first.revision)
    verifySpeed(value.state.values['Scout.speed'])
  }
  await measure(
    [
      child('process.version', ['version'], version),
      child('process.inspect', scout, validateScout),
      child('process.reconnect', [...resume, '--project', dir], reconnect),
      child('source.inspect', scout, validateScout, true),
    ],
    2,
    20,
  )
  const stage = async (argv, input) => {
    const result = await runCli([...argv, '--project', dir, '--json'], registry, 'pipe', () => ({
      ...host,
      stdin: async () => input,
    }))
    assert.equal(result.code, 0, result.stderr || (result.code ? result.stdout : ''))
    return result.stdout
  }
  async function pipeline() {
    const validated = await stage(['validate', 'game', '-f', 'game.yaml', '--pass-through'])
    const ir = await stage(['compile', 'game', '--stdin', '--pass-through'], validated)
    return stage(['replay', 'game', '--stdin', ...localArgs.slice(2)], ir)
  }
  await measure(
    [
      ['service.dispatch', service(['version'], memory), (r) => version(check(r))],
      [
        'service.discovery',
        service(['get', 'resources'], memory),
        (r) => assert.equal(check(r).resources.length, registry.list().length),
      ],
      [
        'service.schema',
        service(['get', 'schema', 'command'], memory),
        (r) => assert.equal(check(r).properties.protocolVersion.const, '1'),
      ],
      ['service.reconnect', service(resume), (r) => reconnect(check(r))],
      ['service.inspect', service([...scout.slice(0, 3), ...localArgs]), (r) => validateScout(check(r))],
      ['engine.prepareAndRun', () => simulate(plan), verifySpeed],
      ['engine.compileAndRun', () => simulate(compileGame(raw)), verifySpeed],
      [
        'adapter.validateCompileReplay',
        pipeline,
        (r) => verifySpeed(check(JSON.parse(r)).state.values['Scout.speed']),
      ],
    ],
    15,
    100,
  )

  // Start after the subscriber has finished the preceding read. Include the
  // command, checkpoint publish, local watchFile wake-up and first event callback.
  let current = first
  const latency = []
  for (let i = 0; i < 22; i++) {
    const ready = Promise.withResolvers()
    let seen
    const watch = request([
      'watch',
      'events',
      '--session',
      'bench',
      '--after',
      String(current.latest),
      '--limit',
      '1',
      '--follow',
    ])
    const pending = execute(
      watch,
      {
        ...host,
        timeoutMs: 5000,
        async subscribeFile(file) {
          const sub = await host.subscribeFile(file)
          return {
            next() {
              ready.resolve()
              return sub.next()
            },
            close: () => sub.close(),
          }
        },
        onEvent(event) {
          seen = { time: performance.now(), event }
        },
      },
      registry,
    )
    assert.equal(await Promise.race([ready.promise, pending]), undefined)
    const step = request([
      'step',
      'session',
      'bench',
      '--at',
      '5.5s',
      '--expected-revision',
      current.revision,
    ])
    const start = performance.now()
    current = check(await execute(step, host, registry))
    check(await pending)
    assert.equal(seen.event.sequence, current.latest)
    assert.equal(seen.event.event, 'session.stepped')
    if (i >= 2) latency.push(seen.time - start)
  }
  series['local.stepToEvent'] = { warmup: 2, ...stats(latency) }
  const report = {
    started,
    finished: new Date().toISOString(),
    startCommit,
    endCommit: git(),
    node: process.version,
    system: [platform(), release(), arch()],
    cpu: cpus()[0].model,
    engine: engine.version,
    cli: cli.version,
    registry: {
      resources: registry.list().length,
      operations: registry.list().flatMap((r) => r.operations).length,
    },
    files: [source, 'works/expedition.yaml', replay],
    series,
  }
  await writeFile(join(output, 'bench.json'), JSON.stringify(report, null, 2) + '\n')
  console.table(
    Object.fromEntries(
      Object.entries(series).map(([name, { count, medianMs, p95Ms }]) => [
        name,
        { count, medianMs, p95Ms },
      ]),
    ),
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}
