// Copied into a temporary external project by analysis-probe.mjs.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { pipe } from 'everlight-engine/result'

const value = (result) => {
  assert.equal(result.ok, true, JSON.stringify(result))
  return result.value
}
const save = (source) => JSON.parse(JSON.stringify(source))
const missing = (path, code) => assert.throws(() => import.meta.resolve(path), { code })

async function core() {
  assert.equal(existsSync('node_modules/everlight-engine/packages'), false)
  missing('react', 'ERR_MODULE_NOT_FOUND')
  for (const name of ['editor', 'game-ui', 'composition/overrides']) {
    missing('everlight-engine/' + name, 'ERR_PACKAGE_PATH_NOT_EXPORTED')
  }
  const { z } = await import('zod')
  const { compile, execute, inputs, math, list } = await import('everlight-engine/operation')
  const { compileContexts, set, inherit } = await import('everlight-engine/context')
  const { inspector, readout, valueAt, replaceReadout, compileInspector } =
    await import('everlight-engine/inspection')
  const { declarationReader, declarationWriter } = await import('everlight-engine/authoring')
  const {
    Screen,
    readUI,
    flow,
    layer,
    start,
    screen,
    command,
    input,
    on,
    confirmed,
    open,
    submit,
    linkFlow,
    replacePart,
  } = await import('everlight-engine/ui')

  const schema = { from: z.number(), to: z.number(), max: z.number() }
  const { from, to, max } = inputs(schema)
  const percent = (amount) => math.multiply(100, math.divide(amount, max))
  const plan = value(
    compile(list(percent(from), percent(to), math.subtract(to, from)), {
      inputs: schema,
    }),
  )
  const measure = (from, to, max) => execute(plan, { inputs: { from, to, max } })
  const [before, after, delta] = value(measure(75, 40, 100))
  assert.deepEqual([before, after, delta], [75, 40, -35])
  assert.deepEqual(value(measure(30, 30, 60)), [50, 50, 0])
  assert.equal(measure(75, 40, 0).ok, false)

  // Both displays use the same input. The author picks the number of divisions.
  const fill = (ratio, count) =>
    list(
      ...Array.from({ length: count }, (_, i) =>
        math.clampTo(math.subtract(math.multiply(ratio, count), i), { min: 0, max: 1 }),
      ),
    )
  const ratio = math.divide(from, max)
  const displays = value(compile(list(fill(ratio, 1), fill(ratio, 10)), { inputs: schema }))
  const show = (from, max) => value(execute(displays, { inputs: { from, to: from, max } }))
  assert.deepEqual(show(75, 100), [[0.75], [1, 1, 1, 1, 1, 1, 1, 0.5, 0, 0]])
  assert.deepEqual(show(30, 60), [[0.5], [1, 1, 1, 1, 1, 0, 0, 0, 0, 0]])
  assert.deepEqual(show(0, 100), [[0], Array(10).fill(0)])
  assert.deepEqual(show(100, 100), [[1], Array(10).fill(1)])
  console.log('operation: one track and ten segments from the same ratio, no React')

  const original = inspector('original', readout('amount', '내구도', valueAt('before'), '%'))
  const derived = inspector(
    'derived',
    original,
    replaceReadout(readout('amount', '변화', valueAt('delta'))),
  )
  for (const format of ['json', 'yaml']) {
    const text = value(declarationWriter(format)(derived))
    const result = declarationReader(compileInspector)[format](text)
    assert.deepEqual(result.ir, derived)
    assert.deepEqual(
      result.steps.map((x) => x.kind),
      ['add', 'replace'],
    )
    assert.deepEqual(result.steps[1].previous, result.steps[0].source)
    assert.deepEqual(result.rows[0].reads, [['delta']])
    assert.equal(value(result.read({ delta }))[0].value, '-35')
    assert.equal(result.read({ before }).ok, false)
  }
  assert.equal(value(compileInspector(original).read({ before }))[0].value, '75%')
  console.log('core: [75,40,-35], [50,50,0], zero rejected; JSON/YAML readout history preserved')

  const live = compileContexts({
    version: 1,
    inputs: [{ id: 'theme', type: 'string', choices: ['light', 'dark'], default: 'dark' }],
  }).create()
  const project = live.open({ id: 'project', values: { theme: 'dark' } })
  const hud = live.open({ id: 'hud', parent: 'project' })
  const editor = live.open({ id: 'editor', parent: 'project' })
  hud.apply([set('theme', 'dark')])
  project.apply([set('theme', 'light')])
  assert.deepEqual([hud.read('theme'), editor.read('theme')], ['dark', 'light'])
  hud.apply([inherit('theme')])
  assert.deepEqual([hud.read('theme'), hud.inspect('theme').provider], ['light', 'project'])
  hud.dispose()
  editor.dispose()
  project.dispose()
  console.log('context: local pin and inherit preserved')

  const base = flow(
    layer('main', { order: 0 }),
    layer('tools', { order: 1 }),
    screen('Dashboard', { layer: 'main' }),
    start('Dashboard'),
  )
  const tool = flow(
    input('edit'),
    command('choose', 'Interval'),
    screen('Timeline', { layer: 'tools', result: 'Interval' }),
    screen('Source', { layer: 'tools', params: 'Interval' }),
    on('editRange', 'edit', open('Timeline')),
    on('apply', confirmed('Timeline'), submit('choose')),
  )
  const replaced = replacePart(
    tool,
    'rules',
    'apply',
    on('apply', confirmed('Timeline'), submit('choose'), open('Source')),
  )
  const combined = flow(base, replaced)
  assert.equal(tool.rules[1].effects.length, 1)
  assert.deepEqual(flow(flow(base), save(replaced)), save(combined))
  assert.throws(() => flow(tool, tool))
  assert.throws(() => replacePart(tool, 'rules', 'missing'))
  let calls = 0
  const Interval = z.strictObject({ from: z.int(), to: z.int() }).refine((x) => x.from < x.to)
  const run = linkFlow(save(combined), {
    types: { Interval },
    commands: {
      choose: () => {
        calls++
        return false
      },
    },
  })
  value(run.send('edit'))
  const key = run.top().key
  assert.equal(run.confirm(key, { from: 1, to: 0 }).ok, false)
  assert.equal(calls, 0)
  const step = value(run.confirm(key, { from: 0, to: 1 }))
  assert.equal(step.commands[0].accepted, false)
  assert.equal(run.top().screen, 'Source')
  assert.equal(run.confirm(key, { from: 0, to: 1 }).ok, false)
  assert.equal(calls, 1)
  console.log('flow: one rejected request, Source visible, repeated confirmation refused')

  const wrap = (child) => [{ kind: 'panel', id: 'card', children: [child] }]
  assert.throws(() => readUI(wrap({ kind: 'slider', id: 'size', min: 1, max: 8, label: '크기' })))
  const sent = []
  const view = new Screen({ command: (id) => sent.push(id) })
  const button = (command) =>
    wrap({
      kind: 'button',
      id: 'choose',
      command,
      label: '선택',
      children: [{ kind: 'text', value: '선택' }],
    })
  const press = (sequence, pointer) => {
    view.commit(button(sequence[0]))
    const { x, y, width, height } = view.item('choose').rect
    const send = (event) => view.pointer(event, x + width / 2, y + height / 2, pointer)
    assert.ok(send('down'))
    for (const id of sequence.slice(1)) view.commit(button(id))
    send('up')
  }
  press(['first', 'second'], 1)
  press(['first', 'second', 'first'], 2)
  assert.deepEqual(sent, ['second', 'first'])
  console.log('Screen: slider rejected, stale releases', sent)

  // Host-side control experiment. The host sees EVERY change in the binding.
  // This does not intercept Screen.pointer or fix its internal capture.
  const { confirmOnce, presentation } = await import('everlight-engine/ui')
  function replay(changes) {
    const lifetime = presentation(null)
    const requests = []
    let pending = { key: 1, command: 'first' }
    const release = lifetime.guard(() => {
      confirmOnce(
        pending,
        1,
        () => {
          pending = undefined
        },
        (command) => {
          requests.push(command)
          return true
        },
      )
    })
    for (const change of changes) {
      if (change === 'color') continue
      lifetime.invalidate()
      pending = undefined
    }
    release()
    release()
    lifetime.dispose()
    return requests
  }
  assert.deepEqual(replay(['color']), ['first'])
  for (const changes of [['second'], ['second', 'first'], ['revoke'], ['close']]) {
    assert.deepEqual(replay(changes), [])
  }
  console.log('host control: color 1, replacement/ABA/revocation/close 0')
}

async function web() {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { everlight } = await import('./everlight.mjs')
  const { relay } = await import('./relay.mjs')
  const { withMeter } = await import('./foundation.mjs')
  const borrowed = pipe(everlight, withMeter(relay.Meter))
  const meter = (design) =>
    renderToStaticMarkup(createElement(design.Meter, { value: 75, label: '내구도' }))
  const marks = [everlight, borrowed, relay, pipe(borrowed, withMeter(everlight.Meter))].map(meter)
  for (const html of marks) {
    assert.match(html, /role="meter"/)
    assert.match(html, /aria-label="내구도"/)
    assert.match(html, /aria-valuenow="75"/)
  }
  const segments = marks.map((html) => (html.match(/<i>/g) ?? []).length)
  assert.deepEqual(segments, [0, 10, 10, 0])
  assert.equal(JSON.stringify(everlight), JSON.stringify(borrowed))
  assert.equal(Object.hasOwn(save(borrowed), 'Meter'), false)
  console.log('web: 75% in all four variants, segments', segments, 'identical base/borrowed JSON')

  // Experiment, not an SDK API. Keep host code out of the editable recipe.
  const { z } = await import('zod')
  const { declarationReader, declarationWriter } = await import('everlight-engine/authoring')
  const ref = z.strictObject({ id: z.string().min(1), version: z.int().positive() })
  const recipe = z.strictObject({
    base: ref,
    changes: z.array(z.strictObject({ slot: z.literal('Meter'), use: ref })),
  })
  const defaults = { id: 'Everlight', version: 1 }
  const alternative = { id: 'Relay', version: 1 }
  const change = (use) => ({ slot: 'Meter', use })
  const derive = (source, use) => ({ ...source, changes: [...source.changes, change(use)] })
  function link(source, providers) {
    const find = ({ id, version }) => {
      const matches = providers.filter((p) => p.id === id && p.version === version)
      if (matches.length !== 1) throw new Error('Provider count: ' + matches.length)
      return matches[0].design
    }
    return source.changes.reduce((base, { use }) => withMeter(find(use).Meter)(base), find(source.base))
  }
  const base = { base: defaults, changes: [] }
  const selected = derive(base, alternative)
  const builtIn = { ...defaults, design: everlight }
  const other = { ...alternative, design: relay }
  for (const format of ['json', 'yaml']) {
    const write = declarationWriter(format)
    assert.equal(write(borrowed).ok, false)
    const read = declarationReader((raw) => recipe.parse(raw))[format]
    const restored = read(value(write(selected)))
    assert.deepEqual(restored, selected)
    assert.equal(meter(link(restored, [other, builtIn])), marks[1])
    assert.equal(meter(link(derive(restored, defaults), [builtIn, other])), marks[0])
    assert.equal(meter(link({ base: alternative, changes: [] }, [other])), marks[2])
    assert.throws(() => link(restored, [builtIn]), /Provider count: 0/)
    assert.throws(() => link(restored, [builtIn, { ...other, version: 2 }]), /Provider count: 0/)
    assert.throws(() => link(restored, [builtIn, other, other]), /Provider count: 2/)
    assert.deepEqual(base.changes, [])
  }
  console.log(
    'experiment: JSON/YAML references restored; missing, wrong and duplicate providers rejected',
  )
}

if (process.argv[2] === 'web') await web()
else await core()
