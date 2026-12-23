import { z } from 'zod'
import * as runtime from '../../../src/engine/declaration/index.js'
import { readFile, runFile } from './contracts.js'
import { standardSchemas } from './core-schemas.js'
import { readOperand, readSource, source } from './input.js'
import { inputFile, identifier, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

export function isRuntime(value: unknown) {
  return !!value && typeof value === 'object' && 'kind' in value && value.kind === 'runtime'
}
export function validateRuntime(input: unknown) {
  const plan = runtime.compile(input)
  return { valid: true, hash: plan.hash, instances: Object.keys(plan.ir.instances) }
}
export const runtimeResource: Resource = {
  kind: 'runtime',
  summary: 'Compile runtime declarations or run a program in one isolated session',
  schemas: {
    runtime: () => unwrap(standardSchemas.json('runtime')),
    'runtime-change': () => unwrap(standardSchemas.json('runtimeChange')),
    'runtime-operation': () => unwrap(standardSchemas.json('runtimeOperation')),
    'runtime-query': () => unwrap(standardSchemas.json('runtimeQuery')),
    'runtime-request': () => unwrap(standardSchemas.json('runtimeRequest')),
    'runtime-ability': () => unwrap(standardSchemas.json('runtimeAbility')),
  },
  operations: [
    ...(['validate', 'compile', 'explain'] as const).map((verb) =>
      operation({
        ...readFile,
        verb,
        summary: verb + ' a runtime declaration without starting worlds',
        ...(verb === 'explain' && { id: 'optional' as const, identifier }),
        args: z.strictObject(source),
        result: z.json(),
        async run({ env, command }, args) {
          const input = await readSource(env, args)
          return input.interpret((value) =>
            verb === 'validate'
              ? validateRuntime(value)
              : verb === 'compile'
                ? runtime.compile(value)
                : runtime.explain(value, command.resource.id),
          )
        },
      }),
    ),
    operation({
      ...readFile,
      verb: 'analyze',
      summary: 'Check an operation and show world and snapshot accesses before running',
      args: z.strictObject({
        ...source,
        operation: inputFile('One operation or a sequence or parallel group'),
      }),
      result: z.json(),
      async run({ env }, args) {
        const plan = (await readSource(env, args)).interpret(runtime.compile)
        return (await readOperand(env, args.operation, 'operation')).interpret((op) =>
          runtime.analyze(plan, op),
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'diff',
      summary: 'Compare normalized runtime declarations',
      args: z.strictObject({ ...source, against: inputFile('Second runtime declaration') }),
      result: z.json(),
      async run({ env }, args) {
        const input = await readSource(env, args)
        const other = await readOperand(env, args.against, 'against')
        return runtime.diff(input.interpret(runtime.normalize), other.interpret(runtime.normalize))
      },
    }),
    operation({
      ...runFile,
      verb: 'run',
      summary: 'Start worlds, run an optional JSON or YAML request list, and return observations',
      args: z.strictObject({
        ...source,
        program: inputFile('Ordered apply, execute, query or observe requests').optional(),
      }),
      result: z.json(),
      async run({ env }, args) {
        const plan = (await readSource(env, args)).interpret(runtime.compile)
        if (!args.program) return runtime.simulate(plan)
        return (await readOperand(env, args.program, 'program')).interpret((requests) =>
          runtime.simulate(plan, requests),
        )
      },
    }),
  ],
}
