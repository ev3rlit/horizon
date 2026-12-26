import { strict as assert } from 'node:assert'
import { closeSync, fstatSync, openSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { camera, size, widths, type GeometryRecord } from './measure-scene'

export type Api = 'webgpu' | 'webgl2'

// Project the outer strip on the front at z = 3 m. At this row the casing is below
// the sight line and x = ±10.5 lies on the 10 m plates but outside both 8 m plates.
export function readDisplay(image: { data: Uint8Array; width: number; height: number }) {
  const [width, height] = size
  assert.deepEqual([image.width, image.height], size)
  function light(x: number) {
    const i = ((height / 2) * width + Math.floor(x)) * 4
    return Math.max(image.data[i], image.data[i + 1], image.data[i + 2])
  }
  let code = 0
  for (let i = 0; i < 7; i++) {
    const v = light(8 * i + 4)
    if (v > 235) code |= 1 << i
    else if (v > 15) throw Error('Ambiguous frame stamp')
  }
  if ((code & 3) !== 2) throw Error('Frame stamp missing')
  const depth = Math.hypot(...camera.position) * (1 - 3 / camera.position[2])
  const focal = height / (2 * Math.tan(camera.fov / 2))
  const visible = (x: number) => light(width / 2 + (x * focal) / depth) > 15
  if (!visible(-6) || !visible(6) || visible(0)) throw Error('Plate centers or gap missing')
  if (visible(-10.5) !== visible(10.5)) throw Error('Plate widths disagree')
  return { displayed: code >> 2, width: visible(10.5) ? 10 : 8 }
}

export function checkEdit(
  revision: number,
  geometry: GeometryRecord,
  display: ReturnType<typeof readDisplay>,
) {
  assert.equal(geometry.evaluated, revision)
  assert.equal(geometry.width, widths[revision])
  assert.equal(display.displayed, revision)
  assert.equal(display.width, geometry.width)
  for (const side of ['port', 'starboard'] as const) {
    const { width, hit, selection } = geometry[side]
    assert.ok(Math.abs(width - geometry.width) <= 1e-5)
    assert.equal(hit.revision, revision)
    assert.equal(selection.part, side)
    const top = ['plate', 'face', '+Y']
    assert.deepEqual(selection.face, side === 'port' ? ['lift', 'cap', ['border', 'inner', top]] : top)
  }
}

export function p95(times: readonly number[]) {
  assert.equal(times.length, 30)
  assert.ok(times.every((ms) => Number.isFinite(ms) && ms >= 0))
  return times.toSorted((a, b) => a - b)[28]
}

type Attempt = { api: Api; status: 'running' | 'failed' | 'complete'; p95?: number }
export function nextAttempt(api: Api, previous: readonly Attempt[]) {
  if (previous.some((t) => t.status !== 'complete'))
    throw Error('Investigate the interrupted trial before resuming')
  const n = previous.filter((t) => t.api === api).length
  if (previous.length >= 6 || n >= 3) throw Error('Trial limit reached')
  return api + '-' + (n + 1)
}
export function summary(previous: readonly Attempt[]) {
  return (['webgl2', 'webgpu'] as const).map((api) => {
    const runs = previous
      .filter((t) => t.api === api && t.status === 'complete')
      .map((t) => {
        if (t.p95 === undefined || !Number.isFinite(t.p95)) throw Error('Missing p95')
        return t.p95
      })
    if (runs.length !== 3) return { api, runs }
    const [min, median, max] = runs.toSorted((a, b) => a - b)
    return { api, runs, min, median, max }
  })
}

/** Match the shared GPU runner's exclusive lock. Never remove another owner's lock. */
export function acquireLock(path: string, owner: object) {
  const fd = openSync(path, 'wx')
  function release() {
    const mine = fstatSync(fd)
    closeSync(fd)
    const current = statSync(path, { throwIfNoEntry: false })
    if (current?.ino === mine.ino && current.dev === mine.dev) unlinkSync(path)
  }
  try {
    writeFileSync(fd, JSON.stringify(owner))
    return release
  } catch (error) {
    release()
    throw error
  }
}

export async function within<T>(label: string, ms: number, job: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      job(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(label + ' exceeded ' + ms + ' ms')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
