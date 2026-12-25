import { readFile } from 'node:fs/promises'
import { parseWorld, surfaceAt } from 'everlight-engine/core'
import { compileExample } from '../../examples/compile.mjs'
import { bins, skyline } from './profile.mjs'
import { sha } from '../sequence/store.mjs'

// Terrain profiles occupy 16 KiB per known site. Heights are in radians
// times 20000. The client converts them to slopes once after loading.
function pack(profile) {
  const raw = Buffer.alloc(2 * bins)
  for (let i = 0; i < bins; i++) raw.writeInt16LE(Math.round(Math.atan(profile[i]) * 20000), i * 2)
  return raw.toString('base64')
}
export const sites = ['03-krossa', '04-stokksnes', '05-landmannalaugar']
export async function captureSite(site) {
  if (!sites.includes(site)) throw new Error('지원하지 않는 지역입니다.')
  const source = await readFile('examples/studio/worlds/' + site + '.json', 'utf8')
  const world = parseWorld(source)
  const { terrain } = await compileExample(world)
  const water = world.water?.level ?? -Infinity
  const points = []
  function add(eye, label, frame = 0) {
    const [x, y, z] = eye
    const clearance = y - Math.max(surfaceAt(terrain, x, z), water)
    if (clearance < 0.25) throw Error('카메라가 지면에 너무 가깝습니다. ' + label)
    points.push({ eye, label, frame, clearance, packed: pack(skyline(terrain, eye, water)) })
  }
  for (const view of world.bookmarks) add(view.eye, view.label, view.frame)
  for (let i = 0; i < world.camera.length; i++) {
    const { eye, at } = world.camera[i]
    if (points.every((p) => Math.hypot(...p.eye.map((e, j) => e - eye[j])) > 1))
      add(eye, '경로 ' + at + '초', Math.round(at * 24))
  }
  function grid(xs, zs, height, label) {
    let n = 0
    for (const x of xs)
      for (const z of zs) {
        const y = Math.max(surfaceAt(terrain, x, z), water) + height
        add([x, y, z], label + ' ' + String(++n).padStart(2, '0'))
      }
  }
  if (site === '04-stokksnes') {
    grid([400, 800, 1050, 1220, 1400, 1600, 1800, 2050], [600, 900, 1200, 1500, 1800], 4.6, '해안')
  } else if (site === '03-krossa') {
    grid([-1250, -400, 250, 900, 1750], [-950, 0, 1400, 2500], 34, '계곡')
  } else {
    grid([-1500, -650, 50, 680, 1460], [-1300, -500, 520, 1150, 1800], 26, '고원')
  }
  return { site, world: JSON.parse(source), digest: sha(source), points }
}
