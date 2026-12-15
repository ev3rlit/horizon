// The two engines see identical absolute cameras. Always render at the
// gate resolution, even if the world normally previews at a lower scale.
// Everything below is local, including the pinned pre-change tree.
import { execFileSync } from 'node:child_process'
import { readFile, mkdir, mkdtemp, symlink, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserTest } from '../../tests/browser.mjs'
import { fingerprint, sha, json } from '../sequence/store.mjs'
import { reviewPose, fieldNotes } from './highlands.mjs'
import { base, root, width, height, samples, path, collections, key, highlands } from './plan.mjs'

process.env.NATIVE_GPU = '1'
const images = join(root, 'images')
await mkdir(images, { recursive: true })
const engine = await fingerprint()
const records = []
for (const group of collections) {
  const raw = await readFile('worlds/' + group.file + '.json', 'utf8')
  const doc = JSON.parse(raw)
  for (const id of group.views) {
    const shot = reviewPose(doc, id)
    assert.ok(shot?.eye && shot?.target)
    records.push({
      key: key(group, id),
      file: group.file,
      place: group.name,
      note: highlands ? fieldNotes[key(group, id)] : undefined,
      shot,
      worldSHA256: sha(raw),
      images: {},
    })
  }
}
const devices = {}
// The Apple GPU occasionally resolves a handful of edge samples
// differently with MSAA. Establish an exact repeat *independently* for
// each control, without access to the other engine's image or its hash.
async function repeatControl(draw) {
  const hashes = []
  for (let i = 0; i < 6; i++) {
    const frame = await draw()
    const digest = sha(Buffer.from(frame.png, 'base64'))
    hashes.push(digest)
    if (i > 0 && digest === hashes[i - 1]) return { ...frame, hashes }
  }
  throw Error('같은 카메라에서 연속으로 일치하는 PNG를 얻지 못했습니다. ' + hashes.join(', '))
}

async function raster(work, before) {
  await browserTest(
    async (browser, url) => {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (entry) => {
        if (entry.type() === 'error' || /GPUValidationError|GL_INVALID|shader error/i.test(entry.text()))
          errors.push(entry.text().slice(0, 512))
      })
      await page.goto(url + '/tests/bench.html')
      const device = await page.evaluate(async (before) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime, evaluate, fps } = await import('/src/engine/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const canvas = document.querySelector('canvas')
        const renderer = await ThreeRenderer.create(canvas)
        renderer.resize(innerWidth, innerHeight)
        const run = new Runtime(renderer, generate)
        const available = before ? undefined : (await import('/src/three/scan-pack.ts')).hasScans
        window.loadDoc = async (raw) => {
          const w = JSON.parse(raw)
          w.render.resolution = 1
          await run.load(JSON.stringify(w), true)
          await renderer.submitted()
          return available?.(run.world) ?? false
        }
        const thumb = document.createElement('canvas')
        thumb.width = 336
        thumb.height = 140
        const preview = thumb.getContext('2d')
        window.still = async (shot, mode) => {
          const w = run.world
          const gap = shot.eye[1] - run.terrain.bed(shot.eye[0], shot.eye[2])
          if (gap <= 0) throw Error('시점이 지표 아래에 있습니다. ' + shot.id)
          const environment = structuredClone(w.environment)
          if (['direct', 'sky', 'bounce'].includes(mode)) {
            environment.lighting ??= { direct: 1, sky: 1, bounce: 1 }
            environment.lighting[mode] = 0
          }
          if (mode === 'side') environment.azimuth = (environment.azimuth + 180) % 360
          const frame = evaluate({ ...w, environment }, shot.frame / fps, shot)
          run.draw(frame)
          await renderer.submitted()
          run.draw(frame)
          if (canvas.width !== innerWidth || canvas.height !== innerHeight)
            throw Error('출력 크기가 다릅니다.')
          const png = canvas.toDataURL('image/png').split(',')[1]
          let tile
          if (mode === 'live') {
            preview.drawImage(canvas, 0, 0, thumb.width, thumb.height)
            tile = thumb.toDataURL('image/jpeg', 0.9).split(',')[1]
          }
          return { png, tile, stats: renderer.stats, gap, environment, exposure: w.render.exposure }
        }
        window.disposeScene = () => run.dispose()
        return renderer.device
      }, before)
      assert.ok(!device.software && device.api === 'WebGPU')
      devices[before ? 'before' : 'live'] = { ...device, browser: browser.version() }
      for (const group of collections) {
        const raw = await readFile(join(work, 'worlds', group.file + '.json'), 'utf8')
        const rows = records.filter((r) => r.file === group.file)
        // For the matched pair, both engines consume the same authored
        // camera, atmosphere, terrain, rock fields and exposure. Remove
        // all scan extensions, use default light powers on the new path.
        const shared = JSON.parse(await readFile('worlds/' + group.file + '.json', 'utf8'))
        delete shared.environment.lighting
        if (shared.terrain.elevation?.piedmont) delete shared.terrain.elevation.piedmont.scarps
        if (shared.render.passes) delete shared.render.passes.scans
        if (highlands) {
          delete shared.terrain.ledges
          if (before) {
            const old = JSON.parse(raw)
            const original = structuredClone(shared)
            const marks = original.bookmarks ?? []
            assert.deepEqual(marks.slice(0, old.bookmarks?.length ?? 0), old.bookmarks ?? [])
            if (old.bookmarks) original.bookmarks = old.bookmarks
            else delete original.bookmarks
            assert.deepEqual(original, old, '기존 카메라와 지형 또는 노출이 달라졌습니다. ' + group.file)
          }
        }
        const passes = highlands
          ? before
            ? ['before']
            : ['live', 'ground', 'plain', 'relit']
          : before
            ? ['before', 'legacy']
            : ['live', 'plain', 'relit']
        for (const pass of passes) {
          const controlled = pass === 'legacy' || pass === 'relit'
          const doc = controlled ? structuredClone(shared) : JSON.parse(raw)
          if (pass === 'plain' || pass === 'relit')
            doc.render.passes = { ...doc.render.passes, scans: false }
          if (pass === 'ground') delete doc.terrain.ledges
          if (highlands && pass === 'relit') doc.environment.lighting = { direct: 1, sky: 1, bounce: 1 }
          const scanned = await page.evaluate((raw) => window.loadDoc(raw), JSON.stringify(doc))
          if (pass === 'live' && !scanned)
            throw Error(
              '검토에 필요한 사막 또는 산악 자료가 없습니다. assets:megascans와 assets:highlands 설치 상태를 확인하세요.',
            )
          assert.equal(scanned, pass === 'live' || pass === 'ground')
          for (const mode of pass === 'live' ? ['live', 'direct', 'sky', 'bounce', 'side'] : [pass]) {
            for (const row of rows) {
              const draw = () =>
                page.evaluate(([shot, mode]) => window.still(shot, mode), [row.shot, mode])
              const control = highlands && (pass === 'before' || pass === 'plain')
              const { png, tile, hashes, ...props } = control ? await repeatControl(draw) : await draw()
              if (control) (row.repeats ??= {})[pass] = hashes
              const file = row.key + '-' + mode + '.png'
              const bytes = Buffer.from(png, 'base64')
              if (highlands && pass === 'plain') {
                // An absent library must exactly reproduce the old scene
                // at every reference viewpoint, not an approximation.
                const legacy = row.images.before
                assert.deepEqual(props.environment, legacy.environment)
                assert.equal(props.gap, legacy.gap)
                assert.equal(props.exposure, legacy.exposure)
                assert.equal(sha(bytes), legacy.sha256, row.key + ' · scan-off PNG')
                row.plainSHA256 = sha(bytes)
                continue
              }
              await writeFile(join(images, file), bytes)
              if (tile) await writeFile(join(images, row.key + '.jpg'), Buffer.from(tile, 'base64'))
              if (pass === 'before') row.baselineSHA256 = sha(raw)
              if (pass === 'legacy') row.controlSHA256 = sha(JSON.stringify(shared))
              if (pass === 'relit' && highlands) {
                const { lighting, ...env } = props.environment
                assert.deepEqual(env, row.images.before.environment)
                assert.deepEqual(lighting, { direct: 1, sky: 1, bounce: 1 })
                assert.equal(props.gap, row.images.before.gap)
                assert.equal(props.exposure, row.images.before.exposure)
                assert.equal(row.plainSHA256, row.images.before.sha256)
              } else if (pass === 'relit') {
                assert.equal(row.controlSHA256, sha(JSON.stringify(shared)))
                assert.deepEqual(props.environment, row.images.legacy.environment)
                assert.equal(props.exposure, row.images.legacy.exposure)
                assert.equal(props.gap, row.images.legacy.gap)
              }
              row.images[mode] = { file, sha256: sha(bytes), ...props }
              assert.deepEqual(errors, [])
            }
            console.log(group.name, mode, rows.length)
          }
        }
      }
      await page.evaluate(() => window.disposeScene())
      await page.close()
      assert.deepEqual(errors, [])
    },
    [],
    work,
  )
}
const temp = await mkdtemp(join(tmpdir(), 'astra-light-'))
try {
  // The revision is fixed, never a document-provided ref, path or command.
  const bundle = join(temp, 'source.tar')
  execFileSync('git', [
    'archive',
    '--format=tar',
    '--output=' + bundle,
    base,
    'src',
    'assets',
    'worlds',
    'docs/references',
    'tests/bench.html',
    'index.html',
    'player.html',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
  ])
  execFileSync('tar', ['-xf', bundle, '-C', temp])
  await symlink(resolve('node_modules'), join(temp, 'node_modules'), 'dir')
  await raster(temp, true)
} finally {
  await rm(temp, { recursive: true, force: true })
}
await raster(process.cwd(), false)
assert.equal(devices.before.name, devices.live.name)
if (path)
  for (const group of collections) {
    if (!group.trace.length) continue
    const world = 'worlds/' + group.file + '.json'
    execFileSync(
      process.execPath,
      [
        'scripts/trace.mjs',
        '--world=' + world,
        ...(highlands ? ['--prefix=' + group.file.slice(0, 2) + '-'] : []),
        '--view=' + group.trace.join(','),
        '--width=' + width,
        '--height=' + height,
        '--samples=' + samples,
        '--out=' + images,
      ],
      { stdio: 'inherit' },
    )
    for (const id of group.trace) {
      const row = records.find((r) => r.key === key(group, id))
      const stem = highlands ? key(group, id) : id
      const file = stem + '-path.png'
      const data = JSON.parse(await readFile(join(images, stem + '-path.json'), 'utf8'))
      assert.deepEqual(data.shot, row.shot)
      assert.equal(data.worldSHA256, row.worldSHA256)
      assert.ok(data.scans)
      assert.equal(data.gpu, devices.live.name)
      row.images.path = { file, sha256: data.pngSHA256, stats: data }
    }
  }
assert.equal(engine, await fingerprint(), '촬영 도중 엔진이나 에셋이 변경되었습니다.')
await writeFile(
  join(root, 'captures.json'),
  json({ base, engine, width, height, samples: path ? samples : 0, devices, records }),
)
