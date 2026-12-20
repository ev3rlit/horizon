// Invoked by a separate Node process. No dependency on Electron or the editor.
import { readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync } from 'node:fs'
const [operation, path, next] = process.argv.slice(2)
switch (operation) {
  case 'write':
    writeFileSync(path, readFileSync(0))
    break
  case 'move':
    renameSync(path, next)
    break
  case 'mkdir':
    mkdirSync(path)
    break
  case 'remove':
    unlinkSync(path)
    break
  default:
    throw Error('unknown fixture operation')
}
console.log(process.pid)
