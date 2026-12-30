/** Optional macOS geometry host. No Metal device is opened during import or packing. */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { within } from '../../gpu-guard.ts'
import { whenAvailable } from '../trace-lock.mjs'

const tool = (name) => fileURLToPath(new URL(name, import.meta.url))
const exec = promisify(execFile)
const reject = (code, message) => {
  throw Object.assign(new Error(message), { code: 'metal.' + code })
}
const finite = (array, stride, name) => {
  if (
    !(array instanceof Float32Array) ||
    !(array.buffer instanceof ArrayBuffer) ||
    !array.length ||
    array.length % stride
  )
    reject('input', 'Expected nonempty Float32 rows for ' + name + ' with stride ' + stride)
  for (let i = 0; i < array.length; i++)
    if (!Number.isFinite(array[i])) reject('input', 'Non-finite ' + name + ' at ' + i)
}

/** A plane is two float4 rows, hi and residual. It depends only on the source face. */
export function writePlane(planes, index, normal, point) {
  const offset = -(normal[0] * point[0] + normal[1] * point[1] + normal[2] * point[2])
  for (let i = 0; i < 4; i++) {
    const value = i === 3 ? offset : normal[i]
    planes[8 * index + i] = value
    planes[8 * index + i + 4] = value - planes[8 * index + i]
  }
}

/** Pack non-indexed world-space xyz triples. Primitive IDs retain the submitted order. */
export function prepareMetalGeometry(triangles) {
  if (
    !(triangles instanceof Float32Array || triangles instanceof Float64Array) ||
    !(triangles.buffer instanceof ArrayBuffer) ||
    !triangles.length ||
    triangles.length % 9
  )
    reject('input', 'Expected xyz triangles as Float32 or Float64 rows of nine')
  const vertices = new Float32Array(triangles)
  finite(vertices, 9, 'vertices')
  const planes = new Float32Array((vertices.length / 9) * 8)
  for (let i = 0; i < vertices.length; i += 9) {
    const x = triangles[i + 3] - triangles[i],
      y = triangles[i + 4] - triangles[i + 1],
      z = triangles[i + 5] - triangles[i + 2]
    const u = triangles[i + 6] - triangles[i],
      v = triangles[i + 7] - triangles[i + 1],
      w = triangles[i + 8] - triangles[i + 2]
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u
    const length = Math.hypot(nx, ny, nz)
    if (!length) reject('input', 'Degenerate triangle ' + i / 9)
    writePlane(planes, i / 9, [nx / length, ny / length, nz / length], triangles.subarray(i, i + 3))
  }
  finite(planes, 8, 'planes')
  return { vertices, planes }
}

export function decodeMetal(bytes, count, triangles) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== count * 20) reject('result', 'Missing Metal output')
  const primitive = new Uint32Array(count),
    blocked = new Uint8Array(count)
  const distance = new Float32Array(count),
    nativeDistance = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const at = i * 20,
      id = bytes.readUInt32LE(at),
      flag = bytes.readUInt32LE(at + 8)
    const t = bytes.readFloatLE(at + 4),
      raw = bytes.readFloatLE(at + 16)
    if (
      bytes.readUInt32LE(at + 12) !== 0x65766c74 ||
      !Number.isFinite(t) ||
      !Number.isFinite(raw) ||
      t < 0 ||
      raw < 0 ||
      (id === 0xffffffff ? flag !== 0 || t !== 0 || raw !== 0 : id >= triangles || flag !== 1)
    )
      reject('result', 'Invalid Metal intersection at ' + i)
    primitive[i] = id
    blocked[i] = flag
    distance[i] = t
    nativeDistance[i] = raw
  }
  return {
    primitive,
    blocked,
    distance,
    nativeDistance,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

/** Check actual device support and completion. A platform name alone is insufficient. */
export function checkMetalReceipt(native, queries, triangles) {
  if (native?.failure)
    reject(
      /supportsRaytracing=false|No Metal device/.test(native.failure) ? 'capability' : 'device',
      native.failure,
    )
  if (native?.supportsRaytracing !== true) reject('capability', 'Metal ray tracing unavailable')
  const stages = ['build', 'closest+visibility.build', 'refit', 'closest+visibility.refit']
  if (
    native.queries !== queries ||
    native.triangles !== triangles ||
    native.commands?.length !== stages.length ||
    !stages.every((stage, i) => {
      const row = native.commands[i]
      return (
        row?.command === stage &&
        row.status === 'completed' &&
        Number.isFinite(row.gpuMs) &&
        row.gpuMs >= 0 &&
        Number.isFinite(row.hostMs) &&
        row.hostMs > 0
      )
    })
  )
    reject('device', 'Incomplete Metal geometry commands')
  if (native.released !== true) reject('device', 'Metal resources still retained after completion')
}

/**
 * Run double-sided opaque nearest-hit and visibility queries. Rays are Float32
 * [origin.xyz, min, direction.xyz, max]. Misses use index 0xffffffff and distance 0.
 * The second query verifies refit after mirroring vertices and rays across x=0.
 * Supply triangles or a prepacked {vertices,planes}; each call owns its files.
 */
export async function queryMetal({ triangles, geometry, rays }) {
  if ((triangles === undefined) === (geometry === undefined))
    reject('input', 'Supply exactly one geometry source')
  const { vertices, planes } = geometry ?? prepareMetalGeometry(triangles)
  finite(vertices, 9, 'vertices')
  finite(planes, 8, 'planes')
  finite(rays, 8, 'rays')
  const count = vertices.length / 9
  if (planes.length !== count * 8) reject('input', 'Incomplete plane table')
  for (let i = 0; i < rays.length; i += 8)
    if (rays[i + 3] < 0 || rays[i + 7] <= rays[i + 3] || !(rays[i + 4] || rays[i + 5] || rays[i + 6]))
      reject('input', 'Invalid ray direction or interval at ' + i / 8)
  if (process.platform !== 'darwin')
    reject('capability', 'Metal geometry queries require macOS and Swift')
  const dir = mkdtempSync(join(tmpdir(), 'everlight-metal-')),
    exe = join(dir, 'metal-query')
  const queries = rays.length / 8
  try {
    // Snapshot the caller's buffers before the first await, including deferred lock admission.
    writeFileSync(join(dir, 'vertices.f32'), vertices)
    writeFileSync(join(dir, 'planes.f32'), planes)
    writeFileSync(join(dir, 'rays.f32'), rays)
    await exec(
      'xcrun',
      ['swiftc', '-O', '-module-cache-path', join(dir, 'modules'), tool('main.swift'), '-o', exe],
      { timeout: 60000 },
    ).catch((e) => reject('host', 'Swift compiler unavailable or failed: ' + e.message))
    const native = await whenAvailable(() =>
      within('Metal geometry query', 90000, async () => {
        const { stdout } = await exec(exe, [dir, tool('intersection.metal')], {
          timeout: 85000,
          killSignal: 'SIGKILL',
        })
        return JSON.parse(stdout)
      }),
    )
    checkMetalReceipt(native, queries, count)
    const results = (label) => decodeMetal(readFileSync(join(dir, label + '.bin')), queries, count)
    return { native, build: results('build'), refit: results('refit') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
