/**
 * Share worker capacity across independent world and execution hosts.
 * @module
 */
import { z } from 'zod'
/** A point-in-time accounting record. Live handles and worker ports are never serialized. */
export const cpuUsageSchema = z.strictObject({
  used: z.int().min(0).max(16),
  retiring: z.int().min(0).max(16),
  pending: z.int().min(0).max(16),
  bytes: z
    .int()
    .min(0)
    .max(256 * 1024 * 1024),
})
declare const cpu: unique symbol
/** Occupied and retiring workers are both charged against the root capacity. */
export type CpuUsage = Readonly<z.infer<typeof cpuUsageSchema>>
/** A host-owned budget. Closing the root revokes all outstanding borrowers. */
export type CpuPool = Readonly<{
  [cpu]: true
  size: number
  inspect(): CpuUsage
  close(): Promise<void>
}>

export {
  policySchema,
  compose,
  reserve,
  limit,
  scale,
  fixed,
  serial,
  parallel,
  available,
  adaptive,
  roundRobin,
  balance,
  throughput,
  lowLatency,
  algorithm,
  register,
  type Rule,
  type Policy,
  type Part,
  type AlgorithmBinding,
  type Facts,
} from './policy.js'
export { fresh, reuse, type Lifetime } from './platform.js'
