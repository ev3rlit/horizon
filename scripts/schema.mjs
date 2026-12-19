import { worldSchema } from 'everlight-engine/core'
import { writeFile } from 'node:fs/promises'
await writeFile(
  'docs/world.schema.json',
  JSON.stringify(worldSchema.toJSONSchema({ io: 'input' }), null, 2) + '\n',
)
