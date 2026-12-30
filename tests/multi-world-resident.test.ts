import assert from 'node:assert/strict'
import test from 'node:test'
import { nodeWorldPool } from '../packages/engine/src/worlds/node.js'
import { nodeCpuPool } from '../packages/engine/src/cpu/node.js'
import { residentCases } from './multi-world-resident.cases.js'

residentCases(test, assert, nodeWorldPool, (size) =>
  nodeCpuPool(size, new URL('../packages/engine/src/worlds/node-worker.ts', import.meta.url)),
)
