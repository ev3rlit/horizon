// Create only new, disposable projects. Use the same engine declarations
// that the visual rule editor and the headless player consume.
import { mkdir, mkdtemp, writeFile, copyFile, constants } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { stringify } from 'yaml'
import { defineWorld } from '../../../src/engine/world.ts'
import * as dsl from '../../../src/engine/composition/index.ts'
import { ability,damage } from '../../../src/engine/gameplay/ability.ts'
import boreal from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { manifest, manifestName } from './forest-lab.mjs'

const folder = process.argv[2]
const root = folder
  ? resolve(process.env.INIT_CWD || process.cwd(), folder)
  : await mkdtemp(join(tmpdir(), 'everlight-panels-'))
if (folder) await mkdir(root)
const { simulation, ...landscape } = boreal
const current = dsl.ref('Hull',['current'])
const maximum = dsl.ref('Hull',['maximum'])
const Hull = dsl.component('Hull',dsl.struct(
  dsl.property('current',{type:'number',min:0}),
  dsl.property('maximum',{type:'number',exclusiveMin:0}),
  dsl.property('ratio',{type:'number',computed:dsl.divide(current,maximum)}),
  dsl.constraint(dsl.not(dsl.above(current,maximum))),
))
const Vessel = dsl.entity('Vessel',Hull,dsl.values(Hull,{current:100,maximum:150}))
const amount = dsl.field('amount',dsl.numberInput(Number.MIN_VALUE,Number.MAX_VALUE))
const impact = dsl.system('Collision',dsl.matching('Hull'),
  dsl.rule('collision',dsl.when(dsl.targeted(dsl.event('impact',amount)),
    ability(damage(current,dsl.payload(amount)),dsl.emit('Damaged',current)))))
const game = dsl.game(dsl.entity('Skiff',Vessel),dsl.entity('Raft',Vessel),impact)
const examples = [
  {
    folder: 'A',
    name: 'Project A',
    file: 'worlds/valley.world.yaml',
    world: { ...landscape, name: 'Valley' },
  },
  {
    folder: 'B',
    name: 'Project B',
    file: 'worlds/harbor.world.json',
    world: { ...landscape, name: 'Harbor', simulation: { game, bindings: [] } },
  },
]
const json = (value) => JSON.stringify(value, null, 2) + '\n'
for (const { folder, name, file, world } of examples) {
  const dir = join(root, folder)
  await mkdir(dir)
  await mkdir(join(dir, 'worlds'))
  const project = {
    ...manifest,
    id: 'panel-lab-' + folder.toLowerCase(),
    name,
    entrypoints: { world: file },
  }
  const validated = defineWorld(world)
  const data = file.endsWith('.yaml')
    ? stringify(validated, { lineWidth: 0, aliasDuplicateObjects: false })
    : json(validated)
  await writeFile(join(dir, file), data, { flag: 'wx' })
  await writeFile(join(dir, manifestName), json(project), { flag: 'wx' })
}
const kit = 'vitals.library.yaml'
await copyFile(new URL('../examples/' + kit, import.meta.url), join(root, kit), constants.COPYFILE_EXCL)
console.log(root)
