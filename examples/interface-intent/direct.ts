// Run this entry against either build. Neither domain imports the optional Interface module.
import { directScout } from './scout-domain.js'
import { directShop } from './shop-network.js'

const cases = [
  [40, 100, 1],
  [50, 100, 1],
  [50, 120, 1],
  [50, 100, 0],
]
const recovery = cases.map(([hp, max, potions]) => directScout(hp, max, potions))
console.log(JSON.stringify({ recovery, purchase: directShop() }))
