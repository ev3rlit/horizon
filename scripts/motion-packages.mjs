import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { verifyCases } from './motion-acceptance.mjs'
import { build } from 'esbuild'

const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const engine = json('package.json')
const names = json('tsconfig.motion.json').include.map((path) => path.split('/')[1])
const docs = 'docs/features/motion-deformation'
const workspace = mkdtempSync(join(tmpdir(), 'everlight-motion-'))
const temp = join(workspace, 'all')
const modules = join(temp, 'node_modules')
const installed = (id) => join(modules, id)
const copy = (src, dest) => cpSync(src, dest, { recursive: true })
try {
  mkdirSync(modules, { recursive: true })
  for (const id of [...Object.keys(engine.dependencies), '@types/three', '@types/node']) {
    const dir = installed(id)
    mkdirSync(join(dir, '..'), { recursive: true })
    symlinkSync(resolve('node_modules', id), dir, 'dir')
  }
  const core = installed(engine.name)
  mkdirSync(core)
  copy('package.json', join(core, 'package.json'))
  copy('dist/core', join(core, 'dist/core'))
  const ids = []
  const peers = new Map()
  for (const name of names) {
    const root = 'packages/' + name
    const pkg = json(root + '/package.json')
    const dir = installed(pkg.name)
    ids.push(pkg.name)
    peers.set(
      pkg.name,
      Object.keys(pkg.peerDependencies).filter(
        (id) => id !== engine.name && !Object.hasOwn(engine.dependencies, id),
      ),
    )
    mkdirSync(dir, { recursive: true })
    const src = 'dist/motion/' + name + '/src'
    for (const path of readdirSync(src, { recursive: true }).filter(
      (x) => x.endsWith('.js') || x.endsWith('.d.ts'),
    )) {
      const data = readFileSync(join(src, path), 'utf8')
      // A subpath is owned by the same peer as its root, including type-only imports.
      for (const [, id] of data.matchAll(
        /(?:from\s*|import\s*(?:\(\s*)?)['"](@everlight\/[\w-]+|everlight-engine)(?:\/[^'"]+)?['"]/g,
      ))
        assert.ok(
          id === pkg.name || Object.hasOwn(pkg.peerDependencies, id),
          pkg.name + ' missing peer ' + id,
        )
    }
    copy(src, root + '/dist')
    copy(src, join(dir, 'dist'))
    copy(root + '/package.json', join(dir, 'package.json'))
  }
  function closure(id, stack = []) {
    assert(!stack.includes(id), 'motion cycle ' + [...stack, id].join(' -> '))
    assert(peers.has(id), 'unknown peer ' + id)
    return new Set([id, ...peers.get(id).flatMap((dep) => [...closure(dep, [...stack, id])])])
  }
  assert.equal(new Set(ids).size, 28)
  const graph = Object.fromEntries(ids.map((id) => [id, [...closure(id)].sort()]))
  // Separate siblings prevent Node's ancestor lookup from masking a missing peer.
  const consumers = []
  for (const [i, id] of ids.entries()) {
    const role = join(workspace, 'role-' + i)
    const local = join(role, 'node_modules')
    mkdirSync(local, { recursive: true })
    symlinkSync(core, join(local, engine.name), 'dir')
    for (const dep of graph[id])
      for (const name of Object.keys(json(join(installed(dep), 'package.json')).peerDependencies)) {
        if (Object.hasOwn(engine.dependencies, name) && !readdirSync(local).includes(name))
          symlinkSync(installed(name), join(local, name), 'dir')
      }
    for (const dep of graph[id]) copy(installed(dep), join(local, dep))
    const file = join(role, 'consumer.mts')
    const published = json(join(local, id, 'package.json')).exports
    const imports = Object.keys(published)
      .filter((key) => key !== '.')
      .map((key, i) => 'export * as path' + i + ' from ' + JSON.stringify(id + key.slice(1)))
    writeFileSync(file, ['export * from ' + JSON.stringify(id), ...imports, ''].join('\n'))
    consumers.push(file)
  }
  writeFileSync('dist/motion/install.json', JSON.stringify(graph, null, 2) + '\n')
  const smoke = join(temp, 'consumer.mts')
  const exercise = join(temp, 'reed.mts')
  // Typecheck and run both modeling examples against installed package exports.
  for (const name of ['span', 'hose', 'sleeve']) {
    const example = readFileSync('examples/procedural-morphing/' + name + '.ts', 'utf8')
    writeFileSync(
      join(temp, name + '.mts'),
      example.replace(/from '\.\/(span|hose)'/g, "from './$1.mjs'"),
    )
  }
  // Run the same field, custom query and session checks with package exports only.
  const morphTest = join(temp, 'motion-procedural.test.mts')
  const fixture = 'docs/features/procedural-morphing/span.source.json'
  copy(fixture, join(temp, fixture))
  writeFileSync(
    morphTest,
    readFileSync('tests/motion-procedural.test.ts', 'utf8').replace(
      /\.\.\/examples\/procedural-morphing\/(span|hose|sleeve)\.ts/g,
      './$1.mjs',
    ),
  )
  copy('examples/motion/reed.ts', exercise)
  const prediction =
    "import { predict } from '@everlight/trajectory/predict'\nexport const at = (s: number) => predict([0, 0, 0], [0, 1, 0], s, [0, -9.80665, 0])\n"
  writeFileSync(smoke, ids.map((id) => 'import ' + JSON.stringify(id)).join('\n') + '\n' + prediction)
  // Check the published subpath without workspace aliases or a preloaded engine.
  const { metafile } = await build({
    absWorkingDir: temp,
    stdin: { contents: prediction, resolveDir: temp, loader: 'ts' },
    write: false,
    bundle: true,
    platform: 'browser',
    target: 'es2021',
    format: 'esm',
    metafile: true,
  })
  const imported = Object.keys(metafile.inputs).filter((file) => file !== '<stdin>')
  assert.ok(
    imported.length > 0 &&
      imported.every(
        (file) =>
          file.startsWith('node_modules/@everlight/trajectory/dist/') && !file.endsWith('/index.js'),
      ),
    imported.join('\n'),
  )
  const types = spawnSync(
    resolve('node_modules/.bin/tsc'),
    [
      '--ignoreConfig',
      '--target',
      'es2023',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      '--strict',
      '--types',
      'node',
      '--skipLibCheck',
      'false',
      smoke,
      exercise,
      morphTest,
      ...consumers,
    ],
    { cwd: temp, encoding: 'utf8' },
  )
  if (types.status !== 0) throw Error(types.stdout + types.stderr)
  const checks = spawnSync(process.execPath, ['--test', 'motion-procedural.test.mjs'], {
    cwd: temp,
    encoding: 'utf8',
  })
  if (checks.status !== 0) throw Error(checks.stdout + checks.stderr)
  process.stdout.write(checks.stdout)
  for (const file of consumers) {
    const surface = await import(pathToFileURL(file.replace(/\.mts$/, '.mjs')))
    assert.ok(Object.keys(surface).length, file)
  }
  const entry = join(temp, 'consumer.mjs')
  writeFileSync(entry, 'export const load=id=>import(id)\n')
  const { load } = await import(pathToFileURL(entry))
  for (const id of ids) assert.ok(Object.keys(await load(id)).length, id)
  const { predict } = await load('@everlight/trajectory/predict')
  assert.equal(predict, (await load('@everlight/trajectory')).trajectory.predict)
  assert.deepEqual(predict([0, 0, 0], [0, 2, 0], 1, [0, -3, 0]), [0, 0.5, 0])
  const { garden, reedRecipe } = await import(pathToFileURL(join(temp, 'reed.mjs')))
  const { declarationReader } = await load('everlight-engine/authoring')
  const { compileAnimationSource } = await load('everlight-engine/animation')
  const { geometry } = await load('everlight-engine/geometry')
  const { stringify } = await load('yaml')
  const source = json('docs/features/character-animation/reed.source.json')
  const reader = declarationReader((data) => compileAnimationSource(data, garden))
  const value = (r) => {
    if (!r.ok) throw Error(JSON.stringify(r.error))
    return r.value
  }
  const { morph } = await load('@everlight/deformation')
  const sample = await import(pathToFileURL(join(temp, 'hose.mjs')))
  const saved = json(fixture)
  assert.deepEqual(sample.hoseSource(), saved)
  const plan = value(morph.compile(saved))
  for (const axis of [0, 2]) {
    const demo = sample.hose(axis, 8)
    const output = demo.frame(0.4, 0.9)
    assert.ok(Math.abs(output.positions.at(-1)[axis] - demo.surface.positions.at(-1)[axis] - 0.4) < 1e-9)
    assert.equal(plan.source.id, demo.plan.source.id)
    demo.session.dispose()
  }
  const plant = geometry.create({ key: 'stem', revision: 7, positions: [[1, 0, 0]] })
  for (const linked of [
    reader.json(JSON.stringify(source)),
    reader.yaml(stringify(source)),
    compileAnimationSource({ ...source, ...reedRecipe() }, garden),
  ]) {
    const bound = value(value(linked).bind({ plant: { revision: 7, value: plant } }))
    const [x, y, z] = value(bound.evaluate({ angle: 90 })).values.stem.positions[0]
    assert(Math.hypot(x - 0.5, y - 0.5, z) < 1e-10)
    assert.equal(bound.evaluate({ angle: 100 }).ok, false)
  }
  const catalog = json('dist/core/api.json')
  const api = new Map(catalog.functions.flatMap((f) => [f.id, ...f.aliases].map((id) => [id, f])))
  for (const name of [
    'morph.offset',
    'morph.sites',
    'morph.bridge',
    'morph.compile',
    'morph.capture',
    'deform.mapVertices',
    'deform.bindBridge',
  ])
    assert.ok(api.has('@everlight/deformation#' + name), name)
  const rows = []
  for (const file of readdirSync(docs)
    .filter((x) => /^api-\d+.ko.md$/.test(x))
    .sort()) {
    let group, id
    for (const line of readFileSync(join(docs, file), 'utf8').split('\n')) {
      if (line.startsWith('## ')) group = Number.parseInt(line.slice(3))
      if (line.startsWith('`') && line.includes('패키지 계약')) id = line.split('`')[1]
      const m = line.match(/^\| (\d+) \| `([\w.]+)/)
      if (!m) continue
      const name = m[2]
      let member = name.replace(/^signal\./, 'waveform.')
      let owner = id
      if (group === 26 && name === 'trajectory.predict') owner = '@everlight/trajectory'
      if (group === 36 && name === 'clip.compress') owner = '@everlight/motion'
      if (group === 36 && name === 'deform.bounds') {
        owner = '@everlight/deformation'
      }
      if (group === 36 && name === 'skin.reduceInfluences') {
        owner = '@everlight/skinning'
      }
      if (group === 36 && name === 'skeleton.reduce') {
        owner = '@everlight/articulation'
      }
      const exports = await load(owner)
      const hit = typeof member.split('.').reduce((obj, k) => obj?.[k], exports) === 'function'
      const suites =
        group <= 5 || (group >= 7 && group <= 10)
          ? ['rig']
          : group === 6 || (group >= 17 && group <= 20)
            ? ['shape']
            : group === 15 || group === 24
              ? ['transfer']
              : group === 21 || group === 31
                ? ['material']
                : group === 33 || group === 34
                  ? ['appearance']
                  : group === 35
                    ? ['edit']
                    : group >= 36
                      ? ['runtime']
                      : group >= 25 && group <= 28
                        ? ['travel', 'composition']
                        : ['composition']
      const reference = api.get(owner + '#' + member)
      assert.ok(reference?.signatures.length, 'Missing API signature for ' + name)
      rows.push({
        line: Number(m[1]),
        condition: line.split('|').at(-2).trim(),
        file,
        group,
        name,
        owner,
        member,
        hit,
        canonical: reference.id,
        signatures: reference.signatures,
        summary: reference.summary,
        source: reference.source,
        domainTests: suites.map((s) => 'tests/motion-' + s + '.test.ts'),
      })
    }
  }
  assert.equal(rows.length, 628)
  writeFileSync('dist/motion/exports.json', JSON.stringify(rows, null, 2) + '\n')
  const missing = rows.filter((r) => !r.hit)
  console.log(
    'Motion consumer • ' +
      ids.length +
      ' isolated installs, ' +
      (rows.length - missing.length) +
      '/' +
      rows.length +
      ' callable paths. This checks names, not semantics.',
  )
  assert.deepEqual(missing, [])
  verifyCases(temp, rows)
} finally {
  rmSync(workspace, { recursive: true, force: true })
}
