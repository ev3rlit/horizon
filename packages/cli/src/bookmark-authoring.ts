import { composeWorld, override, worldSchema, type World } from './core.js'
import { makeBookmark, bookmarks, frames, type Bookmark } from './core-camera.js'
import { bookmark, bookmarkList, cameraSample, cameraTrack } from './camera-frame.js'
import { cameraSource, conditions, input, selection, selector } from './camera-source.js'
import { readFile } from './contracts.js'
import { comparisonInputs, located, readOperand } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile } from './protocol.js'
import { operation } from './registry.js'

const pose = cameraTrack.element.omit({ at: true })
const views = orderedParts(bookmark, bookmarkList)

function append(world: World, added: Bookmark[]) {
  if (!added.length) return world
  const section = bookmarks(world.bookmarks ?? [], added)
  return composeWorld(world.name, world, world.bookmarks ? override(section) : section)
}

export const bookmarkRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Declare a saved view from a path sample, recalled camera or supplied pose',
    args: selector.extend({
      label: bookmark.shape.label.optional(),
      reference: bookmark.shape.reference,
      pose: inputFile('Camera pose to save at the selected time (- for stdin)').optional(),
    }),
    conditions: [...selection, { when: 'pose', then: { exclude: ['bookmark'] } }],
    result: bookmark,
    async run({ env, command }, args) {
      const files = comparisonInputs(env)
      const { world, doc } = await cameraSource(files, args)
      const view = cameraSample(world, args)
      const extra = args.pose ? await readOperand(files, args.pose, 'pose') : undefined
      const position = extra ? extra.interpret(pose.parse) : view.pose
      const id = command.resource.id!
      const mark = makeBookmark(id, args.label ?? id, frames(view.frame), {
        ...position,
        ...(args.reference && { reference: args.reference }),
      })
      // The engine checks the destination's timeline, focus, total count and
      // shared namespace. Never attribute the generated ID to the world file.
      const create = () => append(world, [mark]).bookmarks!.at(-1)!
      if (!extra) return create()
      const diagnose = orderedOrigins('bookmarks', doc, world.bookmarks?.length ?? 0, false, extra)
      return located(
        (error) =>
          diagnose(error).filter((site) => ['eye', 'target', 'fov'].includes(String(site.path[2]))),
        create,
      )
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append one bookmark or an ordered list and return the linked world',
    args: input.extend({ with: inputFile('Bookmark or ordered list of bookmarks (- for stdin)') }),
    conditions,
    result: worldSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const { doc, world } = await cameraSource(files, args)
      const extra = await readOperand(files, args.with, 'with')
      const added = views.read(extra)
      const diagnose = orderedOrigins('bookmarks', doc, world.bookmarks?.length ?? 0, false, extra)
      return located(diagnose, () => append(world, added))
    },
  }),
]
