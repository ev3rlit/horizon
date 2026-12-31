// A different host name, round-trip through the document format and register
// independent assets/fields in the opposite order. Keep placement order (ID space).
import { render } from '@everlight/rendering'
import { captureFrame, restoreFrame } from '@everlight/rendering/offline'
export function recompose(frame) {
  const saved = captureFrame(frame)
  const scene = saved.scene
  const doc = render.parse(render.serialize(scene.document))
  const spatial = (f) => f.implementations.some((i) => i.modules?.some((m) => m.field))
  const registrations = doc.features.filter(spatial).reverse()
  let at = 0
  scene.document = render.parse(
    render.serialize({
      ...doc,
      id: 'replica',
      materials: [...doc.materials].reverse(),
      features: doc.features.map((f) => (spatial(f) ? registrations[at++] : f)),
    }),
  )
  scene.world.id = 'renamed'
  scene.world.revision++
  for (const k of ['surfaces', 'textures', 'meshes']) scene.world[k].reverse()
  const rebuilt = restoreFrame(saved)
  if (rebuilt.sourceKey !== frame.sourceKey || rebuilt.viewKey !== frame.viewKey)
    throw Error('Registration affected scene identity')
  return rebuilt
}
