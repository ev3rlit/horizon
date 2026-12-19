import { parentPort, workerData } from 'node:worker_threads'
import { executeTrials } from './index.js'

parentPort?.postMessage(executeTrials(workerData))
