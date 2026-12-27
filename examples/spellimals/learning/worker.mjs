// Deployment workers start with an empty execArgv. Resolve the example's TS from here.
import { register } from 'tsx/esm/api'
register()
export const { openWorkerRoom } = await import('./worker.ts')
