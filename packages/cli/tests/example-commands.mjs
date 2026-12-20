import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Exercise real file and stdin arguments. In the consumer, each step runs
// the installed executable. No prepared game is an input to this recipe.
export function exampleCommands(dir, cli, prefix) {
  let next = 0
  return async (argv, operands = {}) => {
    const args = [...argv]
    let body = ''
    for (const [name, value] of Object.entries(operands)) {
      if (name === '-') body = JSON.stringify(value)
      else {
        const index = args.indexOf(name)
        assert.notEqual(index, -1, name)
        const file = prefix + '-part-' + next++ + '.json'
        await writeFile(join(dir, file), JSON.stringify(value), { flag: 'wx' })
        args[index] = file
      }
    }
    return (await cli(args, 0, body)).value
  }
}
