import type { Mesh, RenderWorld, Surface } from '@everlight/rendering/host'
import { fringe } from './fringe'
import { down } from './down'
import { joinLimbs } from './limbs'
import { splitDown } from './mantle'
import { bindBodyCoat, bindLegCoat, bindTailCoat } from './coat'

// Grooming belongs to the displayed rest pose. Reuse local meshes across
// changes to the light, camera and spot scale, never rebuild on a gesture.
const fringes = new WeakMap<Float32Array, Mesh>()
function hair(mesh: Mesh, joined: boolean) {
  const saved = fringes.get(mesh.positions)
  if (saved) return saved
  const next = fringe(mesh) ?? down(mesh, joined)
  if (next) fringes.set(mesh.positions, next)
  return next
}

export function groom(world: RenderWorld, neckLength = 565): RenderWorld {
  const skin = joinLimbs(world)
  const joined =
    skin !== world &&
    world.meshes.some((m) => m.id === 'forelegs_coat') &&
    !skin.meshes.some((m) => m.id === 'forelegs_coat')
  const meshes = skin.meshes.map((m) => bindBodyCoat(bindLegCoat(bindTailCoat(m))))
  const instances = skin.instances.slice()
  const surfaces: Surface[] = skin.surfaces.slice()
  for (const m of skin.meshes) {
    const down = hair(m, joined && m.id === 'barrel_coat')
    if (!down) continue
    const source = skin.instances.find((row) => row.mesh === m.id)!
    const parts = skin !== world && m.id === 'barrel_coat' ? splitDown(down, neckLength, joined) : [down]
    for (const tuft of parts) {
      meshes.push(bindBodyCoat(bindLegCoat(tuft)))
      const tinted = tuft.id.endsWith('_fringe')
      if (tinted) surfaces.push({ id: tuft.id, program: 'calfFringe', roughness: 0.94 })
      instances.push({
        ...source,
        id: tuft.id,
        mesh: tuft.id,
        surface: tinted ? tuft.id : source.surface,
        castShadow: false,
      })
    }
  }
  return { ...skin, meshes, instances, surfaces }
}
