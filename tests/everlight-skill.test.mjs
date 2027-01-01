import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'
import { compileIndex } from '../packages/capability/src/compile.ts'
import { runCli } from '../packages/cli/src/cli.ts'
import { createRegistry } from '../packages/cli/src/index.ts'
import { lookup, readNotes } from '../skills/everlight/scripts/references.mjs'

const root = resolve(import.meta.dirname, '..')
const skill = join(root, 'skills/everlight')
const dir = join(skill, 'references')
const read = (file) => readFileSync(file, 'utf8')
const ids = (rows) => rows.map((row) => row.id)
const basaltNotes = [
  ['shader pass bindings', 'composition', 'guides/basalt-reach'],
  ['stable instance slots', 'slots', 'patterns/stable-instance-slots'],
  ['plume coverage', 'coverage', 'guides/photorealistic-vegetation'],
  ['shoreline reflection', 'shore', 'guides/coast'],
  ['moving camera profiling', 'measurement', 'verification/camera-path'],
]

test('one repo skill exposes the four entry points, each note and all referenced local files', () => {
  assert.equal(realpathSync(join(root, '.agents/skills/everlight')), skill)
  assert.deepEqual(
    readdirSync(skill, { recursive: true }).filter((p) => p.endsWith('SKILL.md')),
    ['SKILL.md'],
  )
  const entry = read(join(skill, 'SKILL.md'))
  const meta = parse(/^---\n([\s\S]*?)\n---/.exec(entry)[1])
  assert.equal(meta.name, 'everlight')
  assert.ok(meta.description.length > 0)
  const ui = parse(read(join(skill, 'agents/openai.yaml')))
  assert.notEqual(ui.policy?.allow_implicit_invocation, false)
  assert.ok(ui.interface.default_prompt.includes('$' + meta.name))
  const notes = readNotes()
  const paths = new Set()
  function links(file) {
    if (paths.has(file)) return
    paths.add(file)
    for (const [, url] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      const [ref] = url.split('#')
      const target = resolve(dirname(file), ref)
      assert.ok(existsSync(target), file + ' -> ' + url)
      if (target.startsWith(dir + '/')) links(target)
    }
  }
  links(join(skill, 'SKILL.md'))
  for (const n of notes.values()) {
    assert.ok(paths.has(join(dir, n.source)), n.source + ' is unreachable')
    for (const file of n.tests) assert.ok(existsSync(join(root, file)), n.source + ' -> ' + file)
  }
  assert.deepEqual(ids(lookup(notes, 'get')).sort(), [
    'fundamentals',
    'guides',
    'patterns',
    'verification',
  ])
  assert.deepEqual(ids(lookup(notes, 'get', 'patterns')), [
    'patterns/cache-invalidation',
    'patterns/conditional-grant',
    'patterns/continuous-skin',
    'patterns/distance-representation',
    'patterns/ecological-distribution',
    'patterns/large-scale-instancing',
    'patterns/material-composition',
    'patterns/material-gpu-compute',
    'patterns/parametric-modeling',
    'patterns/periodic-effect',
    'patterns/stable-instance-slots',
    'patterns/visibility-culling',
  ])
  const overview = lookup(notes, 'get', undefined, 2)
  assert.equal(overview.length, notes.size)
  assert.ok(overview.every((row) => !('text' in row)))
  const pattern = lookup(notes, 'describe', 'patterns/conditional-grant')
  assert.equal(pattern.length, 1)
  assert.ok(pattern[0].text)
  assert.ok(pattern[0].related.includes('patterns/periodic-effect'))
  assert.ok(notes.get('patterns/periodic-effect').related.includes(pattern[0].id))
})

test('local summaries have stable text/JSON identifiers, empty searches and failing details', () => {
  const script = join(root, '.agents/skills/everlight/scripts/references.mjs')
  const invoke = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  const json = (...args) => {
    const result = invoke(...args, '--json')
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  for (const args of [
    ['get', 'patterns'],
    ['find', '채집'],
    ['find', '장착'],
  ]) {
    const plain = invoke(...args)
    assert.equal(plain.status, 0, plain.stderr)
    const rows = json(...args)
    assert.ok(rows.length)
    assert.deepEqual(
      plain.stdout
        .trim()
        .split('\n')
        .map((s) => s.split(' ')[0]),
      ids(rows),
    )
  }
  assert.deepEqual(json('find', 'no-such-skill-query'), [])
  assert.equal(json('find', '채집')[0].id, 'guides/resource-gathering')
  assert.equal(json('find', 'D22')[0].id, 'guides/basalt-reach')
  for (const [term, key, id] of basaltNotes) {
    assert.equal(json('find', term)[0].id, id, term)
    const [note] = json('describe', id)
    assert.ok(note.guideRefs.includes('rendering/basalt#' + key), term)
    assert.ok(note.exampleRefs.includes('basalt-reach'), term)
  }
  for (const args of [
    ['describe', 'no-such-note'],
    ['get', '--depth', '0'],
    ['describe', 'patterns', '--depth', '2'],
  ]) {
    const res = invoke(...args)
    assert.equal(res.status, 1)
    assert.equal(res.stdout, '')
    assert.ok(res.stderr)
  }
})

test('moving a note preserves its identity, bad references and parent cycles identify the source', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'everlight-notes-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  cpSync(dir, temp, { recursive: true })
  const path = join(temp, 'moved.md')
  renameSync(join(temp, 'patterns/conditional-grant.md'), path)
  const note = readNotes(temp).get('patterns/conditional-grant')
  assert.equal(note.source, 'moved.md')
  const original = read(path)
  writeFileSync(path, original.replace('patterns/periodic-effect', 'patterns/absent'))
  assert.throws(() => readNotes(temp), /moved.md.*patterns\/absent/)
  writeFileSync(path, original)
  cpSync(path, join(temp, 'copy.md'))
  assert.throws(() => readNotes(temp), /duplicate.*conditional-grant/)
  rmSync(join(temp, 'copy.md'))
  const index = join(temp, 'patterns/index.md')
  writeFileSync(index, read(index).replace('kind: index', 'kind: index\nparent: patterns'))
  assert.throws(() => readNotes(temp), /parent cycle at patterns/)
})

test('skill decisions lead to exported APIs, real call sites and matching variant IDs in the CLI', async () => {
  const notes = readNotes()
  const registry = createRegistry()
  const bytes = process.env.EVERLIGHT_API_INDEX
    ? read(process.env.EVERLIGHT_API_INDEX)
    : JSON.stringify(compileIndex(root))
  async function query(...args) {
    const res = await runCli([...args, '--json', '--read-only'], registry, 'everlight-skill', () => ({
      project: '.',
      permissions: ['read'],
      apiIndex: async () => bytes,
      read: () => assert.fail('lookup tried to execute an example or read a source file'),
    }))
    assert.equal(res.code, 0, res.stderr || res.stdout)
    const { value } = JSON.parse(res.stdout)
    assert.deepEqual(value.missing ?? [], [], args.join(' '))
    return value
  }
  const refs = new Set([...notes.values()].flatMap((note) => note.guideRefs))
  const known = new Map()
  for (const ref of refs) {
    const { guides } = await query('describe', 'guide', ref)
    const link = guides[0].links.find((l) => l.ref === ref)
    assert.ok(link, ref)
    known.set(ref, link)
  }
  for (const [key, api] of [
    ['graph', '@everlight/rendering/material#packMaterialGraph'],
    ['observe', 'everlight-engine/observation/analysis#scaleResiduals'],
    ['iterate', 'everlight-engine/observation/analysis#compare'],
    ['compute', '@everlight/rendering/material#materialPairBake'],
  ]) {
    const ref = 'rendering/material#' + key
    assert.ok(known.get(ref).apiRefs.includes(api), ref)
    const {
      items: [detail],
    } = await query('describe', 'api', api)
    assert.ok(detail.guideRefs.includes(ref), api)
  }
  const wildernessNotes = [
    ['large scale instancing', 'instances', 'patterns/large-scale-instancing'],
    ['vegetation placement', 'habitat', 'patterns/ecological-distribution'],
    ['LOD transition', 'lod', 'patterns/distance-representation'],
    ['GPU culling', 'visibility', 'patterns/visibility-culling'],
    ['incremental upload', 'residency', 'patterns/cache-invalidation'],
    ['photorealistic vegetation', 'appearance', 'guides/photorealistic-vegetation'],
    ['tree shimmer', 'stability', 'verification/vegetation-regression'],
    ['GPU profiling', 'measurement', 'verification/gpu-frames'],
  ]
  for (const [term, ref, note, example] of [
    ...wildernessNotes.map(([term, key, id]) => [
      term,
      'rendering/wilderness#' + key,
      id,
      'vast-wilderness',
    ]),
    ...basaltNotes.map(([term, key, id]) => [term, 'rendering/basalt#' + key, id, 'basalt-reach']),
    ['기린', 'tools/live-runtime#giraffe', 'guides/live-canvas', 'modeling/giraffe'],
    ['피부 연결', 'tools/live-runtime#giraffe', 'patterns/continuous-skin', 'modeling/giraffe'],
    ['continuous skin', 'tools/live-runtime#giraffe', 'patterns/continuous-skin', 'modeling/giraffe'],
    ['growth animation', 'tools/live-runtime#giraffe', 'patterns/continuous-skin', 'modeling/giraffe'],
    ['motorcycle', 'tools/live-runtime#motorcycle', 'guides/live-canvas', 'modeling/motorcycle'],
    [
      'parametric modeling',
      'presentation/modeling#parts',
      'patterns/parametric-modeling',
      'modeling/giraffe',
    ],
  ]) {
    assert.ok(ids(lookup(notes, 'find', term)).includes(note), term)
    assert.ok(notes.get(note).guideRefs.includes(ref), note)
    const matches = await query('find', 'guide', term, '--limit', '3')
    assert.ok(ids(matches.items).includes(known.get(ref).address), term)
    assert.ok(known.get(ref).exampleRefs.includes(example), ref)
  }
  const variants = ['default', 'turn', 'crossing'].map((variant) => 'basalt-reach@' + variant)
  const comparison = await query('describe', 'example', variants.join(','))
  assert.deepEqual(
    comparison.items.map(({ id, variant }) => id + '@' + variant),
    variants,
  )
  for (const n of notes.values()) {
    for (const id of n.exampleRefs) {
      const {
        items: [example],
      } = await query('describe', 'example', id)
      assert.equal(example.id, id)
      assert.ok(
        n.guideRefs.some(
          (ref) => known.get(ref).exampleRefs.includes(id) && example.guideRefs.includes(ref),
        ),
        n.source + ' -> ' + id,
      )
      assert.ok(existsSync(join(root, example.entry)), example.entry)
    }
  }
  for (const [ref, api, id] of [
    ['tools/live-runtime#giraffe', 'everlight-engine/modeling#sweep', 'modeling/giraffe'],
    ['tools/live-runtime#motorcycle', 'everlight-engine/modeling#repeatRadial', 'modeling/motorcycle'],
    ['rendering/basalt#composition', '@everlight/rendering/host#createRenderer', 'basalt-reach'],
    ['rendering/basalt#slots', '@everlight/rendering/host#farSpace.changedWords', 'basalt-reach'],
    [
      'rendering/wilderness#habitat',
      '@everlight/rendering/features#farSurface.white',
      'vast-wilderness',
    ],
    [
      'rendering/wilderness#residency',
      '@everlight/rendering/host#farSpace.changedWords',
      'vast-wilderness',
    ],
    [
      'rendering/wilderness#appearance',
      '@everlight/rendering/features#farSurface.farSurfaceShader',
      'vast-wilderness',
    ],
    [
      'gameplay/gameplay#gather',
      'everlight-engine/gameplay#AbilitySystem.grant@instance',
      'deskwar/gather',
    ],
    [
      'gameplay/gameplay#gather',
      'everlight-engine/gameplay#AbilitySystem.revoke@instance',
      'deskwar/gather',
    ],
    [
      'rendering/shore#resolve',
      '@everlight/rendering/features#temporalResolve',
      'rendering/water/shore',
    ],
  ]) {
    assert.ok(known.get(ref).apiRefs.includes(api), api)
    const {
      items: [detail],
    } = await query('describe', 'api', api)
    assert.ok(detail.guideRefs.includes(ref) && detail.exampleRefs.includes(id), api)
    const { items } = await query('find', 'example', '--api', api)
    const call = items.find((item) => item.id === id)?.call
    assert.equal(call.api, api)
    assert.ok(existsSync(join(root, call.at.file)))
  }
})

test('semantic input skill keeps held movement and both short jump requests in one tick', () => {
  const notes = readNotes()
  const id = 'guides/semantic-input'
  for (const term of [
    'Semantic Input',
    '입력',
    '의미 입력',
    '키 바인딩',
    'WASD',
    '게임패드',
    '입력 추적',
  ]) {
    assert.equal(lookup(notes, 'find', term)[0]?.id, id, term)
  }
  const [note] = lookup(notes, 'describe', id)
  const example = /^node --import tsx --input-type=module <<'JS'\n([\s\S]*?)^JS$/m.exec(note.text)
  assert.ok(example, 'missing runnable input example')
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
    cwd: root,
    encoding: 'utf8',
    input: example[1],
    timeout: 30000,
  })
  assert.equal(run.status, 0, run.error?.message ?? run.stderr)
  assert.deepEqual(JSON.parse(run.stdout), {
    move: [0, 1],
    jumps: [
      [1000, 'keyboard.Space'],
      [5000, 'gamepad.South'],
    ],
    held: false,
  })
})

test('multicore skill leads to a working automatic host and a serial override', () => {
  const notes = readNotes()
  const id = 'guides/multicore'
  for (const term of ['멀티 코어', '멀티코어', '워커 재사용', 'execution policy', 'CPU budget']) {
    assert.equal(lookup(notes, 'find', term)[0]?.id, id, term)
  }
  assert.ok(notes.get(id).guideRefs.includes('architecture/multicore#policy'))
  const md = read(join(root, 'docs/guides/architecture/multicore.ko.md'))
  const section = md.split('<a id="policy"></a>')[1].split('###')[0]
  const blocks = [...section.matchAll(/^```ts\n([\s\S]*?)^```$/gm)]
  assert.equal(blocks.length, 2)
  // The worker registers its own source resolver for .mts, independently of the host.
  const temp = mkdtempSync(join(root, '.everlight-multicore-'))
  try {
    writeFileSync(join(temp, 'village-worker.mts'), blocks[0][1])
    writeFileSync(join(temp, 'main.mjs'), blocks[1][1])
    writeFileSync(
      join(temp, 'check.mjs'),
      `const rows = []
console.log = (decision, execution) => rows.push({ decision, execution })
await import('./main.mjs')
process.stdout.write(JSON.stringify(rows))
`,
    )
    const run = spawnSync(process.execPath, ['--import', 'tsx', join(temp, 'check.mjs')], {
      cwd: root,
      encoding: 'utf8',
      timeout: 30000,
    })
    assert.equal(run.status, 0, run.error?.message ?? run.stderr)
    const [auto, serial] = JSON.parse(run.stdout)
    assert.equal(auto.decision.origin.width[0], 'project')
    if (auto.decision.available >= 2) {
      assert.ok(auto.decision.actual >= 2, JSON.stringify(auto.decision))
      assert.equal(auto.decision.activeSlots, auto.decision.actual)
      assert.equal(auto.execution.selected, 'resident')
    }
    assert.equal(serial.decision.origin.width[0], 'request')
    assert.equal(serial.decision.actual, 0)
    assert.equal(serial.execution.selected, 'serial')
    assert.equal(auto.execution.lastPublished, serial.execution.lastPublished)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('wilderness guide CPU examples run with public imports and unchanged documentation', () => {
  const md = read(join(root, 'docs/guides/rendering/wilderness.ko.md'))
  const snippets = [...md.matchAll(/^node --import tsx --input-type=module <<'JS'\n([\s\S]*?)^JS$/gm)]
  assert.equal(snippets.length, 2)
  for (const [, input] of snippets) {
    const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module'], {
      cwd: root,
      encoding: 'utf8',
      input,
    })
    assert.equal(run.status, 0, run.stderr)
    assert.ok(run.stdout.trim())
  }
})
