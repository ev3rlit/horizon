import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'))
const tarball = resolve('artifacts', name + '-' + version + '.tgz')
const root = await mkdtemp(join(tmpdir(), 'astra-consumer-'))
try {
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module' }))
  const npm = (...args) =>
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, encoding: 'utf8' })
  npm('install', '--ignore-scripts', '--no-audit', '--no-fund', tarball)
  const tree = JSON.parse(npm('ls', '--json', '--all'))
  assert.deepEqual(Object.keys(tree.dependencies), [name])
  assert.deepEqual(Object.keys(tree.dependencies[name].dependencies).sort(), ['jsonc-parser', 'zod'])
  const guide = await readFile('docs/core.ko.md', 'utf8')
  const sample = guide.split('```js\n')[1].split('```')[0]
  await writeFile(join(root, 'survey.mjs'), sample)
  const run = (script) => execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8' })
  // Every example shipped in the isolated package must be usable without
  // renderer or repository-only authoring tools.
  assert.deepEqual((await readdir(join(root, 'node_modules', name, 'examples'))).sort(), [
    'check-world.mjs',
    'cloud-light.mjs',
    'compile.mjs',
    'headless.mjs',
  ])
  await writeFile(
    join(root, 'start.mjs'),
    `
    import assert from 'node:assert/strict'
    import { readFile } from 'node:fs/promises'
    import { Runtime } from 'astra-engine/core'
    import { compileExample } from './node_modules/astra-engine/examples/compile.mjs'
    const path = import.meta.resolve('astra-engine/worlds/03-krossa.json')
    const source = await readFile(new URL(path),'utf8')
    const frames = []
    const host = {
      resize() {}, dispose() {},
      prepare() { return { draw: f => frames.push(f), dispose() {} } }
    }
    const engine = new Runtime(host,compileExample)
    await engine.load(source,{bookmark:'braids'})
    assert.equal(frames.length,1)
    assert.equal(frames[0].t,20)
    assert.deepEqual(frames[0].pose,engine.manual.pose())
    await engine.dispose()
  `,
  )
  run('start.mjs')
  const output = run('survey.mjs')
  assert.match(output, /Boreal Reach/)
  assert.match(output, /294912 3351/)
  const relief = guide.split('```js\n')[2].split('```')[0]
  await writeFile(join(root, 'relief.mjs'), relief)
  assert.match(run('relief.mjs'), /Landmannalaugar 721 3\.920/)
  const line = guide.split('```js\n')[3].split('```')[0]
  await writeFile(join(root, 'line.mjs'), line)
  assert.deepEqual(JSON.parse(run('line.mjs')).terrain.elevation.detailLine, {
    from: [-52, 62],
    to: [1011, -260],
    radius: 256,
  })
  const wide = guide.split('```js\n')[4].split('```')[0]
  await writeFile(join(root, 'wide.mjs'), wide)
  assert.match(run('wide.mjs'), /추가 정점 38512/)
  const stairs = guide
    .split('```js\n')
    .slice(5, 7)
    .map((part) => part.split('```')[0])
    .join('\n')
  await writeFile(
    join(root, 'walk.mjs'),
    stairs +
      `
    import assert from 'node:assert/strict'
    const roundTrip=parseWorld(saved)
    assert.equal(roundTrip.camera.length,61)
    assert.equal(roundTrip.camera.at(-1).at,60)
    assert.deepEqual(roundTrip.camera.at(-1).eye,to.eye)
    assert.equal(survey(roundTrip,terrain).submerged,null)
    assert.ok(Math.abs(guide.nearest(pose.eye[0],pose.eye[2]).station-189)<0.001)
    assert.deepEqual(pose.eye,back.eye)
    assert.notDeepEqual(pose.target,back.target)
  `,
  )
  run('walk.mjs')
  const both = run('node_modules/astra-engine/examples/headless.mjs')
  assert.match(both, /Boreal Reach/)
  assert.match(both, /Solace Basin/)
  assert.match(both, /Krossá Highlands/)
  assert.match(both, /Stokksnes/)
  assert.match(both, /Landmannalaugar/)
  assert.match(both, /스카이/)
  assert.match(both, /와디럼/)
  assert.match(both, /Namib Sand Sea/)
  assert.match(both, /블랙마운틴/)
  const sky = run('node_modules/astra-engine/examples/cloud-light.mjs')
  assert.match(sky, /Krossá Highlands/)
  assert.match(sky, /0\.815.*0\.993.*0\.703/)
  assert.match(sky, /102.*19.*0\.818.*0\.463.*0\.232/)
  const check = (...args) =>
    spawnSync(process.execPath, ['node_modules/astra-engine/examples/check-world.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  const boreal = 'node_modules/astra-engine/worlds/01-boreal.json'
  const good = check(boreal, '--frame=216', '--json')
  assert.equal(good.status, 0, good.stderr)
  const survey = JSON.parse(good.stdout)
  assert.equal(survey.seconds, 9)
  assert.deepEqual(survey.pose.eye, [-361, 265, 1160])
  assert.equal(survey.sections, 3351)
  assert.equal(survey.triangles, 294912)
  assert.equal(survey.path.submerged, null)
  assert.equal(survey.path.noDirection, null)
  assert.equal(survey.path.outside, null)
  const terrainOnly = check('node_modules/astra-engine/worlds/03-krossa.json', '--frame=192', '--json')
  assert.equal(terrainOnly.status, 0, terrainOnly.stderr)
  const scenery = JSON.parse(terrainOnly.stdout)
  assert.ok(scenery.plants > 0 && scenery.rocks > 0 && scenery.path.minimum.meters > 0)
  for (const id of ['04-stokksnes', '05-landmannalaugar']) {
    const trial = check('node_modules/astra-engine/worlds/' + id + '.json', '--frame=156', '--json')
    assert.equal(trial.status, 0, trial.stderr)
    const { path, rocks } = JSON.parse(trial.stdout)
    assert.ok(rocks > 0 && path.minimum.meters > 3)
    assert.equal(path.submerged, null)
  }
  for (const id of ['06-skye', '07-wadi-rum']) {
    const trial = check('node_modules/astra-engine/worlds/' + id + '.json', '--frame=408', '--json')
    assert.equal(trial.status, 0, trial.stderr)
    const { path, rocks, plants } = JSON.parse(trial.stdout)
    assert.ok(rocks > 0 && plants > 0 && path.minimum.meters > 1.7)
    assert.equal(path.submerged, null)
    assert.equal(path.outside, null)
  }
  const namib = check('node_modules/astra-engine/worlds/08-namib.json', '--frame=720', '--json')
  assert.equal(namib.status, 0, namib.stderr)
  const sea = JSON.parse(namib.stdout)
  assert.ok(sea.plants > 0 && sea.surroundTriangles > 0 && sea.path.minimum.meters > 3)
  assert.equal(sea.path.outside, null)
  const black = check('node_modules/astra-engine/worlds/09-black-mountains.json', '--frame=0', '--json')
  assert.equal(black.status, 0, black.stderr)
  const mountain = JSON.parse(black.stdout)
  assert.ok(mountain.rocks > 0 && mountain.surroundTriangles > 0 && mountain.path.minimum.meters > 3)
  assert.equal(mountain.path.outside, null)
  const range = check(boreal, '--frame=900000')
  assert.equal(range.status, 1)
  assert.match(range.stderr, /프레임 번호/)
  await writeFile(join(root, '잘못된 월드.json'), '{\n  "version": 2\n}')
  const bad = check('잘못된 월드.json')
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /2행 .*열 · version/)
  console.log(
    'PASS isolated ESM consumer and headless runtime with only schema and JSON diagnostics dependencies',
  )
} finally {
  await rm(root, { recursive: true, force: true })
}
