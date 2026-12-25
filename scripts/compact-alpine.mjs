// Pre-filter packed maps offline. The player does not need to decode the
// full-size originals, including when the optional shore layers are enabled.
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'

const folder = 'examples/studio/assets/alpine/compact'
await mkdir(folder, { recursive: true })
function bake(source, dest, crop = '') {
  const jpg = dest.endsWith('.jpg')
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-y',
    '-i',
    'assets/' + source,
    '-vf',
    crop + (jpg ? 'scale=512:512:flags=area' : 'format=rgb24,scale=512:512:flags=area+accurate_rnd'),
    '-frames:v',
    '1',
    '-pix_fmt',
    jpg ? 'yuvj444p' : 'rgb24',
    ...(jpg ? ['-q:v', '2'] : []),
    '-threads',
    '1',
    folder + '/' + dest,
  ])
}

for (const [source, names] of Object.entries({
  tundra: ['lava', 'stone', 'lichen', 'shingle'],
  alpine: ['crag-relief', 'crag-patina', 'moss', 'shoots'],
}))
  for (const name of names) bake(source + '/' + name + '.jpg', name + '.jpg')

// Preserve independent channel measurements at grass roots. Re-encoding
// these two fields as JPEG can move a blade or change the height of its tip.
for (const name of ['heath', 'hummocks']) bake('alpine/' + name + '.jpg', name + '.png')

// Filter each slice separately to avoid contamination by the next material.
for (const plane of ['color', 'normal', 'properties'])
  for (let row = 0; row < 4; row++)
    bake(
      'alpine/bank/' + plane + '.jpg',
      'bank-' + plane + '-' + row + '.jpg',
      'crop=1024:1024:0:' + 1024 * row + ',',
    )

for (const name of ['diff.jpg', 'nor_gl.jpg', 'surface.png'])
  bake('alpine/gravel/' + name, 'gravel-' + name)
