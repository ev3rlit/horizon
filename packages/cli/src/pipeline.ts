import { z } from 'zod'
import { binaryStdin, stdinArgument } from './options.js'
import { asIssue } from './core.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { inputPath, readOperand, readSource, source, type Diagnose } from './input.js'
import { declarationJSON, serializeJSON } from './json.js'
import { remapSource } from './locations.js'
import {
  bindEnvironment,
  commandSchema,
  identifier,
  name,
  ObservedFailure,
  pipelineSchema,
  reject,
  inputFile,
  type Command,
  type Permission,
  type Pipeline,
} from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'
import { execute, preflight, readOnlyPermissions } from './service.js'

type Input = Awaited<ReturnType<typeof readSource>>
type Step = { command: Command; diagnose: Diagnose }
function stages(input: Input, allowSingle = false): Step[] {
  if (allowSingle && !(input.value && typeof input.value === 'object' && 'steps' in input.value))
    return [{ command: input.interpret(commandSchema.parse), diagnose: input.diagnose }]
  return input.interpret(pipelineSchema.parse).steps.map((command, index) => ({
    command,
    diagnose: remapSource(input.diagnose, input.diagnose, (path) => ['steps', index, ...path]),
  }))
}
function outputRequired(command: Command) {
  if (command.arguments.passThrough !== true)
    reject(
      'pipeline.output',
      ['arguments', 'passThrough'],
      '다음 단계로 보낼 선언에는 --pass-through가 필요합니다.',
    )
}

// Linking performs the same host and schema checks as validate command.
// No source of game data is read until the whole chain has passed.
async function link({ env, registry }: Call, steps: Step[], forward = false) {
  const host = { ...bindEnvironment(env), permissions: readOnlyPermissions(env) }
  const ids = new Set<string>()
  const grants = new Set<Permission>()
  const commands: Command[] = []
  const operations = []
  const channels: boolean[] = []
  if (steps.length > 64) reject('pipeline.limit', ['steps'], '64개까지 명령을 연결할 수 있습니다.')
  for (const [index, { command: raw, diagnose }] of steps.entries()) {
    try {
      const { resource, op } = registry.resolve(raw.verb, raw.resource.kind)
      if (resource.kind === 'pipeline')
        reject(
          'pipeline.nested',
          ['resource', 'kind'],
          '중첩 실행 대신 compose pipeline으로 단계를 합치세요.',
        )
      if (op.stream) reject('pipeline.stream', ['verb'], '구독은 별도 명령으로 실행하세요.')
      if (!['read', 'preview', 'execute'].includes(op.effect))
        reject('pipeline.effect', ['verb'], '쓰기는 파이프라인 결과를 검토한 후 별도로 실행하세요.')
      const { command, permissions } = await preflight(raw, host, registry)
      if (ids.has(command.requestId))
        reject('pipeline.duplicate', ['requestId'], '단계별 요청 ID가 달라야 합니다.')
      ids.add(command.requestId)
      const args = command.arguments
      const channel = stdinArgument(op, args)
      if (index > 0 && channel && binaryStdin(op, args, channel))
        reject(
          'pipeline.input',
          ['arguments', channel],
          '이전 단계는 JSON을 보냅니다. 바이너리 입력은 별도 파일이나 첫 단계의 표준 입력으로 지정하세요.',
        )
      channels.push(channel !== undefined)
      if (index > 0 && !channel)
        reject(
          'pipeline.input',
          ['arguments'],
          '이전 결과를 받으려면 --stdin 또는 입력 경로에 -를 지정하세요.',
        )
      if (index > 0 && args.inputFormat && args.inputFormat !== 'json')
        reject('pipeline.input', ['arguments', 'inputFormat'], '단계 사이에는 JSON을 전달합니다.')
      if (index + 1 < steps.length || forward) outputRequired(command)
      for (const permission of permissions) grants.add(permission)
      commands.push(command)
      operations.push(op)
    } catch (error) {
      const issue = asIssue(error, 'validation', 'command.invalid')
      throw new ObservedFailure(
        issue,
        { pipeline: { index, requestId: raw.requestId, completed: [] } },
        diagnose(issue),
      )
    }
  }
  const pipeline: Pipeline = { kind: 'everlight.pipeline', version: 1, steps: commands }
  return { pipeline, operations, channels, permissions: [...grants], host }
}

// Use exactly the JSON bytes a shell pipe would carry. Do not pass live
// objects or reuse the host's stdin for a downstream step.
async function runPipeline(call: Call, input: Input, fromStdin: boolean, forward: boolean) {
  const { registry } = call
  const { pipeline, operations, channels, host } = await link(call, stages(input), forward)
  if (fromStdin && channels[0])
    reject(
      'input.conflict',
      ['arguments', 'stdin'],
      '파이프라인과 첫 입력을 모두 표준 입력에서 읽을 수 없습니다.',
    )
  const completed: string[] = []
  let wire = ''
  for (const [index, command] of pipeline.steps.entries()) {
    const trace = { index, requestId: command.requestId, completed }
    let consumed = false
    const expects = channels[index]
    function claimInput() {
      if (!expects || consumed)
        reject('input.conflict', ['arguments', 'stdin'], '선언한 입력은 한 번만 사용할 수 있습니다.')
      consumed = true
    }
    try {
      if (registry.resolve(command.verb, command.resource.kind).op !== operations[index])
        reject('pipeline.changed', ['steps', index], '실행 중에 단계의 등록 정보가 바뀌었습니다.')
      const response = await execute(
        command,
        {
          ...host,
          stdinBytes:
            index === 0 && host.stdinBytes
              ? (signal) => {
                  claimInput()
                  return host.stdinBytes!(signal)
                }
              : undefined,
          async stdin() {
            claimInput()
            if (index > 0) return wire
            return (
              host.stdin?.() ??
              reject('input.stdin', ['arguments', 'stdin'], '표준 입력을 사용할 수 없습니다.')
            )
          },
        },
        registry,
      )
      if (!response.ok)
        throw new ObservedFailure(
          response.error,
          { pipeline: trace, ...(response.observed !== undefined && { step: response.observed }) },
          response.locations,
        )
      if (expects && !consumed)
        reject('pipeline.unused', ['steps', index], '단계가 선언한 입력을 읽지 않았습니다.')
      const intermediate = index + 1 < pipeline.steps.length
      try {
        wire = intermediate || forward ? declarationJSON(response.value) : serializeJSON(response.value)
      } catch (error) {
        const problem = asIssue(error)
        if (intermediate && problem.code === 'declaration.limit')
          reject(
            'input.limit',
            ['steps', index],
            '단계 간 전달할 선언의 크기 또는 깊이 한도를 초과했습니다.',
            {},
            problem,
          )
        throw error
      }
      if (typeof wire !== 'string')
        reject('pipeline.output', ['steps', index], '단계 결과는 JSON이어야 합니다.')
      completed.push(command.requestId)
    } catch (error) {
      if (error instanceof ObservedFailure) throw error
      throw new ObservedFailure(asIssue(error), { pipeline: trace })
    }
  }
  const result: unknown = JSON.parse(wire)
  return forward ? result : { completed, result }
}
export const pipelines: Resource = {
  kind: 'pipeline',
  aliases: ['pipelines'],
  summary: 'A bounded chain of saved commands with explicit JSON input and output',
  schemas: { pipeline: pipelineSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Join two commands or pipelines in order and check their connections',
      args: z.strictObject({
        ...source,
        with: inputFile('Command or pipeline to append (- for stdin)'),
        passThrough,
      }),
      result: pipelineSchema,
      async run(call, args) {
        const left = stages(await readSource(call.env, args), true)
        const right = stages(await readOperand(call.env, args.with, 'with'), true)
        return (await link(call, [...left, ...right])).pipeline
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check all stages, permissions and connections without executing a stage',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        pipelineSchema,
        z.strictObject({ valid: z.literal(true), pipeline: pipelineSchema, permissions: z.array(name) }),
      ]),
      async run(call, args) {
        const { pipeline, permissions } = await link(call, stages(await readSource(call.env, args)))
        return args.passThrough ? pipeline : { valid: true, pipeline, permissions }
      },
    }),
    operation({
      ...runFile,
      verb: 'run',
      summary: 'Run a read-only pipeline and stop at the first failed stage',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([z.strictObject({ completed: z.array(identifier), result: z.json() }), z.json()]),
      async run(call, args) {
        return runPipeline(
          call,
          await readSource(call.env, args),
          inputPath(args) === '-',
          !!args.passThrough,
        )
      },
    }),
  ],
}
