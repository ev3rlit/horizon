/** Child process: judge one authored module inside the pristine workspace. */
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { judgeModule } from './judge.js'
import { selectTasks } from './tasks.js'

const [id, solution, output] = process.argv.slice(2)
const [task] = selectTasks([id])
writeFileSync(output, JSON.stringify(await judgeModule(task, pathToFileURL(solution).href)))
// An authored module may leave timers behind.
process.exit(0)
