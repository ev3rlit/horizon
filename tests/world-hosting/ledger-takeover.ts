// A second process observes committed rows, then retries the unacknowledged delivery.
import { DatabaseSync } from 'node:sqlite'
import { sqliteStore } from '../../packages/engine/src/persistence/sqlite'
import { take } from './h2-fixed'
import { durablePlan } from './durable'
import { receiver } from './receiver'

const db = new DatabaseSync(process.argv[2])
const query = db.prepare(`SELECT revision,
 json_extract(data,'$.ownerTerm') AS term, json_array_length(data,'$.state.outbox') AS pending,
 json_extract(data,'$.state.acknowledged') AS acknowledged,
 json_extract(data,'$.state.world.clock.steps') AS steps,
 json_extract(data,'$.state.participants[0].accepted') AS accepted,
 json_extract(data,'$.state.participants[0].finalized') AS finalized,
 json_extract(data,'$.state.world.simulation.base[0]') AS stock,
 json_extract(data,'$.state.world.simulation.base[1]') AS cash,
 json_extract(data,'$.state.world.simulation.base[2]') AS items,
 (SELECT COUNT(*) FROM shipments WHERE slot='Shop') AS payments,
 (SELECT delivered FROM quantities WHERE slot='Shop') AS delivered
 FROM everlight_saves WHERE slot='hosting/rooms/Shop'`)
const read = () => query.get()
try {
  const before = read()
  const owner = take(
    await durablePlan().openDurable('persistent', 'Shop', {
      store: take(sqliteStore(db)),
      mode: 'resume',
    }),
  )
  try {
    const replayed = take(await owner.flush(receiver(db)))
    console.log(JSON.stringify({ before, after: read(), replayed }))
  } finally {
    take(await owner.close())
  }
} finally {
  db.close()
}
