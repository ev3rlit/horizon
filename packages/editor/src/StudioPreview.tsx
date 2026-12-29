import { useMemo, useState } from 'react'
import type { MaterialTile, MaterialTransfer } from '@everlight/rendering/material'
import { mapsFromTile } from '../../../examples/rendering/materials/sphere/bake'
import { studioDefaults } from '../../../examples/rendering/materials/sphere/studio'
import { SphereView } from './SphereView'

export default function StudioPreview({
  tile,
  extentM,
  optics,
}: {
  tile: MaterialTile
  extentM: readonly [number, number]
  optics?: MaterialTransfer
}) {
  const [settings, set] = useState(studioDefaults)
  const maps = useMemo(() => mapsFromTile(tile, extentM), [tile, extentM])
  return (
    <SphereView
      maps={maps}
      optics={optics}
      settings={settings}
      change={(v) => set((s) => ({ ...s, ...v }))}
    />
  )
}
