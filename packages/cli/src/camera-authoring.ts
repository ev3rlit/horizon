import { z } from 'zod'
import { composeWorld, override, worldSchema, type World } from './core.js'
import { camera, setKey } from './core-camera.js'
import { authoredPose, cameraFields, cameraSample, cameraTrack } from './camera-frame.js'
import { cameraSource, conditions, input } from './camera-source.js'
import { readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, type SourceDocument } from './input.js'
import { overlaidSource } from './locations.js'
import { inputFile, reject, type Environment } from './protocol.js'
import { operation } from './registry.js'

export function linkCamera(world: World, keys: World['camera']) {
  return composeWorld(world.name, world, override(camera(keys)))
}

export const cameraChange = z.strictObject({
  ...cameraFields,
  with: inputFile('Replacement camera path (- for stdin)').optional(),
  pose: inputFile('Pose to insert or update at the selected time (- for stdin)').optional(),
})
export const cameraChoices = {
  when: 'pose',
  then: { oneOf: ['at', 'frame'], exclude: ['with', 'bookmark'] },
  otherwise: { oneOf: ['bookmark', 'with'], exclude: ['at', 'frame'] },
}

export async function changedCamera(
  files: Environment,
  doc: SourceDocument,
  world: World,
  args: z.infer<typeof cameraChange>,
) {
  if (args.with) {
    const path = await readOperand(files, args.with, 'with')
    const keys = path.interpret(cameraTrack.parse)
    // A shorter path can invalidate a bookmark in the original file.
    const diagnose = overlaidSource(doc.diagnose, ['camera'], path.diagnose)
    return located(diagnose, () => linkCamera(world, keys))
  }
  const view = cameraSample(world, args)
  const extra = args.pose ? await readOperand(files, args.pose, 'pose') : undefined
  const position = extra ? extra.interpret(authoredPose.parse) : view.pose
  const keys = structuredClone(world.camera)
  return located(doc.diagnose, () => {
    try {
      // Use the same rounding, replacement distance and track limit as Studio.
      setKey(keys, view.time, position)
    } catch (error) {
      if (!(error instanceof Error)) throw error
      reject('camera.key', ['camera'], error.message, { frame: view.frame, keys: keys.length })
    }
    return linkCamera(world, keys)
  })
}

export const composeCamera = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Apply a path, a saved view, or a pose at a selected frame to a copy of the world',
  args: input.extend(cameraChange.shape),
  conditions: [...conditions, cameraChoices],
  result: worldSchema,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const { doc, world } = await cameraSource(files, args)
    return changedCamera(files, doc, world, args)
  },
})
