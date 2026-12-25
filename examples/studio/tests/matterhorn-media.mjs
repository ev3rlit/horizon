// Decode the exported movies, independently of the renderer and the encoder's
// exit status. Run after both --motion and --film.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { cameraAt, fps } from 'everlight-engine/core'
import { cuts, take } from '../scripts/matterhorn-camera.mjs'

const root = 'artifacts/matterhorn/webgpu/'
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
const world = await read('examples/studio/worlds/09-matterhorn.json')
const seconds = world.camera.at(-1).at
const count = fps * seconds
const results = {}

for (const mode of ['motion', 'film']) {
  const dir = root + mode + '/'
  const film = mode === 'film'
  const report = await read(dir + 'settings.json')
  assert.deepEqual(await read(dir + 'D-full-low.json'), world, 'Recapture ' + mode)
  assert.equal(report.device.api, 'WebGPU')
  for (const label of film ? ['D-full-low'] : ['A', 'D', 'D-full-low']) {
    const name = film ? 'Matterhorn' : label
    const path = dir + name + '.mp4'
    const { samples, fps: rate } = report.results[label]
    assert.equal(rate, fps)
    assert.equal(samples.length, count)
    for (let i = 0; i < count; i++) {
      const pose = film ? take(world, i).pose : undefined
      assert.deepEqual(samples[i].pose, pose ?? cameraAt(world.camera, i / fps))
      if (!film) assert.ok(Math.abs(samples[i].clearance - report.results.A.samples[i].clearance) < 0.01)
    }
    const probe = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,width,height,r_frame_rate,duration,nb_frames,color_space:frame=key_frame',
        '-of',
        'json',
        path,
      ]),
    )
    const [stream] = probe.streams
    assert.equal(probe.streams.length, 1)
    assert.equal(stream.codec_name, 'h264')
    assert.deepEqual([stream.width, stream.height], film ? [1920, 1080] : [1200, 500])
    assert.equal(stream.r_frame_rate, fps + '/1')
    assert.equal(Number(stream.duration), seconds)
    assert.equal(Number(stream.nb_frames), count)
    assert.equal(probe.frames.length, count)
    const keys = probe.frames.flatMap((f, i) => (f.key_frame ? [i] : []))
    const stats = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        path,
        '-vf',
        'signalstats,metadata=mode=print:key=lavfi.signalstats.YDIF:file=-',
        '-f',
        'null',
        '-',
      ],
      { encoding: 'utf8' },
    )
    const changes = Array.from(stats.matchAll(/YDIF=(.*)/g), (m) => Number(m[1]))
    assert.equal(changes.length, count)
    assert.ok(
      changes.slice(1).every((v) => v > 0),
      'Repeated frame in ' + path,
    )
    const peaks = changes
      .map((v, i) => [i, v])
      .slice(1)
      .sort((a, b) => b[1] - a[1])
    if (film) {
      assert.equal(stream.color_space, 'bt709')
      const transitions = peaks
        .slice(0, cuts.length)
        .map(([i]) => i)
        .sort((a, b) => a - b)
      assert.deepEqual(
        transitions,
        cuts.map((t) => t * fps),
      )
      assert.ok(transitions.every((i) => keys.includes(i)))
    }
    const clearance = Math.min(...samples.map((s) => s.clearance))
    assert.ok(clearance > 1.5)
    results[name] = { stream, keys, clearance, peaks: peaks.slice(0, 6), changes }
    console.log(name, count, 'frames, min clearance', clearance.toFixed(3), 'm, keys', keys)
  }
}
await writeFile(root + 'media.json', JSON.stringify(results, null, 2) + '\n')
