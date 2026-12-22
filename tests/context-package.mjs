// Copied into a clean consumer. All imports and schema URLs must resolve there.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { standardSchemas } from 'everlight-engine/schemas'
import { screenBindingsSchema } from 'everlight-engine/ui'
import { contextSchema, contextProfileSchema } from 'everlight-engine/context'
import {
  contextDocumentSchema,
  contextReportSchema,
  toolRequestSchema,
} from 'everlight-engine/context-tools'
import { catalogSchema, translationSheetSchema } from 'everlight-engine/localization'
import { contextReplicationSchema, contextScheduleSchema } from 'everlight-engine/network'

const contracts = {
  screenBindings: screenBindingsSchema,
  contextProgram: contextSchema,
  context: contextDocumentSchema,
  contextProfile: contextProfileSchema,
  contextRequest: toolRequestSchema,
  contextReport: contextReportSchema,
  translationCatalog: catalogSchema,
  translations: translationSheetSchema,
  contextReplication: contextReplicationSchema,
  contextSchedule: contextScheduleSchema,
}
for (const [name, schema] of Object.entries(contracts)) {
  assert.equal(standardSchemas.validator(name), schema)
  const path = new URL(import.meta.resolve('everlight-engine/schemas/' + name + '.json'))
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), schema.toJSONSchema({ io: 'input' }), name)
}
console.log('Verified', Object.keys(contracts).length, 'installed context and localization contracts')
