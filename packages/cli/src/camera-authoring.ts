import { composeWorld, override, worldSchema, type World } from './core.js'
import { camera, setKey } from './core-camera.js'
import { authoredPose, cameraSample, cameraTrack } from './camera-frame.js'
import { cameraSource, conditions, selector } from './camera-source.js'
import { readFile } from './contracts.js'
import { comparisonInputs, located, readOperand } from './input.js'
import { overlaidSource } from './locations.js'
import { inputFile, reject } from './protocol.js'
import { operation } from './registry.js'

function link(world: World, keys: World['camera']) {
  return composeWorld(world.name, world, override(camera(keys)))
}

export const composeCamera = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Apply a path, a saved view, or a pose at a selected frame to a copy of the world',
  args: selector.extend({
    with: inputFile('Replacement camera path (- for stdin)').optional(),
    pose: inputFile('Pose to insert or update at the selected time (- for stdin)').optional(),
  }),
  conditions: [
    ...conditions,
    {
      when: 'pose',
      then: { oneOf: ['at', 'frame'], exclude: ['with', 'bookmark'] },
      otherwise: { oneOf: ['bookmark', 'with'], exclude: ['at', 'frame'] },
    },
  ],
  result: worldSchema,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const { doc, world } = await cameraSource(files, args)
    if (args.with) {
      const path = await readOperand(files, args.with, 'with')
      const keys = path.interpret(cameraTrack.parse)
      // A shorter path can invalidate a bookmark in the original file.
      const diagnose = overlaidSource(doc.diagnose, ['camera'], path.diagnose)
      return located(diagnose, () => link(world, keys))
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
      return link(world, keys)
    })
  },
})
