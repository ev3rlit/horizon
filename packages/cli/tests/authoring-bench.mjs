// Replay two fixed, reviewed authoring examples. No external model, generated
// modules, network access or evaluation of the command's text as code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { arch, cpus, platform } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { stats } from './timing.mjs'

const root = resolve(import.meta.dirname, '../../..')
const output = join(root, 'artifacts/cli')
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const load = (key) => import(pathToFileURL(join(root, manifest.exports['./' + key].import)).href)
const { compileBehavior, behavior, selector, perform } = await load('ai')
const { compileDomain } = await load('domains')
const { declarationReader } = await load('authoring')
const examples = resolve(import.meta.dirname, '../examples')
const reader = declarationReader((value) => value)
const depot = compileDomain(reader.yaml(await readFile(join(examples, 'depot.domain.yaml'), 'utf8')))
const home = reader.yaml(await readFile(join(examples, 'home.navigate.yaml'), 'utf8'))
const expected = behavior('Drone', selector(home, perform('land')))
const scenarios = {
  clear: ['bridge', 'base', 'land'],
  closedAfterBridge: ['bridge', 'bypass', 'base', 'land'],
  alreadyHome: ['land'],
}
function verify(ir) {
  const brain = compileBehavior(ir, depot)
  let firstDecision
  for (const [scenario, commands] of Object.entries(scenarios)) {
    const emitted = []
    const { run } = depot.create({ onEmit: (event) => emitted.push(event.name) })
    try {
      if (scenario === 'alreadyHome') run.send('move', 3, 'Drone')
      const pilot = brain.connect(run)
      for (const [index, command] of commands.entries()) {
        if (scenario === 'closedAfterBridge' && index === 1) run.send('close', 1, 'Drone')
        const choice = pilot.step()
        firstDecision ??= performance.now()
        assert.ok(choice.ok, JSON.stringify(choice.error))
        assert.equal(choice.value.receipt.command, command, scenario + ' step ' + index)
      }
      assert.equal(run.inspect().values['Drone.at'], 3)
      assert.deepEqual(emitted, ['arrived'])
    } finally {
      run.dispose()
    }
  }
  return firstDecision
}

// A syntactically and semantically linked pilot can still make the wrong
// choice. Check that the executable oracle rejects that particular mistake.
assert.throws(() => verify(behavior('Drone', selector(home, perform('bridge')))), /clear step 2/)
const inputs = {
  code: { file: 'flight.mjs', args: ['flight.mjs'] },
  command: {
    file: 'flight.command.json',
    args: [
      join(output, 'dist', 'everlight.mjs'),
      '--request',
      'flight.command.json',
      '--read-only',
      '--json',
    ],
  },
}
const warmup = 2,
  samples = 20
const result = {
  task: 'return-home',
  preparedInputs: true,
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    engine: manifest.version,
    platform: platform(),
    arch: arch(),
    cpu: cpus()[0]?.model,
  },
  model: { generationMs: null, inputTokens: null, outputTokens: null, cost: null, edits: null },
  shared: ['depot.domain.yaml', 'home.navigate.yaml'],
  scenarios,
  warmup,
  samples,
  measurements: {},
}
const dir = await mkdtemp(join(output, 'flight-'))
try {
  for (const file of [...result.shared, ...Object.values(inputs).map((item) => item.file)])
    await copyFile(join(examples, file), join(dir, file))
  const runs = { code: [], command: [] }
  for (let i = 0; i < warmup + samples; i++) {
    const order = i % 2 ? ['command', 'code'] : ['code', 'command']
    for (const mode of order) {
      const before = performance.now()
      const raw = execFileSync(process.execPath, inputs[mode].args, {
        cwd: dir,
        encoding: 'utf8',
        timeout: 15000,
      })
      const received = performance.now()
      const ir = reader.json(raw)
      const first = verify(ir)
      const done = performance.now()
      assert.deepEqual(ir, expected)
      if (i >= warmup)
        runs[mode].push({ receive: received - before, first: first - before, verified: done - before })
    }
  }
  for (const [mode, list] of Object.entries(runs)) {
    const { file } = inputs[mode]
    const bytes = await readFile(join(dir, file))
    result.measurements[mode] = {
      file,
      bytes: bytes.length,
      sourceLines: bytes.toString('utf8').trimEnd().split('\n').length,
      verifiedRuns: list.length,
      verifiedScenarios: list.length * Object.keys(scenarios).length,
      receive: stats(list.map((item) => item.receive)),
      firstDecision: stats(list.map((item) => item.first)),
      verified: stats(list.map((item) => item.verified)),
    }
  }
  await writeFile(join(output, 'authoring.json'), JSON.stringify(result, null, 2) + '\n')
  for (const [mode, row] of Object.entries(result.measurements))
    console.log({
      mode,
      bytes: row.bytes,
      scenarios: row.verifiedScenarios,
      firstDecisionMedianMs: row.firstDecision.medianMs,
      firstDecisionP95Ms: row.firstDecision.p95Ms,
    })
} finally {
  await rm(dir, { recursive: true, force: true })
}
