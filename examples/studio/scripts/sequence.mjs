// Authoring CLI. Run from the repository root after npm run build:core.
import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fps, frameIndex, parseWorld, reference } from 'everlight-engine/core'
import { readWorld } from '../../../desktop/files.cjs'
import { atomic, exclusive, json, openJob, fingerprint, number } from './sequence/store.mjs'
import { withStage } from './sequence/stage.mjs'
import { checkTools, encode } from './sequence/encode.mjs'

const usage =
  'node examples/studio/scripts/sequence.mjs 월드.json 출력폴더 [--start=0 --end=96] [--width=1920 --height=800 | --reference] [--stride=1] [--limit=24] [--resume [--repair]] [--mp4]'
const numeric = { type: 'string' },
  flag = { type: 'boolean' }
const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    start: numeric,
    end: numeric,
    width: numeric,
    height: numeric,
    stride: numeric,
    limit: numeric,
    reference: flag,
    resume: flag,
    repair: flag,
    mp4: flag,
    help: flag,
  },
})
function integer(name, fallback, min, max) {
  const raw = v[name] ?? String(fallback),
    n = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max)
    throw RangeError('--' + name + ' 범위 ' + min + '~' + max)
  return n
}
async function main() {
  if (v.help) {
    console.log(usage)
    return
  }
  if (positionals.length !== 2) throw Error(usage)
  const { text } = await readWorld(positionals[0])
  const world = parseWorld(text)
  const dir = resolve(positionals[1])
  const last = frameIndex(world.camera.at(-1).at)
  const start = integer('start', 0, 0, last)
  const end = integer('end', Math.max(start + 1, last), start + 1, last + 1)
  const stride = integer('stride', 1, 1, last + 1)
  const limit = integer('limit', last + 1, 1, last + 1)
  if (v.reference && (v.width !== undefined || v.height !== undefined)) throw Error(usage)
  const width = integer('width', v.reference ? reference.width : 1920, 1, 8192)
  const height = integer('height', v.reference ? reference.height : 800, 1, 8192)
  const software = process.env.SOFTWARE_GPU === '1',
    webgl = process.env.GL === '1'
  if (software && process.env.NATIVE_GPU === '1') throw Error('GPU 모드를 하나만 선택하세요.')
  if (v.mp4 && (stride !== 1 || width % 2 || height % 2))
    throw Error('MP4는 짝수 해상도와 연속 프레임이 필요합니다.')
  if (v.repair && !v.resume) throw Error('--repair는 --resume과 함께 사용하세요.')
  const version = v.mp4 ? checkTools() : null
  const options = {
    fps,
    start,
    end,
    stride,
    width,
    height,
    software,
    webgl,
    quality: v.reference ? 'reference' : 'preview',
  }
  const frames = Array.from({ length: Math.ceil((end - start) / stride) }, (_, i) => start + i * stride)
  await exclusive(dir, v.resume, async () => {
    const store = await openJob(dir, text, options, v.resume)
    const remaining = []
    for (const frame of frames) if (!(await store.previous(frame, v.repair))) remaining.push(frame)
    console.log(
      world.name,
      width + '×' + height,
      frames.length,
      'frames,',
      frames.length - remaining.length,
      'verified',
    )
    let added = 0,
      stop = false
    if (remaining.length) {
      const pause = () => {
        stop = true
      }
      process.once('SIGINT', pause)
      process.once('SIGTERM', pause)
      try {
        await withStage(text, options, remaining[0], async (device, capture) => {
          await store.identify(device)
          console.log(device.device.api, device.device.name)
          for (const frame of remaining) {
            if (stop || added === limit) break
            const record = await store.accept(frame, await capture(frame))
            added++
            if (added === 1 || added % fps === 0 || added === remaining.length)
              console.log('#' + frame, record.sha256.slice(0, 12), added + '/' + remaining.length)
          }
        })
      } finally {
        process.off('SIGINT', pause)
        process.off('SIGTERM', pause)
      }
    }
    if (added < remaining.length || stop) {
      console.log('일시 정지 · 같은 명령에 --resume을 추가해 이어서 진행하세요.')
      if (stop) process.exitCode = 130
      return
    }
    if (store.job.engine !== (await fingerprint()))
      throw Error('촬영 중 엔진 입력이 변경되었습니다. 새 폴더를 사용하세요.')
    const digest = createHash('sha256'),
      distinct = new Set()
    let minSigma = Infinity,
      maxMeanStep = 0,
      prev
    const checks = []
    for (const frame of frames) {
      const record = await store.previous(frame)
      if (!record) throw Error('빠진 프레임 ' + frame)
      digest.update(record.sha256)
      distinct.add(record.sha256)
      minSigma = Math.min(minSigma, record.sigma)
      if (prev) maxMeanStep = Math.max(maxMeanStep, Math.abs(record.mean - prev.mean))
      prev = record
      checks.push(record.sha256 + '  frames/' + number(frame) + '.png\n')
    }
    const report = {
      ...store.job,
      host: JSON.parse(await readFile(join(dir, 'device.json'), 'utf8')),
      count: frames.length,
      distinct: distinct.size,
      sequenceHash: digest.digest('hex'),
      minSigma,
      maxMeanStep,
    }
    await atomic(join(dir, 'SHA256SUMS.txt'), checks.join(''))
    if (version) report.mp4 = await encode(dir, options, version)
    await atomic(join(dir, 'results.json'), json(report))
    console.log('Complete', frames.length, report.sequenceHash, report.mp4?.sha256 ?? 'PNG')
  })
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
