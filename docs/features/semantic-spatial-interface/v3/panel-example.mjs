// Run as an ESM consumer in packages/editor. The only input is the public API.
import { definePanel, exportKit } from '@everlight/editor/project'

const reading = (id, label, source, field) => ({
  id,
  label,
  kind: 'value',
  binding: { source, field },
})
const watch = definePanel({
  id: 'spire-weather',
  title: '첨탑과 하늘',
  size: [360, 360],
  rows: [
    reading('height', '선택 높이', 'feature', 'height'),
    reading('clouds', '구름량', 'parameter', 'environment.clouds'),
    {
      id: 'haze',
      label: '안개',
      kind: 'number',
      step: 0.01,
      binding: { source: 'parameter', field: 'environment.haze' },
    },
  ],
})
console.log(JSON.stringify(exportKit({ definitions: [watch] }), null, 2))
