import { createHash, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { mkdir, readFile, readdir, rename, rm, writeFile, lstat } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { PNG } from 'pngjs'

export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const number = (i) => String(i).padStart(6, '0')
export const json = (x) => JSON.stringify(x, null, 2) + '\n'
export async function fingerprint() {
  const h = createHash('sha256')
  async function collect(name) {
    if ((await lstat(name)).isDirectory()) {
      for (const part of (await readdir(name)).sort()) await collect(name + '/' + part)
    } else h.update(name + '\0' + sha(await readFile(name)) + '\n')
  }
  for (const file of [
    'packages/engine/src',
    'src/three',
    'packages/scene/src',
    'src/host',
    'examples/studio/assets/tundra',
    'examples/studio/worlds/relief',
    'package-lock.json',
    'examples/studio/vite.config.ts',
    'examples/studio/scripts/sequence/stage.mjs',
    'examples/studio/scripts/sequence/surface.html',
  ])
    await collect(file)
  return h.digest('hex')
}
async function optional(file) {
  try {
    if (!(await lstat(file)).isFile()) throw Error('일반 파일이 필요합니다. ' + file)
    return await readFile(file)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
export async function atomic(path, bytes) {
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, bytes, { flag: 'wx', flush: true })
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}
// One writer per local job. A terminated writer on the same host may
// leave a marker. Verify the process is gone before reclaiming the job.
export async function exclusive(dir, resume, run) {
  await mkdir(dir, { recursive: true })
  if (!(await lstat(dir)).isDirectory()) throw Error('출력 폴더를 확인하세요.')
  const path = join(dir, '.writer')
  const owner = json({ host: hostname(), pid: process.pid, id: randomUUID() })
  const previous = await optional(path)
  if (previous && resume) {
    const { host, pid } = JSON.parse(previous)
    if (host === hostname() && Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0)
      } catch (e) {
        if (e.code === 'ESRCH' && previous.equals(await readFile(path))) await rm(path)
      }
    }
  }
  await writeFile(path, owner, { flag: 'wx' }).catch((e) => {
    if (e.code === 'EEXIST') throw Error('다른 작업이 이 폴더를 사용하고 있습니다. ' + dir)
    throw e
  })
  try {
    if (!resume && (await readdir(dir)).some((f) => f !== '.writer'))
      throw Error('빈 폴더를 선택하거나 같은 출력에 --resume을 사용하세요.')
    return await run()
  } finally {
    if ((await optional(path))?.toString() === owner) await rm(path)
  }
}

export function inspect(bytes, width, height) {
  const png = PNG.sync.read(bytes, { checkCRC: true })
  if (png.width !== width || png.height !== height) throw Error('출력 해상도가 바뀌었습니다.')
  let s = 0,
    q = 0,
    n = 0
  for (let y = 0; y < height; y += 8)
    for (let x = 0; x < width; x += 8) {
      const i = 4 * (y * width + x)
      if (png.data[i + 3] !== 255) throw Error('투명 픽셀이 있는 출력입니다.')
      const v = png.data[i] * 0.2126 + png.data[i + 1] * 0.7152 + png.data[i + 2] * 0.0722
      s += v
      q += v * v
      n++
    }
  const mean = s / n
  return {
    bytes: bytes.length,
    sha256: sha(bytes),
    mean,
    sigma: Math.sqrt(Math.max(0, q / n - mean * mean)),
  }
}

export async function openJob(dir, world, settings, resume) {
  const jobPath = join(dir, 'job.json')
  const worldPath = join(dir, 'world.json')
  const job = { format: 1, world: sha(world), engine: await fingerprint(), settings }
  if (resume) {
    if (
      !isDeepStrictEqual(JSON.parse(await readFile(jobPath, 'utf8')), job) ||
      sha(await readFile(worldPath)) !== job.world
    )
      throw Error('월드, 렌더러 소스 또는 출력 설정이 바뀌었습니다. 새 폴더를 사용하세요.')
  } else {
    await atomic(worldPath, world)
    await atomic(jobPath, json(job))
  }
  for (const folder of ['frames', 'checks']) {
    const path = join(dir, folder)
    await mkdir(path, { recursive: true })
    if (!(await lstat(path)).isDirectory()) throw Error('시퀀스 하위 폴더를 확인하세요.')
  }
  const devicePath = join(dir, 'device.json')
  const signature = async () => {
    const device = await optional(devicePath)
    return device && sha(json(job) + device.toString())
  }
  let key = await signature()
  const files = (frame) => [
    join(dir, 'frames', number(frame) + '.png'),
    join(dir, 'checks', number(frame) + '.json'),
  ]
  return {
    job,
    async identify(device) {
      if (key) {
        if (!isDeepStrictEqual(device, JSON.parse(await readFile(devicePath, 'utf8'))))
          throw Error('장치 또는 브라우저가 바뀌었습니다. 새 폴더를 사용하세요.')
      } else {
        await atomic(devicePath, json(device))
        key = await signature()
      }
    },
    async accept(frame, bytes) {
      if (!key) throw Error('장치를 확인하세요.')
      const [image, receipt] = files(frame)
      const record = { frame, key, ...inspect(bytes, settings.width, settings.height) }
      // Commit the receipt last. An interruption before it lands leaves
      // a PNG that the next invocation will preserve and render again.
      await atomic(image, bytes)
      await atomic(receipt, json(record))
      return record
    },
    async previous(frame, repair = false) {
      const [image, receipt] = files(frame)
      const bytes = await optional(image),
        raw = await optional(receipt)
      if (!raw && !bytes) return
      if (raw) {
        let done
        try {
          done = JSON.parse(raw)
        } catch (e) {
          if (!repair) throw e
        }
        if (done && (!key || done.key !== key || done.frame !== frame))
          throw Error('다른 작업의 기록입니다. ' + receipt)
        if (
          done &&
          bytes &&
          bytes.length === done.bytes &&
          sha(bytes) === done.sha256 &&
          Number.isFinite(done.mean) &&
          Number.isFinite(done.sigma)
        )
          return done
        if (!repair)
          throw Error('손상된 프레임 ' + frame + ' · --resume --repair로 분리하고 다시 그리세요.')
      }
      const backup = join(dir, 'recovered-' + randomUUID())
      await mkdir(backup)
      if (raw) await rename(receipt, join(backup, number(frame) + '.json'))
      if (bytes) await rename(image, join(backup, number(frame) + '.png'))
      console.warn('미완료 파일 보존', backup)
    },
  }
}
