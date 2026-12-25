import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { parseWorld, fps, cameraAt } from 'everlight-engine/core'
import { fingerprint, sha, number } from '../sequence/store.mjs'
import { places } from '../rail/notes.mjs'
import { addView, signature } from './image.mjs'

const read = (path) => readFile(path, 'utf8')
const load = (path) => read(path).then(JSON.parse)
const source = (bytes) => 'data:image/jpeg;base64,' + bytes.toString('base64')
const region = { krossa: 'Krossá', stokksnes: 'Stokksnes', landmannalaugar: 'Landmannalaugar' }

function thumbnail(bytes) {
  return execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-i',
      'pipe:0',
      '-vf',
      'scale=960:400:flags=lanczos:out_color_matrix=bt601:in_range=pc:out_range=pc,format=yuvj444p',
      '-q:v',
      '2',
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    { input: bytes, maxBuffer: 2 * 1024 * 1024 },
  )
}

export async function prepare(extended) {
  const dir = process.env.LOCATIONS ?? 'artifacts/locations'
  const { version } = await load('package.json')
  const { photos, groups } = await load('docs/references/terrain.json')
  const { entries } = await load(join(dir, 'results.json'))
  const engine = await fingerprint()
  const worlds = [],
    views = []
  assert.equal(entries.length, 3)
  assert.equal(photos.length, 156)
  const notices = (
    await Promise.all(
      ['examples/studio/worlds/relief/NOTICE.txt', 'examples/studio/assets/tundra/NOTICE.txt'].map(read),
    )
  ).join('\n')
  for (const entry of photos) {
    assert.match(entry.serial, /^[a-z]+-\d\d$/)
    assert.match(entry.file, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
    assert.match(entry.licenseURL, /^https:\/\/creativecommons\.org\/licenses\/by(-sa)?\//)
    const bytes = await readFile('examples/studio/assets/references/' + entry.serial + '.jpg')
    assert.equal(sha(bytes), entry.sha256)
    entry.image = source(bytes)
  }
  function add(world, info, bytes, size) {
    const data = PNG.sync.read(bytes)
    assert.deepEqual([data.width, data.height], size)
    const scene = worlds[world]
    const name = region[scene.terrain.elevation.id]
    assert.ok(name)
    const record = { world, region: name, ...info }
    assert.deepEqual(
      parseWorld(JSON.stringify(addView(scene, record, 'lava-01'))).bookmarks[0].eye,
      info.pose.eye,
    )
    const photo = thumbnail(bytes)
    views.push({
      ...record,
      size,
      png: sha(bytes),
      jpeg: sha(photo),
      lab: signature(data),
      image: source(photo),
    })
  }
  for (const entry of entries) {
    const scene = parseWorld(entry.text)
    const world = worlds.push(scene) - 1
    for (const { id, label, frame, pose, png } of entry.shots) {
      const mark = scene.bookmarks.find((m) => m.id === id)
      assert.equal(mark.frame, frame)
      assert.deepEqual(mark.eye, pose.eye)
      assert.equal(mark.fov, pose.fov)
      assert.match(png.name, /^\d\d-\d\d\.png$/)
      const bytes = await readFile(join(dir, png.name))
      assert.equal(sha(bytes), png.sha256)
      // Use the original target, before the free-camera normalisation.
      add(
        world,
        {
          type: 'vista',
          key: 'v' + png.name.slice(0, -4),
          label,
          frame,
          pose: { eye: mark.eye, target: mark.target, fov: mark.fov },
        },
        bytes,
        [1440, 600],
      )
    }
    console.log('Vista', scene.name, entry.shots.length)
  }
  async function track(folder, origin, type, step, count, label) {
    const stats = await load(join(folder, 'results.json'))
    const bytes = await readFile(join(folder, 'world.json'))
    assert.equal(stats.engine, engine)
    assert.equal(stats.world, sha(bytes))
    assert.equal(stats.world, sha(await readFile(origin)))
    const s = stats.settings
    assert.deepEqual(
      [s.width, s.height, s.fps, s.start, s.end, s.stride, stats.count],
      [1152, 480, fps, 0, (count - 1) * step + 1, step, count],
    )
    const scene = parseWorld(bytes.toString('utf8'))
    const world = worlds.push(scene) - 1
    const hash = createHash('sha256')
    for (let n = 0; n < count; n++) {
      const frame = n * step
      const image = await readFile(join(folder, 'frames', number(frame) + '.png'))
      hash.update(sha(image))
      const key = type[0] + String(world + 1).padStart(2, '0') + '-' + String(n + 1).padStart(2, '0')
      add(
        world,
        {
          type,
          key,
          frame,
          label: label + ' · ' + frame / fps + '초',
          pose: cameraAt(scene.camera, frame / fps),
        },
        image,
        [1152, 480],
      )
    }
    assert.equal(stats.sequenceHash, hash.digest('hex'))
    console.log('Track', scene.name, count)
  }
  if (extended) {
    for (const [key, { label }] of Object.entries(places)) {
      await track(
        join(process.env.RAIL_PILOTS ?? 'artifacts/rail-pilot', key),
        join(process.env.RAIL ?? 'artifacts/rail', key + '.json'),
        'walk',
        96,
        3,
        label,
      )
    }
    await track(
      join(process.env.PILOTS ?? 'artifacts/pilots', 'detail-actual'),
      'docs/references/worlds/crossing-detail.json',
      'flight',
      48,
      61,
      '설산 횡단',
    )
  }
  assert.equal(new Set(views.map((v) => v.key)).size, views.length)
  return { version, engine, extended, views, worlds, photos, groups, notices }
}
