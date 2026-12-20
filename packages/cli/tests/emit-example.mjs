import * as api from '../src/index.ts'
import * as cli from '../src/cli.ts'
import { commandService } from '../examples/authoring.mjs'
import { authorEncounter } from '../examples/encounter.mjs'
import { authorInventory } from '../examples/inventory.mjs'
import { authorEquipment } from '../examples/equipment.mjs'
import { authorStockroom } from '../examples/stockroom.mjs'
import { authorGuild } from '../examples/guild.mjs'
import { authorFleet } from '../examples/fleet.mjs'
import { authorFactory } from '../examples/factory.mjs'

const examples = new Map([
  ['encounter', authorEncounter],
  ['inventory', authorInventory],
  ['equipment', authorEquipment],
  ['stockroom', authorStockroom],
  ['guild', authorGuild],
  ['fleet', authorFleet],
  ['factory', authorFactory],
])
const author = examples.get(process.argv[2])
if (!author) throw Error('Expected an example name')
const declaration = await author(commandService(api, cli))
console.log(JSON.stringify(declaration, null, 2))
