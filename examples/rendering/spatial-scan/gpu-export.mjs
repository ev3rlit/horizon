/**
 * Node storage adapter for readbacks from the two GPU paths. No graphics device
 * is opened here. A frame is visible only when the complete directory is renamed.
 * node examples/rendering/spatial-scan/gpu-export.mjs status DIR desert webgpu 2582 1080 256
 * Replace status by mux to publish and independently decode a complete sequence.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from 'node:fs'
import { endianness } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const count = 288,
  fps = 24
const channels = {
  emission: [Float32Array, 3],
  direct: [Float32Array, 3],
  indirect: [Float32Array, 3],
  counts: [Uint32Array, 1],
  restored: [Float32Array, 3],
  rgb: [Uint8Array, 3],
}
const bytesPerPixel = Object.values(channels).reduce(
  (n, [type, components]) => n + type.BYTES_PER_ELEMENT * components,
  0,
)
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const signature = (row) => digest(JSON.stringify(row))
const dimensions = ['shot', 'api', 'width', 'height', 'spp']
function directory(dir, m) {
  assert(['structure', 'desert', 'detail'].includes(m.shot), 'unknown shot')
  assert(['webgpu', 'webgl2'].includes(m.api), 'unknown device')
  assert(
    [m.width, m.height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384) &&
      m.width * m.height <= 2 ** 25,
    'frame dimensions',
  )
  assert(Number.isInteger(m.spp) && m.spp > 0 && m.spp <= 0xffffffff, 'invalid SPP')
  assert(Number.isSafeInteger(m.width * m.height * m.spp * count), 'unsafe path count')
  if (m.diagnostic !== true)
    assert(
      Math.min(m.width, m.height) >= 1080 && Math.max(m.width, m.height) >= 1920,
      'Full native sensor required',
    )
  return join(
    resolve(dir),
    ...(m.diagnostic === true ? ['diagnostic'] : []),
    m.api,
    m.shot,
    m.width + 'x' + m.height + '-' + m.spp + 'spp',
  )
}
function frameDirectory(dir, m) {
  assert(Number.isInteger(m.frame) && m.frame >= -1 && m.frame < count, 'invalid frame')
  return join(directory(dir, m), m.frame === -1 ? 'still' : String(m.frame).padStart(4, '0'))
}
function metadata(m) {
  for (const name of ['sourceKey', 'viewKey', 'key'])
    assert(typeof m[name] === 'string' && m[name].length > 0, 'missing ' + name)
  assert(Number.isFinite(m.time) && m.time >= 0, 'invalid observation')
  if (m.frame >= 0) assert.equal(m.time, m.frame / fps, 'incorrect single-shutter time')
}
function available(dir) {
  const { bavail, bsize } = statfsSync(dir)
  return bavail * bsize
}
function capacity(dir, needed) {
  const bytes = available(dir)
  if (bytes < needed + 64 * 1024 * 1024)
    throw Error(
      'Insufficient output capacity. Need ' + needed + ' bytes plus reserve, available ' + bytes,
    )
}
function syncDirectory(dir) {
  const fd = openSync(dir, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
function authorize(ports) {
  ports.signal?.throwIfAborted()
  if (ports.authorize?.() === false) throw Error('GPU output authorization expired')
}
function validate(m, packet) {
  const pixels = m.width * m.height
  const hashes = {}
  for (const [name, [Type, components]] of Object.entries(channels)) {
    const a = packet[name]
    assert(a instanceof Type && a.length === pixels * components, 'Invalid ' + name + ' channel')
    if (Type === Float32Array)
      for (let i = 0; i < a.length; i++) {
        if (!Number.isFinite(a[i])) throw Error('Non-finite ' + name + ' at ' + i)
      }
    hashes[name] = digest(a)
  }
  if (m.rgb !== undefined) assert.equal(m.rgb, hashes.rgb, 'GPU display digest mismatch')
  for (let i = 0; i < pixels; i++) {
    if (packet.counts[i] !== m.spp) throw Error('Incorrect path count at pixel ' + i)
  }
  const sum = new Float32Array(3 * pixels)
  for (let i = 0; i < sum.length; i++) {
    sum[i] = packet.emission[i] + packet.direct[i] + packet.indirect[i]
    if (!Number.isFinite(sum[i])) throw Error('Non-finite linear sum at ' + i)
  }
  return { ...hashes, radiance: digest(sum) }
}
function read(dir, m, full) {
  const path = frameDirectory(dir, m)
  if (!existsSync(path)) return null
  const receipt = JSON.parse(readFileSync(join(path, 'frame.json'), 'utf8'))
  const { data, sha256 } = receipt
  assert.equal(signature(data), sha256, 'corrupt receipt')
  assert.equal(data.schema, 'trace.frame.1')
  assert.equal(data.order, endianness())
  metadata(data.metadata)
  // Ignore elapsed time, counters and diagnostics from subsequent runs. Any
  // supplied source, sampler or display identity must match the closed record.
  for (const key of [
    ...dimensions,
    'frame',
    'sourceKey',
    'viewKey',
    'key',
    'time',
    'seed',
    'shutter',
    'camera',
    'policyKey',
    'shaderKey',
    'deviceKey',
    'deliveryKey',
    'exposure',
    'display',
    'reconstruction',
    'rgb',
  ]) {
    if (m[key] !== undefined) assert.deepEqual(data.metadata[key], m[key], 'frame conflict at ' + key)
  }
  assert.equal(data.paths, m.width * m.height * m.spp)
  const packet = {}
  for (const [name, [Type, n]] of Object.entries(channels)) {
    const file = join(path, name + '.bin')
    const expected = m.width * m.height * n * Type.BYTES_PER_ELEMENT
    assert.equal(statSync(file).size, expected, 'incomplete ' + name)
    if (!full) continue
    const bytes = readFileSync(file)
    packet[name] = new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT)
  }
  if (full) assert.deepEqual(validate(data.metadata, packet), data.hashes, 'corrupt GPU frame')
  return { path, metadata: data.metadata, packet, sha256, hashes: data.hashes, paths: data.paths }
}

/** A true result authorizes skipping work, so check the bytes as well as the commit marker. */
export async function hasFrame(dir, m) {
  return !!read(dir, m, true)
}
/** Reopen all raw layers, restored values and RGB and check every pixel count. */
export async function loadFrame(dir, m) {
  return read(dir, m, true)
}
/** Atomically commit the caller's own linear and restored channels. No overwrite on conflict. */
export async function saveFrame(dir, m, packet, ports = {}) {
  authorize(ports)
  const path = frameDirectory(dir, m)
  const parent = directory(dir, m)
  metadata(m)
  const hashes = validate(m, packet)
  const prior = read(dir, m, true)
  if (prior) {
    assert.deepEqual(hashes, prior.hashes, 'different pixels for the same observation')
    return { path, sha256: prior.sha256, hashes, paths: prior.paths, reused: true }
  }
  const paths = m.width * m.height * m.spp
  const data = { schema: 'trace.frame.1', order: endianness(), metadata: m, paths, hashes }
  const sha256 = signature(data)
  mkdirSync(parent, { recursive: true })
  capacity(parent, bytesPerPixel * m.width * m.height + 65536)
  const temp = mkdtempSync(join(parent, '.pending-'))
  try {
    for (const name of Object.keys(channels)) {
      authorize(ports)
      const a = packet[name]
      writeFileSync(join(temp, name + '.bin'), new Uint8Array(a.buffer, a.byteOffset, a.byteLength), {
        flag: 'wx',
        flush: true,
      })
    }
    writeFileSync(join(temp, 'frame.json'), JSON.stringify({ data, sha256 }), {
      flag: 'wx',
      flush: true,
    })
    syncDirectory(temp)
    authorize(ports)
    renameSync(temp, path)
    syncDirectory(parent)
  } finally {
    rmSync(temp, { force: true, recursive: true })
  }
  return { path, sha256, hashes, paths, reused: false }
}
/** Estimate raw and filtered storage independently of the encoded review copy. */
export async function sequence(dir, options) {
  const path = directory(dir, options)
  mkdirSync(path, { recursive: true })
  const completed = [],
    missing = [],
    frames = []
  for (let frame = 0; frame < count; frame++) {
    const saved = read(dir, { ...options, frame }, false)
    if (!saved) {
      missing.push(frame)
      continue
    }
    completed.push(frame)
    frames.push({
      frame,
      sha256: saved.sha256,
      rgb: saved.hashes.rgb,
      sourceKey: saved.metadata.sourceKey,
      viewKey: saved.metadata.viewKey,
      key: saved.metadata.key,
    })
  }
  const one = bytesPerPixel * options.width * options.height
  return {
    path,
    completed,
    missing,
    frames,
    bytesExpected: one * count,
    bytesRemaining: one * missing.length,
    bytesAvailable: available(path),
  }
}

// Decode both streams independently of the cinematic producer's own file verification.
function decode(file, frames, width, height, signal) {
  const run = (program, ...args) =>
    execFileSync(program, ['-v', 'error', ...args], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: 180000,
      signal,
    })
  const probe = JSON.parse(
    run(
      'ffprobe',
      '-show_entries',
      'stream=codec_name,r_frame_rate,width,height,sample_rate,channels:format=duration',
      '-of',
      'json',
      file,
    ),
  )
  const [image, sound] = probe.streams
  assert.equal(image.codec_name, 'ffv1')
  assert.equal(image.r_frame_rate, '24/1')
  assert.deepEqual([image.width, image.height], [width, height])
  assert.equal(sound.codec_name, 'pcm_s16le')
  assert.equal(sound.sample_rate, '48000')
  assert.equal(sound.channels, 2)
  assert.equal(+probe.format.duration, count / fps)
  const audio = run('ffmpeg', '-nostdin', '-i', file, '-map', '0:a:0', '-f', 's16le', '-')
  assert.equal(audio.length, count * 8000)
  assert(!audio.some(Boolean), 'unexpected non-silent PCM')
  const rows = run(
    'ffmpeg',
    '-nostdin',
    '-i',
    file,
    '-map',
    '0:v:0',
    '-fps_mode',
    'passthrough',
    '-pix_fmt',
    'rgb24',
    '-f',
    'framehash',
    '-hash',
    'sha256',
    '-',
  )
    .toString()
    .split('\n')
    .filter((line) => line.startsWith('0,'))
  assert.equal(rows.length, count)
  for (const [i, line] of rows.entries()) {
    const [, dts, pts, duration, size, hash] = line.split(',').map((s) => s.trim())
    assert.deepEqual([+dts, +pts, +duration, +size], [i, i, 1, 3 * width * height])
    assert.equal(hash, frames[i].rgb, 'decoded RGB mismatch at ' + i)
  }
  return { matched: rows.length, pcmBytes: audio.length }
}
/** Assemble the closed 24 fps production job. Only verified readbacks are eligible. */
export async function exportVideo(dir, options, ports = {}) {
  authorize(ports)
  const { missing, frames, path } = await sequence(dir, options)
  const { width, height, shot, spp, api } = options
  assert(!missing.length, 'Missing ' + missing.length + ' frames. First absent frame ' + missing[0])
  assert.equal(new Set(frames.map((f) => f.sourceKey)).size, 1, 'conflicting scene source')
  assert.equal(new Set(frames.map((f) => f.viewKey)).size, count, 'duplicate observations')
  assert.equal(new Set(frames.map((f) => f.key)).size, count, 'duplicate sampling keys')
  const paths = width * height * count * spp
  const summary = {
    schema: 'trace.sequence.1',
    fps,
    count,
    width,
    height,
    shot,
    spp,
    api,
    paths,
    frames,
  }
  const jobKey = signature(summary)
  const destination = join(path, 'delivery-' + jobKey)
  const file = join(destination, 'review.mkv')
  if (!existsSync(file)) capacity(path, width * height * count * 8 + count * 32000)
  const { tsImport } = await import('tsx/esm/api')
  const { resume, verify, outputInputs } = await tsImport(
    '@everlight/cinematic-production/node',
    import.meta.url,
  )
  const inputs = outputInputs({
    source: frames[0].sourceKey,
    edit: null,
    plan: { fps, count, spp },
    assets: jobKey,
    renderer: { api, keys: frames.map((f) => f.key) },
  })
  const job = {
    schema: 'cinematic.job.1',
    destination,
    scene: 'spatial-scan',
    source: frames[0].sourceKey,
    view: shot,
    api,
    revision: jobKey,
    inputs,
    frameRange: [0, count],
    width,
    height,
    samples: 1,
    cuts: [],
    mux: true,
    metadata: { spp, paths, packing: 'trace.frame.1' },
  }
  // Re-open the raw records even when a resumed encoder reuses every PNG.
  // Keep a single frame resident. An altered frame never reaches publication.
  for (const f of frames) {
    authorize(ports)
    const saved = read(dir, { ...options, frame: f.frame }, true)
    assert.equal(saved.sha256, f.sha256)
  }
  const result = await resume(job, {
    inputs,
    authorize: () => ports.authorize?.() !== false,
    signal: ports.signal,
    frame(frame, exposures) {
      const record = read(dir, { ...options, frame }, false)
      assert.equal(record.sha256, frames[frame].sha256)
      assert.deepEqual(exposures, [{ time: record.metadata.time, weight: 1 }])
      const rgb = readFileSync(join(record.path, 'rgb.bin'))
      assert.equal(digest(rgb), frames[frame].rgb)
      return { rgb, pcm: new Int16Array(4000) }
    },
  })
  assert(result.ok, JSON.stringify(result))
  const verified = await verify(result.value.manifest)
  assert(verified.ok, JSON.stringify(verified))
  const proof = decode(file, frames, width, height, ports.signal)
  const { video: sha256 } = JSON.parse(readFileSync(result.value.manifest, 'utf8'))
  const report = { ...summary, ...proof, sha256, jobKey }
  const manifest = join(destination, 'sequence.json')
  authorize(ports)
  const temp = mkdtempSync(join(destination, '.proof-'))
  try {
    const receipt = join(temp, 'sequence.json')
    writeFileSync(receipt, JSON.stringify(report) + '\n', { flag: 'wx', flush: true })
    authorize(ports)
    renameSync(receipt, manifest)
    syncDirectory(destination)
  } finally {
    rmSync(temp, { force: true, recursive: true })
  }
  return { file, manifest, sha256, paths, frames: count, ...proof }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [action, dir, shot, api, w, h, n] = process.argv.slice(2)
  assert(['status', 'mux'].includes(action), 'Expected status or mux DIR shot api width height spp')
  const options = { shot, api, width: +w, height: +h, spp: +n }
  assert(Math.min(+w, +h) >= 1080 && Math.max(+w, +h) >= 1920, 'Full native sensor required')
  if (action === 'mux') console.log(JSON.stringify(await exportVideo(dir, options)))
  else {
    const { frames, ...status } = await sequence(dir, options)
    console.log(JSON.stringify(status))
  }
}
