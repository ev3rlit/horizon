import { author, millimetres } from '../author.mts'
import { talusAssembly, talusProject, talusBars, type Assembly } from './authoring.ts'

await author<Assembly | 'bars'>({
  id: 'talus',
  stages: ['chassis', 'cab', 'body', 'finish', 'bars'],
  open(stage) {
    if (stage === 'bars') throw Error('live.empty')
    return talusProject(stage)
  },
  extend: (source, stage) => (stage === 'bars' ? talusBars(source) : talusAssembly(source, stage)),
  adjustments: {
    length: (amount) => ({ bedLength: millimetres(amount) }),
    shorten: (amount = 300, values) => ({ bedLength: values.bedLength - amount }),
  },
})
