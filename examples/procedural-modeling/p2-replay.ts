// Headless replay. No browser or GPU is created by this command.
import { corridor, styledCrate } from './corridor.js'
import { bakeCover } from './cover.js'
import { cpuSamples } from './p2-probes.js'
import { corridorCamera, p2Size } from './p2-scene.js'
import { workshopV2 } from '../../packages/engine/src/modeling/index.js'

const [mode = '--summary', seedText = '42', poseText = '0', budget = 'high'] = process.argv.slice(2)
if (mode === '--cpu') {
  for (const seed of [42, 43])
    for (const pose of [0, 1] as const) {
      const { artifact } = corridor({ seed, pose, budget: 'high' })
      for (const row of cpuSamples(artifact, seed, pose)) console.log(JSON.stringify(row))
    }
} else if (mode === '--crate') {
  console.log(JSON.stringify(styledCrate().source))
} else {
  const seed = Number(seedText),
    pose = Number(poseText)
  if (
    ![42, 43].includes(seed) ||
    (pose !== 0 && pose !== 1) ||
    (budget !== 'low' && budget !== 'high') ||
    !['--summary', '--source'].includes(mode)
  )
    throw Error('Usage: p2-replay.ts [--cpu | --crate | --summary | --source] [42|43] [0|1] [high|low]')
  const { source, sites, collision, artifact } = corridor({ seed, pose, budget })
  if (mode === '--source') console.log(JSON.stringify(source))
  else {
    const { width, height, coverage } = bakeCover()
    console.log(
      JSON.stringify(
        {
          id: source.id,
          definition: workshopV2.contentId,
          seed,
          pose,
          budget,
          camera: corridorCamera,
          size: p2Size,
          placements: artifact.instances.length,
          sharedMeshes: artifact.meshes.length,
          attachments: collision.attachments,
          decisions: sites,
          samples: cpuSamples(artifact, seed, pose).length,
          crateTexture: { width, height, coverage },
        },
        null,
        2,
      ),
    )
  }
}
