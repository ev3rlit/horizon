import {
  worldSchema,
  gameSchema,
  replaySchema,
  recordingSchema,
  errorSchema,
  changeSchema,
  snapshotSchema,
} from 'everlight-engine/core'
import {
  failureReportSchema,
  eventBatchSchema,
  deliveryReportSchema,
} from 'everlight-engine/composition'
import { domainSchema, meterSchema, motionSchema } from 'everlight-engine/domains'
import { intentSchema, editSchema } from 'everlight-engine/intent'
import { networkSchema, protocolSchema, roomSchema } from 'everlight-engine/network'
import { behaviorSchema } from 'everlight-engine/ai'
import { persistenceSchema, saveSchema } from 'everlight-engine/persistence'
import { pluginSchema, pluginLockSchema } from 'everlight-engine/plugins'
import { streamingSchema } from 'everlight-engine/streaming'
import { trialsSchema, trialReportSchema } from 'everlight-engine/trials'
import { measureSchema } from 'everlight-engine/units'
import { signalsSchema } from 'everlight-engine/signals'
import { musicSchema, soundtrackSchema } from 'everlight-engine/audio'
import { vfxSchema, vfxSequenceSchema, emissionSchema } from 'everlight-engine/vfx'
import { inspectorSchema } from 'everlight-engine/inspection'
import { fieldSchema, surfaceSchema } from 'everlight-engine/field'
import {
  blendTreeSchema,
  clipSchema,
  trackSchema,
  playheadSchema,
  skeletonSchema,
  rigSchema,
} from 'everlight-engine/animation'
import { uiSchema } from 'everlight-engine/ui'
import { taskSchema } from 'everlight-engine/tasks'
import { clockSchema } from 'everlight-engine/time'
import { bundleSchema, querySchema } from 'everlight-engine/game-data'
import { scenarioSchema } from 'everlight-engine/scenario'
import { writeFile } from 'node:fs/promises'
for (const [name, schema] of Object.entries({
  world: worldSchema,
  game: gameSchema,
  replay: replaySchema,
  recording: recordingSchema,
  batch: eventBatchSchema,
  delivery: deliveryReportSchema,
  clock: clockSchema,
  bundle: bundleSchema,
  query: querySchema,
  scenario: scenarioSchema,
  error: errorSchema,
  failures: failureReportSchema,
  changes: changeSchema,
  snapshot: snapshotSchema,
  task: taskSchema,
  domain: domainSchema,
  meter: meterSchema,
  motion: motionSchema,
  intent: intentSchema,
  edit: editSchema,
  network: networkSchema,
  protocol: protocolSchema,
  room: roomSchema,
  behavior: behaviorSchema,
  persistence: persistenceSchema,
  save: saveSchema,
  plugins: pluginSchema,
  pluginLock: pluginLockSchema,
  streaming: streamingSchema,
  trials: trialsSchema,
  trialReport: trialReportSchema,
  measure: measureSchema,
  signals: signalsSchema,
  music: musicSchema,
  soundtrack: soundtrackSchema,
  vfx: vfxSchema,
  vfxSequence: vfxSequenceSchema,
  emission: emissionSchema,
  inspector: inspectorSchema,
  field: fieldSchema,
  surface: surfaceSchema,
  track: trackSchema,
  clip: clipSchema,
  blendTree: blendTreeSchema,
  playhead: playheadSchema,
  skeleton: skeletonSchema,
  rig: rigSchema,
  ui: uiSchema,
}))
  await writeFile(
    'docs/' + name + '.schema.json',
    JSON.stringify(schema.toJSONSchema({ io: 'input' }), null, 2) + '\n',
  )
