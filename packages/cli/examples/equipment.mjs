import { printExample } from './authoring.mjs'
import { itemGames } from './inventory.mjs'

export async function authorEquipment(run) {
  return (await itemGames(run)).equipment()
}

if (import.meta.main) await printExample(authorEquipment)
