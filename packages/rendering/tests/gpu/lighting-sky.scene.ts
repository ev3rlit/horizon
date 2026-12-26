import { imageBasedLighting } from '../../src/features'
import type { RenderScene } from '../../src/host'
import base, { skyDocument } from './lighting-numbers.scene'

export default { ...base, document: skyDocument(imageBasedLighting()) } satisfies RenderScene
