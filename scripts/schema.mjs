import { writeFile } from 'node:fs/promises'
import { standardSchemas } from 'everlight-engine/schemas'

for (const { id: name } of standardSchemas.entries) {
  const schema = standardSchemas.json(name)
  if (!schema.ok) throw Error(JSON.stringify(schema.error))
  await writeFile('docs/schemas/' + name + '.schema.json', JSON.stringify(schema.value, null, 2) + '\n')
}
