import { registerWorldDriver } from 'everlight-engine/worlds'
import { driverFor } from 'engine-internal/worlds/resident.js'
import { villageDriver } from 'lab/driver.ts'

// Same calculations, state, and publications. Forty extra complete reads on one owner.
export const skewDriver = { id: 'skewVillage', version: 1 }
const normal = driverFor(villageDriver)
registerWorldDriver({
  ...skewDriver,
  step(arg) {
    if (arg.world.id === 'Village1')
      for (let n = 0; n < 40; n++) normal.project({ ...arg, name: 'maps', state: arg.previous })
    return normal.step(arg)
  },
  project: normal.project,
})
