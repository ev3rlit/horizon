// Refresh only the two USGS elevation grids consumed by D08. Run with Node from this directory.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'

const parts = [1599, 1600].map((y) => {
  const url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/702/' + y + '.png'
  const bytes = execFileSync('curl', ['--fail', '--silent', '--show-error', url])
  const grid = PNG.sync.read(bytes)
  if (grid.width !== 256 || grid.height !== 256) throw new Error(url)
  return { data: grid.data, url, sha256: createHash('sha256').update(bytes).digest('hex') }
})
const samples = []
for (const { data } of parts) {
  for (let p = 0; p < data.length; p += 4) {
    const meters = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768
    samples.push(Math.round(meters))
  }
}
const source = parts.map(({ url, sha256 }) => ({ url, sha256 }))
// Store integer elevations as signed deltas, restarting each west-to-east transect.
const rows = []
for (let j = 0; j < 512; ++j) {
  let previous = 0
  const bytes = []
  for (const height of samples.slice(j * 256, (j + 1) * 256)) {
    const delta = height - previous
    previous = height
    if (delta <= -128 || delta > 127) bytes.push(128, height >> 8, height & 255)
    else bytes.push(delta & 255)
  }
  rows.push(Buffer.from(bytes).toString('base64'))
}
writeFileSync(
  new URL('./sierra.json', import.meta.url),
  JSON.stringify({ source, rows }, null, 2) + '\n',
)
