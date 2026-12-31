// Write only the agreed triangles and original numeric inputs. No product hit,
// light distribution, material samples, shading code or random tables cross this boundary.
import { closeSync, openSync, writeSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { scanFrame } from '../../../../../examples/rendering/spatial-scan/offline.ts'
import { roomFrame } from '../../../../../examples/rendering/demos/reference/offline.ts'
import { freezeFrame } from '../../../src/offline/index.ts'
import { dataOf, linkFrame } from '../../../src/offline/frame.ts'
import { displaceWorld } from '../../../src/offline/geometry.ts'
import { cuts } from '../../../src/offline/geometry/displace.ts'

const [destination, ...shots] = process.argv.slice(2)
import { read } from '../metrics.mjs'
const { views } = read('shots')
const d06 = read('d06')
const sha = a => createHash('sha256').update(a).digest('hex')
for (const name of shots) {
  const i = ['structure', 'desert', 'detail', 'room'].indexOf(name)
  assert(i >= 0)
  const frame = i === 3 ? freezeFrame(roomFrame('red'), { time: 0, diffuse: true })
    : scanFrame(i === 0 ? 0 : 1, { detail: i === 2 })
  const { scene } = dataOf(frame)
  const { camera } = scene
  if (i !== 3) {
    assert.deepEqual(camera, views[i].camera)
    assert.deepEqual(frame.size, views[i].size)
  }
  const world = displaceWorld(scene.world, linkFrame(frame).geometry)
  const meshes = world.meshes.filter(m => world.instances.some(v => v.mesh === m.id))
  const { instances } = world
  const pixels = []
  const areas = i === 3 ? { mask: d06.mask } : Object.fromEntries(
    Object.entries(views[i].roi).map(([key, [x,y,w,h]]) =>
      [key, Array.from({length:w*h}, (_,k) => (y+Math.floor(k/w))*frame.size[0]+x+k%w)]))
  for (const list of Object.values(areas)) pixels.push(...list)
  const file = join(destination, name + '.input')
  const fd = openSync(file, 'wx')
  const hash = createHash('sha256')
  function bytes(a) {
    hash.update(a)
    let offset = 0
    while(offset < a.byteLength) offset += writeSync(fd, a, offset, a.byteLength-offset)
  }
  const numbers = (...xs) => bytes(Float64Array.from(xs))
  numbers(1, i, ...frame.size, ...camera.position, ...camera.rotation, camera.fov, camera.near,
    pixels.length, meshes.length, instances.length)
  bytes(Uint32Array.from(pixels))
  const meshId = new Map(meshes.map((m,j)=>[m.id,j]))
  for (const m of meshes) {
    const cut = cuts.get(m)
    numbers(m.positions.length/3, m.indices.length/3, +!!m.uvs, +!!cut)
    bytes(m.positions)
    bytes(m.normals)
    if (m.uvs) bytes(m.uvs)
    bytes(Uint32Array.from(m.indices))
    if (cut) {
      bytes(cut.positions)
      numbers(cut.source.positions.length/3, cut.source.indices.length/3)
      bytes(cut.source.positions)
      bytes(Uint32Array.from(cut.source.indices))
    }
  }
  for (const v of instances) {
    const mat = world.surfaces.find(a => a.id === v.surface)
    const scale = v.scale ?? 1
    const key = Buffer.from(v.surface,'utf8')
    numbers(meshId.get(v.mesh), ...v.position, ...(v.rotation ?? [0,0,0,1]),
      ...(typeof scale === 'number' ? [scale,scale,scale] : scale),
      ...(mat.baseColor ?? [0,0,0,1]).slice(0,3), +(v.castShadow!==false), key.length)
    bytes(key)
  }
  closeSync(fd)
  const summary = {name,frame, sha256:hash.digest('hex'), pixels: pixels.length,
    areas:Object.fromEntries(Object.entries(areas).map(([key,v])=>[key,v.length])),
    meshCount:meshes.length, instances:instances.length, ids:sha(JSON.stringify(instances.map(a=>a.id)))}
  console.log(JSON.stringify(summary))
  writeFileSync(file+'.json', JSON.stringify(summary,null,2)+'\n')
}
