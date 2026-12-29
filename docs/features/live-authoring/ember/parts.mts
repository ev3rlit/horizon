// Preserve the original recording commands while using the same declaration as the stage author.
import { assemble } from '../../../../examples/procedural-modeling/motorcycle/commands.mts'
if (process.argv[3] === 'add' && process.argv[4]) process.argv.splice(3, 2, '+' + process.argv[4])
await assemble('each')
