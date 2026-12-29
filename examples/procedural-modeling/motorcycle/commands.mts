import { replaceModelFunction } from 'everlight-engine/modeling'
import { upholsteredSaddle } from './upholstery.ts'
import { author, millimetres } from '../author.mts'
import { ember, motorcycle, extendMotorcycle, motorcycleProject, type Stage } from './design.ts'

export function assemble(partition: 'sections' | 'each') {
  return author<Stage>({
    id: motorcycle.root.id,
    stages: partition === 'each' ? [] : ember.map((row) => row.id as Stage),
    composition: { assembly: motorcycle, sections: ember, partition },
    open: motorcycleProject,
    extend: extendMotorcycle,
    edits: {
      upholster: (source) =>
        replaceModelFunction(source, motorcycle.alias, 'saddle', upholsteredSaddle()),
    },
    adjustments: {
      saddle: (amount) => ({ saddleHeight: millimetres(amount) }),
      lamp: (amount) => ({ lampHeight: millimetres(amount) }),
    },
  })
}
