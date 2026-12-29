import { author, millimetres } from '../author.mts'
import { extendMotorcycle, motorcycleProject, type Stage } from './design.ts'

await author<Stage>({
  id: 'ember',
  stages: ['wheels', 'frame', 'engine', 'body', 'finish'],
  open: motorcycleProject,
  extend: extendMotorcycle,
  adjustments: {
    saddle: (amount) => ({ saddleHeight: millimetres(amount) }),
    lamp: (amount) => ({ lampHeight: millimetres(amount) }),
  },
})
