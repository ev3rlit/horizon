import type { DatabaseSync } from 'node:sqlite'
import type { Delivery } from '../../packages/engine/src/hosting'

// The game already credited inventory. This external ledger records fulfillment.
// A stale writer cannot start a payment after another server claimed the room.
export function receiver(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS shipments(slot TEXT,rev INTEGER,idx INTEGER,body TEXT NOT NULL,
 PRIMARY KEY(slot,rev,idx)) STRICT;
 CREATE TABLE IF NOT EXISTS quantities(slot TEXT PRIMARY KEY, delivered INTEGER NOT NULL) STRICT;`)
  const owner = db.prepare(
    "SELECT json_extract(data,'$.ownerTerm') AS term FROM everlight_saves WHERE slot=?",
  )
  const read = db.prepare('SELECT body FROM shipments WHERE slot=? AND rev=? AND idx=?')
  const remember = db.prepare('INSERT INTO shipments VALUES(?,?,?,?)')
  const pay = db.prepare(
    'INSERT INTO quantities VALUES(?,?) ON CONFLICT(slot) DO UPDATE SET delivered=delivered+excluded.delivered',
  )
  return ({ slot, revision, index, output }: Delivery, term: number) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      if (owner.get('hosting/rooms/' + slot)?.term !== term) throw Error('stale owner')
      const seen = read.get(slot, revision, index),
        body = JSON.stringify(output)
      if (seen) {
        if (seen.body !== body) throw Error('different delivery')
      } else {
        remember.run(slot, revision, index, body)
        pay.run(slot, output.value)
      }
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
}
