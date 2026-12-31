// This file is copied into a clean npm consumer. No source alias or engine internals.
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import * as bundle from 'everlight-engine/bundle'
import * as operation from 'everlight-engine/operation'
import * as composition from 'everlight-engine/composition'

function value(r) {
  assert.ok(r.ok, JSON.stringify(r.error))
  return r.value
}
const sourceOf = (plan) => value(bundle.emit(plan)).entries[0].contents
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const dir = import.meta.dirname
const inputs = { t: z.number() },
  { t } = operation.inputs(inputs)
const source = { inputs, from: { module: './inputs.js', name: 'inputs' } }
const sin = operation.math.sin(t),
  wave = operation.math.multiply(2, sin)
const distance = operation.vector.length(operation.vector.vec2(t, 4))
const saved = (expression) => value(operation.compile(expression, { inputs })).document
const wavePart = value(bundle.operation('wave', saved(wave), source))
const config = bundle.target({ strict: true })
const prepare = (part, target = config, registry) => value(bundle.plan(part, target, registry))

export async function exercise({ buildDeployment, browser, workerExecution, save, run }) {
  writeFileSync(join(dir, 'inputs.js'), "import {z} from 'zod';export const inputs={t:z.number()}")
  const results = {}
  async function compile(plan, contents = sourceOf(plan), splitting = false) {
    const build = await buildDeployment({
      dir,
      bundle,
      plan,
      contents,
      splitting,
      platform: plan.target.platform === 'node' ? 'node' : 'browser',
    })
    const output = mkdtempSync(join(dir, 'output-'))
    for (const file of build.files) {
      const dst = join(output, relative(dir, file.path))
      mkdirSync(dirname(dst), { recursive: true })
      writeFileSync(dst, file.contents)
    }
    const initial = build.evidence.artifacts.find((a) => a.initial)
    assert(initial)
    const runtime = await import(pathToFileURL(join(output, initial.path)).href)
    return { ...build, runtime, js: readFileSync(join(output, initial.path), 'utf8') }
  }
  function verify(plan, build, name) {
    const report = value(bundle.verify(plan, { ...build.evidence, executed: true }))
    if (name) {
      save(name, report)
      results[name] = {
        js: report.artifacts.js,
        gzip9: report.artifacts.gzip9,
        hash: report.artifacts.files[0].hash,
      }
    }
    return report
  }
  async function evaluate(build, id, arg) {
    const local = build.runtime.execute(id, { inputs: { t: arg } })
    const page = await browser.newPage()
    try {
      const remote = await page.evaluate(
        async ({ source, id, t }) => {
          const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
          try {
            return (await import(url)).execute(id, { inputs: { t } })
          } finally {
            URL.revokeObjectURL(url)
          }
        },
        { source: build.js, id, t: arg },
      )
      assert.deepEqual(remote, local)
    } finally {
      await page.close()
    }
    return local
  }
  const a = prepare(wavePart)
  if (run('T01') || run('T02') || run('T09') || run('T12')) {
    const selected = await compile(a, sourceOf(a) + '\n')
    assert.equal(value(await evaluate(selected, 'wave', Math.PI / 2)), 2)
    const bad = await evaluate(selected, 'wave', 'bad')
    assert.deepEqual(
      [bad.error.phase, bad.error.code, bad.error.path],
      ['validation', 'schema.invalid', ['inputs', 't']],
    )
    assert.equal(selected.runtime.compile('wave', saved(distance)).error.code, 'bundle.unsupported')
    const report = verify(a, selected, 'sine')
    const forbidden =
      /surface-kernel|geometry-mesh|modifier-mesh|curve-kernel|operation\/kernels|three\.module/
    assert.ok(Object.keys(selected.evidence.artifacts[0].inputs).every((f) => !forbidden.test(f)))
    assert.equal(report.kept.filter((x) => x.key === 'math.sin@1').length, 1)
    const full = prepare(wavePart, bundle.target({ mode: 'full' }))
    const all = await compile(full)
    assert.equal(value(await evaluate(all, 'wave', Math.PI / 2)), 2)
    verify(full, all, 'full')
    assert(results.sine.js <= results.full.js * 0.9 && results.sine.gzip9 <= results.full.gzip9 * 0.9)
    if (run('T12')) {
      const broken = sourceOf(a).replace(/primitives:\[[^\]]+\]/, 'primitives:[]')
      assert.notEqual(broken, sourceOf(a))
      const missing = await compile(a, broken)
      assert.equal(missing.runtime.link('wave').error.code, 'operation.missing')
      const reject = (build) => {
        const result = bundle.verify(a, { ...build.evidence, executed: true })
        assert.equal(result.error.code, 'bundle.mismatch')
        assert.equal(result.error.path[0], 'bindings')
      }
      reject(missing)
      // The original result and the resolved math file still match when extra
      // implementations are exposed through the very same module.
      for (const extra of [
        "import * as math from 'everlight-engine/bundle/math';export const extra=math",
        "export * as extra from 'everlight-engine/bundle/math'",
      ]) {
        const widened = await compile(a, sourceOf(a) + '\n' + extra)
        assert.equal(value(widened.runtime.execute('wave', { inputs: { t: Math.PI / 2 } })), 2)
        assert.ok('cos' in widened.runtime.extra)
        reject(widened)
      }
      // Present actual full imports with the selected fingerprint to test auditing independently of the cache key.
      assert.equal(
        bundle.verify(a, { ...all.evidence, fingerprint: a.fingerprint, executed: true }).error.code,
        'bundle.mismatch',
      )
      assert(Object.keys(all.evidence.artifacts[0].inputs).some((f) => forbidden.test(f)))
      assert.equal(
        bundle.verify(a, { ...selected.evidence, external: ['hidden.js'], executed: true }).error.code,
        'bundle.mismatch',
      )
      assert.equal(
        bundle.verify(a, { ...selected.evidence, bindings: [], executed: true }).error.code,
        'bundle.mismatch',
      )
    }
    if (run('T02')) {
      const contributes = (output, path) =>
        output.evidence.artifacts.some((file) =>
          Object.keys(file.inputs).some((id) => id.endsWith(path)),
        )
      const fields = { height: wave, label: 'model_vector_vec2' }
      const samples = []
      for (const expression of [
        operation.fields(fields),
        operation.fields({ ...fields, distance }),
        operation.fields(fields),
      ]) {
        const plan = prepare(value(bundle.operation('field', saved(expression), source)))
        const output = await compile(plan)
        const answer = value(await evaluate(output, 'field', 3))
        assert.equal(answer.label, 'model_vector_vec2')
        assert.equal(answer.height, 2 * Math.sin(3))
        const ports = plan.providers.filter((p) => p.family === 'port')
        assert.equal(ports.length, samples.length === 1 ? 2 : 0)
        assert.equal(contributes(output, '/operation/vector.js'), ports.length > 0)
        assert.equal(contributes(output, '/geometry/affine.js'), false)
        assert.equal(contributes(output, '/spatial/math.js'), false)
        if (ports.length) assert.equal(answer.distance, 5)
        const r = verify(plan, output, ['before', 'with-vector', 'restored'][samples.length])
        samples.push(r)
      }
      assert.deepEqual(samples[0], samples[2])
      // A real affine transform must still link the spatial implementation.
      const translated = operation.transform.point(
        operation.transform.translate([1, 2, 3]),
        operation.vector.vec3(t, 4, 0),
      )
      const transform = prepare(value(bundle.operation('point', saved(translated), source)))
      const moved = await compile(transform)
      assert.deepEqual(value(await evaluate(moved, 'point', 3)), [4, 6, 3])
      assert.ok(contributes(moved, '/spatial/math.js'))
      verify(transform, moved, 'translated')
    }
  }
  if (run('T05') || run('T06') || run('T10') || run('T12')) {
    const origin = composition.entity(
      'Origin',
      composition.component('seen', 0),
      composition.component('balance', 4),
      composition.when(composition.event('start'), composition.emit('ask', 3)),
      composition.when(composition.event('reply'), composition.set('seen', composition.payload())),
    )
    const receiver = composition.entity(
      'Responder',
      ...Array.from({ length: 48 }, (_, i) =>
        composition.when(composition.event('pad' + i), composition.emit('idle')),
      ),
      composition.rule(
        'last',
        composition.when(
          composition.event('ask'),
          composition.after(
            composition.microseconds(1000),
            composition.emit(
              'reply',
              composition.add(composition.payload(), composition.ref('Origin', 'balance')),
            ),
          ),
        ),
      ),
    )
    const part = value(bundle.game('relay', composition.game(origin, receiver)))
    const plan = prepare(
      part,
      bundle.target({
        events: [{ part: 'relay', name: 'start' }],
        routes: ['ask', 'reply'].map((name) => ({
          emitter: 'relay',
          output: name,
          receiver: 'relay',
          input: name,
          delivery: 'host',
        })),
        observations: ['read', 'subscribe', 'snapshot', 'restore'].map((kind) => ({
          part: 'relay',
          subject: '*',
          kind,
          clock: 'tick',
        })),
      }),
    )
    const output = await compile(plan)
    // Keep validation and its default diagnostics. Importing the exported
    // Zod namespace as a value used to retain the entire locale registry.
    const locales = output.evidence.artifacts.flatMap((file) =>
      Object.keys(file.inputs).filter((path) => path.includes('/zod/v4/locales/')),
    )
    assert.deepEqual(locales, ['node_modules/zod/v4/locales/en.js'])
    const game = value(output.runtime.link('relay'))
    assert.equal(game.formula, undefined)
    const events = [],
      a = game.create({ onEmit: (o) => events.push([o.name, o.value]) }),
      b = game.create()
    assert.throws(() => b.send('pad1'), /bundle.unsupported/)
    const [ask] = a.send('start')
    a.send(ask.name, ask.value)
    const replay = []
    const restored = game.restore(JSON.parse(JSON.stringify(a.snapshot())), {
      onEmit: (o) => replay.push([o.name, o.value]),
    })
    if (run('T12')) {
      // Deliver the request one tick too late using the same deployed game.
      const lateEvents = []
      const delayed = game.create({ onEmit: (o) => lateEvents.push(o.name) })
      const [request] = delayed.send('start')
      delayed.advanceToTick(1)
      delayed.send(request.name, request.value)
      delayed.advanceToTick(1000)
      assert.throws(() => assert.deepEqual(lateEvents, ['ask', 'reply']), assert.AssertionError)
      delayed.advanceToTick(1001)
      assert.deepEqual(lateEvents, ['ask', 'reply'])
      delayed.dispose()
    }
    a.advanceToTick(999)
    restored.advanceToTick(999)
    assert.deepEqual(events, [['ask', 3]])
    assert.deepEqual(replay, [])
    a.advanceToTick(1000)
    assert.deepEqual(replay, [])
    restored.advanceToTick(1000)
    assert.deepEqual(replay, [['reply', 7]])
    const ref = composition.ref('Origin', 'seen')
    assert.equal(a.read(ref), 0)
    const changes = [],
      stop = a.subscribe(ref, (n) => changes.push(n))
    assert.deepEqual(events, [
      ['ask', 3],
      ['reply', 7],
    ])
    a.send(...events[1])
    stop()
    restored.send(...replay[0])
    assert.equal(a.read(ref), 7)
    assert.equal(b.read(ref), 0)
    assert.deepEqual(changes, [7])
    assert.deepEqual(a.snapshot(), restored.snapshot())
    for (const s of [a, b, restored]) s.dispose()
    verify(plan, output, 'relay')
    const div = operation.math.divide(1, t)
    const alternative = value(bundle.operation('wave', div, source))
    const bounded = prepare(
      wavePart,
      bundle.target({ scope: { kind: 'finite', alternatives: [alternative] } }),
    )
    const deployed = await compile(bounded)
    const api = deployed.runtime
    assert.equal(api.select(part.revision, wavePart.revision).error.code, 'bundle.unsupported')
    assert.equal(value(api.execute('wave', { inputs: { t: Math.PI / 2 } })), 2)
    value(api.select(alternative.revision, wavePart.revision))
    assert.equal(api.select(wavePart.revision, wavePart.revision).error.code, 'bundle.stale')
    assert.deepEqual(
      api.execute('wave', { inputs: { t: 0 } }),
      operation.execute(value(operation.compile(div, { inputs })), { inputs: { t: 0 } }),
    )
    value(api.select(wavePart.revision, alternative.revision))
    assert.equal(value(api.execute('wave', { inputs: { t: Math.PI / 2 } })), 2)
    verify(bounded, deployed, 'finite')
    const open = prepare(wavePart, bundle.target({ scope: { kind: 'open' } }))
    const live = await compile(open)
    const late = value(live.runtime.compile('wave', saved(distance)))
    assert.equal(value(operation.execute(late, { inputs: { t: 3 } })), 5)
    verify(open, live, 'open')
  }
  if (run('T08') || run('T09') || run('T12')) {
    // The worker condition must win even when the browser condition also matches.
    const mod = mkdtempSync(join(dir, 'publish-'))
    const entryPoints = {
      types: './ops.d.ts',
      worker: './worker.js',
      browser: './browser.js',
      node: './node.js',
    }
    const manifest = {
      name: 'tree-fixture',
      type: 'module',
      version: '1.0.0',
      exports: {
        '.': entryPoints,
        './operations': entryPoints,
        './bundle.json': './bundle.json',
      },
    }
    writeFileSync(join(mod, 'package.json'), JSON.stringify(manifest))
    const definition =
      "import * as composition from 'everlight-engine/composition'; import {z} from 'zod';export const extra=composition.primitive({id:'probe.extra',version:1,parameters:['x'],options:z.null(),bind:()=>x=>x*2}); export const registry=composition.algebra(extra)"
    const platforms = ['node', 'browser', 'worker']
    for (const platform of platforms)
      writeFileSync(
        join(mod, platform + '.js'),
        "globalThis.fixtureCount=(globalThis.fixtureCount??0)+1;globalThis.fixturePlatform='" +
          platform +
          "';" +
          definition,
      )
    writeFileSync(
      join(mod, 'ops.d.ts'),
      "export declare const registry: import('everlight-engine/composition').Algebra",
    )
    const binding = { module: 'tree-fixture/operations', name: 'registry', init: 'ordered' }
    const providers = platforms.map((platform) => ({
      family: 'call',
      id: 'probe.extra',
      version: 1,
      contract: 'numeric',
      group: 'fixture',
      package: manifest.name,
      release: manifest.version,
      integrity: 'sha256:' + hash(readFileSync(join(mod, platform + '.js'))),
      conditions: [platform],
      entry: { module: binding.module, name: binding.name },
      init: 'ordered',
    }))
    writeFileSync(join(mod, 'bundle.json'), JSON.stringify({ version: 1, providers }))
    const published = mkdtempSync(join(dir, 'packed-'))
    const filename = execFileSync(
      'npm',
      ['pack', '--ignore-scripts', '--silent', '--offline', '--pack-destination', published],
      { cwd: mod, encoding: 'utf8' },
    ).trim()
    // Use the tarball as installed by npm. Keep the independent consumer lock unchanged.
    writeFileSync(join(published, 'package.json'), '{"private":true}')
    execFileSync(
      'npm',
      ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', './' + filename],
      { cwd: published },
    )
    const installed = join(dir, 'node_modules', manifest.name)
    const { cpSync } = await import('node:fs')
    cpSync(join(published, 'node_modules', manifest.name), installed, { recursive: true })
    const extension = await import('tree-fixture/operations')
    const withBinding = (algebra) =>
      value(
        bundle.operation('custom', extension.extra(null, t), {
          ...source,
          revision: hash(definition),
          algebra: extension.registry,
          bindings: { algebra },
        }),
      )
    const custom = withBinding(binding)
    const registry = bundle.catalog(
      JSON.parse(readFileSync(new URL(import.meta.resolve('tree-fixture/bundle.json')))).providers,
    )
    const old = globalThis.fixtureCount
    const p = prepare(custom, config, registry)
    assert.equal(globalThis.fixtureCount, old)
    const ext = await compile(p)
    assert.equal(value(await evaluate(ext, 'custom', 4)), 8)
    assert.equal(value(ext.runtime.execute('custom', { inputs: { t: 5 } })), 10)
    assert.equal(globalThis.fixtureCount, old + 1)
    assert.equal(globalThis.fixturePlatform, 'browser')
    verify(p, ext, 'external')
    const ambiguous = bundle.catalog([
      ...providers,
      {
        ...providers[1],
        package: 'another-fixture',
        entry: { module: 'another-fixture/operations', name: 'registry' },
      },
    ])
    assert.equal(bundle.plan(custom, config, ambiguous).error.code, 'bundle.ambiguous')
    assert.equal(
      bundle.plan(custom, config, bundle.catalog([providers[0]])).error.code,
      'bundle.missing',
    )
    const wrong = bundle.catalog(providers.map((p) => ({ ...p, version: 2 })))
    assert.equal(bundle.plan(custom, config, wrong).error.code, 'bundle.version')
    // A valid operation version and byte hash do not imply the declared package release.
    for (const module of [binding.module, manifest.name]) {
      const entry = { ...binding, module }
      const part = withBinding(entry)
      const planForRelease = (release) =>
        prepare(part, config, bundle.catalog(providers.map((p) => ({ ...p, entry, release }))))
      await assert.rejects(compile(planForRelease('9.0.0')), {
        code: 'ERR_ASSERTION',
        actual: manifest.version,
        expected: '9.0.0',
      })
      if (module === manifest.name) {
        const root = planForRelease(manifest.version)
        const output = await compile(root)
        assert.equal(value(await evaluate(output, 'custom', 4)), 8)
        verify(root, output, 'external-root')
      }
    }
    const nodePlan = prepare(custom, bundle.target({ platform: 'node' }), registry)
    const nodeBuild = await compile(nodePlan)
    assert.equal(value(nodeBuild.runtime.execute('custom', { inputs: { t: 4 } })), 8)
    assert.equal(globalThis.fixturePlatform, 'node')
    verify(nodePlan, nodeBuild, 'external-node')
    const workerPlan = prepare(custom, bundle.target({ platform: 'worker' }), registry)
    const workerBuild = await compile(workerPlan)
    const worker = await workerExecution(browser, workerBuild.js, ['custom', { inputs: { t: 4 } }])
    assert.equal(value(worker.result), 8)
    assert.equal(worker.platform, 'worker')
    assert.equal(worker.init, 1)
    verify(workerPlan, workerBuild, 'external-worker')
    writeFileSync(
      join(dir, 'host.js'),
      "import * as trajectory from '@everlight/trajectory/predict';export const start=()=>[trajectory.predict([0,0,0],[0,4,0],1,[0,-6,0]),import('./late.js')]",
    )
    writeFileSync(join(dir, 'late.js'), 'export const value=42')
    // Two direct parents, then one parent, then a type-only import.
    writeFileSync(
      join(dir, 'both.js'),
      "import {start as first} from './host.js';import {predict} from '@everlight/trajectory/predict';export const start=()=>[first()[0],predict([0,0,0],[0,4,0],1,[0,-6,0])]",
    )
    const shared = prepare(wavePart, bundle.target({ host: { module: './both.js', name: 'start' } }))
    const joined = await compile(shared)
    const [one, two] = joined.runtime.start()
    assert.deepEqual(one, two)
    const sharedReport = verify(shared, joined, 'shared')
    assert.equal(sharedReport.kept.filter((r) => r.key === '@everlight/trajectory/predict').length, 2)
    const direct = prepare(wavePart, bundle.target({ host: { module: './host.js', name: 'start' } }))
    const deployed = await compile(direct, sourceOf(direct), true)
    const [position, lazy] = deployed.runtime.start()
    assert.equal(position[1], 1)
    assert.equal((await lazy).value, 42)
    const report = verify(direct, deployed, 'direct')
    assert(report.artifacts.files.some((f) => !f.initial))
    assert.equal(report.kept.filter((r) => r.key === '@everlight/trajectory/predict').length, 1)
    writeFileSync(
      join(dir, 'types.ts'),
      "import type {predict} from '@everlight/trajectory/predict';export const start=()=>1",
    )
    const types = prepare(wavePart, bundle.target({ host: { module: './types.ts', name: 'start' } }))
    const erased = await compile(types)
    assert.equal(erased.runtime.start(), 1)
    const trimmed = verify(types, erased, 'type-only')
    assert(
      !trimmed.artifacts.files.some((f) =>
        Object.keys(f.inputs).some((name) => name.includes('/trajectory/')),
      ),
    )
    assert(
      report.artifacts.files.some((f) =>
        Object.keys(f.inputs).some((s) => s.endsWith('/trajectory/dist/predict.js')),
      ),
    )
    assert.equal(
      report.artifacts.js,
      deployed.files.reduce((sum, f) => sum + f.contents.length, 0),
    )
  }
  return results
}
