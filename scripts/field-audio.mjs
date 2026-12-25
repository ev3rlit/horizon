// The Player needs two short, local, stereo beds. Keep the join unbaked
// so the blend happens after decoding and resampling at the device rate.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import assert from 'node:assert/strict'
const root = 'examples/studio/assets/field-audio'
const manifest = join(root, 'sources.json')
const records = JSON.parse(await readFile(manifest, 'utf8'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const maxBuffer = 24 * 1024 * 1024
const cache = process.env.FIELD_AUDIO_CACHE ?? 'artifacts/field-audio'
if (!process.env.FIELD_AUDIO_CACHE) await mkdir(cache, { recursive: true })
for (const r of records) {
  const url = new URL(r.source)
  assert.equal(url.origin, 'https://www.nps.gov')
  const file = join(cache, basename(url.pathname))
  const bytes = await readFile(file).catch(async (e) => {
    if (e.code !== 'ENOENT' || process.env.FIELD_AUDIO_CACHE) throw e
    const data = execFileSync('curl', ['-fLsS', '--max-time', '120', r.source], { maxBuffer })
    assert.equal(sha(data), r.original, r.key + ' source digest')
    await writeFile(file, data, { flag: 'wx' })
    return data
  })
  assert.equal(sha(bytes), r.original, r.key + ' source digest')
  const output = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-i',
      file,
      '-ss',
      String(r.start),
      '-t',
      String(r.seconds),
      '-af',
      'highpass=f=' + r.highpass + ',volume=' + r.trimDb + 'dB',
      '-map_metadata',
      '-1',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-b:a',
      '144k',
      '-compression_level',
      '10',
      '-c:a',
      'libopus',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      '-f',
      'ogg',
      'pipe:1',
    ],
    { maxBuffer },
  )
  assert.equal(output.subarray(0, 4).toString(), 'OggS')
  r.sha256 = sha(output)
  console.log(r.key, output.length, r.sha256)
  await writeFile(join(root, r.key + '.ogg'), output)
}
await writeFile(manifest, JSON.stringify(records, null, 2) + '\n')
