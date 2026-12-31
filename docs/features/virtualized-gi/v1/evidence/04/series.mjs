// Pass one quoted, space-delimited argument list per batch. Only the named native runners are accepted.
import assert from 'node:assert/strict'
const commands = process.argv.slice(2)
for (const [n, command] of commands.entries()) {
  const [file, ...args] = command.split(' ')
  assert(['lab', 'matrix', 'product', 'original', 'room'].includes(file))
  assert(args.every((a) => /^[a-zA-Z0-9,-]+$/.test(a)))
  process.argv = [process.argv[0], new URL('./' + file + '.mjs', import.meta.url).pathname, ...args]
  console.log('batch', command)
  await import('./' + file + '.mjs?run=' + n)
}
