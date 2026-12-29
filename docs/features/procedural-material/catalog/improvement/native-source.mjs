import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { normalProfile } from './native-stats.mjs'
import { lines, hash, read } from './reference.mjs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

export function unpack(root, item, role) {
  const dir = join(root, 'reference', item.id)
  const source = join(dir, role + '.jpg')
  assert.equal(hash(readFileSync(source)), item.pins[role][0])
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-i',
      source,
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { maxBuffer: 12 * 1024 * 1024 },
  )
  return raw
}
export function lossless(root, id, role='nor_gl') {
  const dir = join(root, 'reference', id)
  const asset = read(join(dir, 'files.json'))[role]['1k'].png
  const raw = readFileSync(join(dir, role==='Mask'?'mask.png':'normal.png'))
  assert.equal(createHash('md5').update(raw).digest('hex'), asset.md5)
  const image = PNG.sync.read(raw, { skipRescale: true })
  assert.ok(image.width <= 8192 && image.height <= 8192 && image.width * image.height <= 8192 ** 2)
  return {
    width: image.width,
    height: image.height,
    depth: image.depth,
    sha256: hash(raw),
    data: image.data,
    peak: 2 ** image.depth - 1,
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [root, p = '0', n = '1'] = process.argv.slice(2)
  const out = join(root, 'native', 'basis')
  mkdirSync(out, { recursive: true })
  const pins = lines('source.jsonl')
  let done = 0,
    missing = 0
  for (const [i, r] of pins.entries()) {
    if (i % Number(n) !== Number(p)) continue
    const id = r.id
    const file = join(out, id + '.json'),
      normal = join(root, 'reference', id, 'normal.png')
    if (!existsSync(normal)) {
      missing++
      continue
    }
    if (!r.binding.mask && existsSync(file) && read(file).lossless === hash(readFileSync(normal))) continue
    const image = lossless(root, id)
    const count = image.width * image.height
    const coverage = r.binding.mask ? lossless(root,id,'Mask') : null
    let mask
    if(coverage){
     assert.deepEqual([image.width,image.height],[coverage.width,coverage.height])
     mask=Uint8Array.from({length:count},(_,i)=>Math.round(255*coverage.data[4*i]/coverage.peak))
    }
    const profile = normalProfile(image.data, count, 4, image.peak, mask)
    const result = {
      id,
      width: image.width,
      height: image.height,
      depth: image.depth,
      extentM: r.extentM,
      mask: r.binding.mask,
      ...(coverage&&{maskSha256:coverage.sha256}),
      lossless: image.sha256,
      profile,
    }
    writeFileSync(file + '.part', JSON.stringify(result) + '\n')
    renameSync(file + '.part', file)
    if (!profile || profile.negativeZ) console.log(id, profile?.negativeZ)
    done++
  }
  if(!missing && n==='1'){
    const samples=pins.map(r=>{
     const report=read(join(out,r.id+'.json'))
     assert.equal(report.id,r.id)
     assert.deepEqual(report.extentM,r.extentM)
     assert.equal(report.mask,r.binding.mask)
     return report
    })
    const archive=samples.map(r=>JSON.stringify(r)+'\n').join('')
    writeFileSync(new URL('native-source.jsonl',import.meta.url),archive)
  }
  console.log({ part: p, done, missing })
}
