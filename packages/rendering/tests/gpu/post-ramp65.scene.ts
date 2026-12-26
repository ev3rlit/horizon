import { toneMapping } from '../../src/features'
import { postScene } from './post.kit'
import { ramp, size } from './post-ramp.scene'

export default postScene('post.ramp65', size, [ramp, toneMapping({ dither: false, table: 65 })])
