/** Independent CPU readback for the reference interval. Device evidence is collected separately. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { capture, verify, outputInputs, type OutputJob } from '@everlight/cinematic-production/node'
import { render, lensDelta } from '@everlight/cinematic-production'
import type { Result } from 'everlight-engine/result'
function value<T>(r: Result<T>) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
async function run(width: number, height: number, frameRange: [number, number]) {
  const destination = mkdtempSync(join(tmpdir(), 'cine-reference-'))
  try {
    const job: OutputJob = {
      schema: 'cinematic.job.1',
      destination,
      scene: 'testScene',
      source: 'stage1',
      view: 'main',
      api: 'cpu-reference',
      revision: '1',
      frameRange,
      width,
      height,
      samples: 4,
      cuts: [0, 240, 1080, 1800],
      auxiliary: true,
    }
    const count = width * height
    const ids = new Uint32Array(count),
      depth = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      ids[i] = i % width < width / 2 ? 1 : 2
      depth[i] = ids[i] * 8
    }
    let audioCalls = 0,
      centerCalls = 0,
      exposureCalls = 0,
      checkpoint = 0
    const output = value(
      await capture(job, {
        inputs: outputInputs({
          source: job.source,
          edit: null,
          plan: job.scene,
          assets: [],
          renderer: readFileSync(import.meta.filename),
        }),
        authorize: () => true,
        warmup: (f) => {
          checkpoint = f
        },
        frame: async (frame) =>
          value(
            await render(job, frame, {
              authorize: () => true,
              sample: (time) => {
                exposureCalls++
                const data = new Float32Array(3 * count)
                const light = (time - 106) / 4
                const lens = lensDelta(frame, [2568, 2616], 4) / 8
                for (let i = 0; i < count; i++) {
                  data[3 * i] = light
                  data[3 * i + 1] = lens
                  data[3 * i + 2] = ids[i] * 0.25
                }
                return data
              },
              center: () => {
                centerCalls++
                return { ids, depth }
              },
              audio: (a, b) => {
                audioCalls++
                const out = new Int16Array((b - a) * 2)
                out[0] = a / 2000
                out[out.length - 1] = -a / 2000
                return out
              },
            }),
          ),
      }),
    )
    value(await verify(output.manifest))
    const frames = frameRange[1] - frameRange[0]
    assert.deepEqual([exposureCalls, centerCalls, audioCalls], [4 * frames, frames, frames])
    const decoded = spawnSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-framerate',
        '24',
        '-start_number',
        String(frameRange[0]),
        '-i',
        join(destination, 'frames/%04d.png'),
        '-pix_fmt',
        'rgb24',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { maxBuffer: 3 * count * frames + 65536 },
    )
    assert.equal(decoded.status, 0, decoded.stderr.toString())
    assert.equal(decoded.stdout.length, 3 * count * frames)
    const srgb = (v: number) =>
      Math.round(255 * (v < 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055))
    for (let frame = frameRange[0]; frame < frameRange[1]; frame++) {
      const path = join(destination, 'frames', String(frame))
      const data = readFileSync(path + '.aux'),
        headerEnd = data.indexOf(10) + 1
      const header = JSON.parse(data.toString('utf8', 0, headerEnd))
      assert.deepEqual([header.width, header.height, header.endian], [width, height, 'little'])
      assert.deepEqual(
        header.channels.map((c: { stride: number }) => c.stride),
        [width * 12, width * 4, width * 4],
      )
      const pcm = readFileSync(path + '.pcm')
      assert.equal(pcm.length, 8000)
      assert.equal(pcm.readInt16LE(), frame)
      assert.equal(pcm.readInt16LE(7998), -frame)
      const red = (frame / 24 - 106) / 4,
        green = 0.5 * Math.sin((Math.PI * (frame - 2568)) / 48) ** 2
      const sR = srgb(red),
        sG = srgb(green),
        sB = [0, srgb(0.25), srgb(0.5)]
      const rgb = decoded.stdout.subarray((frame - frameRange[0]) * count * 3)
      for (let i = 0; i < count; i++) {
        const start = headerEnd + i * 12,
          expected = i % width < width / 2 ? 1 : 2
        if (
          data.readUInt32LE(headerEnd + count * 16 + i * 4) !== expected ||
          data.readFloatLE(headerEnd + count * 12 + i * 4) !== 8 * expected ||
          Math.abs(data.readFloatLE(start) - red) > 1e-6 ||
          Math.abs(data.readFloatLE(start + 4) - green) > 1e-6 ||
          data.readFloatLE(start + 8) !== expected * 0.25 ||
          Math.abs(rgb[i * 3] - sR) > 1 ||
          Math.abs(rgb[i * 3 + 1] - sG) > 1 ||
          rgb[i * 3 + 2] !== sB[expected]
        )
          throw Error('Frame ' + frame + ' pixel ' + i)
      }
    }
    return {
      width,
      height,
      frameRange,
      checkpoint,
      frames,
      exposureCalls,
      centerCalls,
      audioCalls,
      checkedPixels: count * frames,
      samplesPerChannel: output.samplesPerChannel,
      job: output.key,
    }
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
}
console.log(JSON.stringify(await run(1392, 600, [2568, 2616])))
console.log(JSON.stringify(await run(2784, 1200, [2592, 2593])))
