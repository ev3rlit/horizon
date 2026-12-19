import { z } from 'zod'
import {
  compileNetworkResult,
  network,
  networkSchema,
  replicatedFields,
  replicationContractSchema,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import {
  checkOperands,
  located,
  readOperand,
  readSource,
  source,
  type Diagnose,
  type Source,
} from './input.js'
import { overlaidSource, remapSource } from './locations.js'
import { gameInput, programSource } from './program.js'
import { reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

export async function readNetwork(env: Environment, args: Source) {
  const input = await readSource(env, args)
  return input.interpret((value) => unwrap(compileNetworkResult(value)))
}

/** Contracts constrain the server's explicit field list. Installation never
 * copies a requested field into that list. Network assembly and linking use
 * only the public composition and validation boundaries. */
export const composeNetwork = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Link a game or domain to fields, action grants and replication contracts',
  args: z.strictObject({
    ...gameInput,
    with: text.describe('Explicit replication fields for a game (- for stdin)').optional(),
    contract: text.describe('Plugin requirements, without adding fields (- for stdin)').optional(),
    grants: text.describe('Explicit action grants for individual peers (- for stdin)').optional(),
    passThrough,
  }),
  result: networkSchema,
  async run({ env }, args) {
    if (args.plugins && !args.with)
      reject('input.conflict', ['arguments', 'plugins'], '합성할 게임에 복제 필드를 지정하세요.')
    if (!args.with && !args.contract && !args.grants)
      reject(
        'input.required',
        ['arguments', 'with'],
        '게임의 복제 필드 또는 네트워크에 추가할 계약이나 권한을 지정하세요.',
      )
    checkOperands(args, { with: args.with, contract: args.contract, grants: args.grants })
    let base: z.output<typeof networkSchema>, diagnose: Diagnose
    if (args.with) {
      const input = await readSource(env, args)
      const raw = input.value
      const kind =
        raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'domain' ? 'domain' : 'game'
      const game = await programSource(env, args, input, kind)
      const mapped = await readOperand(env, args.with, 'with')
      const fields = mapped.interpret(networkSchema.shape.fields.parse)
      diagnose = overlaidSource(game.diagnose, ['fields'], mapped.diagnose)
      base = located(diagnose, () => network(game.kind === 'domain' ? game.ir : game.plan.ir, fields))
    } else {
      const host = await readSource(env, args)
      base = host.interpret(networkSchema.parse)
      diagnose = host.diagnose
    }
    if (args.grants) {
      const input = await readOperand(env, args.grants, 'grants')
      const grants = input.interpret(networkSchema.shape.grants.unwrap().parse)
      const offset = base.grants?.length ?? 0
      diagnose = remapSource(diagnose, input.diagnose, ([key, index, ...path]) =>
        key === 'grants' && typeof index === 'number' && index >= offset
          ? [index - offset, ...path]
          : undefined,
      )
      base = located(diagnose, () => network(base, grants))
    }
    if (args.contract) {
      const requirements = await readOperand(env, args.contract, 'contract')
      const contract = requirements.interpret(replicationContractSchema.parse)
      diagnose = overlaidSource(
        diagnose,
        ['contracts', base.contracts?.length ?? 0],
        requirements.diagnose,
      )
      base = located(diagnose, () => network(base, contract))
    }
    return located(diagnose, () => unwrap(compileNetworkResult(base)).ir)
  },
})

const contract: Resource = {
  kind: 'replication-contract',
  aliases: ['replication-contracts'],
  summary: 'Plugin requirements for network compilation',
  schemas: { 'replication-contract': replicationContractSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a contract declaration before linking to a server',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        replicationContractSchema,
        z.strictObject({
          valid: z.literal(true),
          id: replicationContractSchema.shape.id,
          version: replicationContractSchema.shape.version,
          replicated: z.int(),
          localOnly: z.int(),
        }),
      ]),
      async run({ env }, args) {
        const value = (await readSource(env, args)).interpret(replicationContractSchema.parse)
        if (args.passThrough) return value
        const replicated = replicatedFields(value).length
        return {
          valid: true,
          id: value.id,
          version: value.version,
          replicated,
          localOnly: value.fields.length - replicated,
        }
      },
    }),
  ],
}
const fields: Resource = {
  kind: 'replication-field',
  aliases: ['replication-fields'],
  summary: 'Fields requested for replication by a contract',
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'Extract requested replication fields without local-only requirements',
      args: z.strictObject({ ...source, passThrough }),
      result: z.array(networkSchema.shape.fields.element),
      async run({ env }, args) {
        return replicatedFields((await readSource(env, args)).interpret(replicationContractSchema.parse))
      },
    }),
  ],
}
export const replicationResources = [contract, fields]
