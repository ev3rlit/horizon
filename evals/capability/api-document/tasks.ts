import { z } from 'zod'
import { hashContent } from '../../../packages/capability/src/hash.js'
import { schedule } from '../report.js'
import { padStarter } from './pad.js'

export const tasks = ['T1', 'T2', 'T3'] as const
export type Task = (typeof tasks)[number]
export const limits = { wallMs: 900000, periodMs: 120000, tokens: 2000000, attempts: 20, retries: 2 }
export const solutionFile = (path: string) =>
  /^solution\/(?:claims\.json|(?:[\w-]+\/)*[\w-]+\.ts)$/.test(path)
const shared = [
  '작업은 solution/ 안의 TypeScript와 claims.json만 제출한다.',
  'claims.json의 claims[]에 {subject,input,predicate,value,scope,refs:string[]}를 쓴다.',
  '각 요구별로 해당 입력의 지원 여부와 확인 한계를 쓰고 제출 또는 원본의 파일#심볼을 근거로 인용한다.',
  '확인하지 못한 사실은 unknown으로 둔다. 기록 장치만으로 GPU 실측을 주장하지 않는다.',
]
export const briefs: Record<Task, { request: string; starter: string }> = {
  T1: {
    request:
      '검은 모래와 체적 구름, 물, 물리 기반 조명과 시간축 복원이 함께 작동하는 해안의 출발점을 찾는다. 전용 출력 장면에 시간축 복원을 단독으로 추가한 temporal, 프레임도 추가한 frame-temporal, 기본 보간이 있는 해안에 복원을 더한 both를 진단한다. claims.json에 start:{file,symbol}, keep/add:{role,source}[], replace:{remove:string[],add:string[],reason}, diagnoses:{입력:{code,subject,reason,recovery}}를 쓴다. recovery는 remove/add 배열 또는 남은 requires 배열이다.',
    starter: '',
  },
  T2: {
    request:
      'solution/scene.ts에서 지형 유무, 보간 방식, 태양 고도(도)를 각각 적용하는 build를 내보낸다. 구름, 물, 조명과 표시를 유지하고 두 기록 장치에서 두 프레임을 제출할 수 있어야 한다.',
    starter:
      "import type { RenderScene } from '@everlight/rendering/host'\nexport declare function build(input:{ground:boolean,resolve:'bilinear'|'temporal',elevation:number}): RenderScene",
  },
  T3: {
    request:
      'solution/pad.ts에서 createPad():Step을 내보낸다. 발판에 있고 전원이 켜진 동안에만 능력 하나를 보유한다. 진입 즉시와 진입 후 매 period틱에 한 단위를 지급한다. 조건 해제 시 지급 전 회수하고 재진입 시 새로 시작한다. 여러 액터를 구별한다.',
    starter: padStarter,
  },
}
const claim = z.strictObject({
  subject: z.string(),
  input: z.string(),
  predicate: z.enum([
    'mentioned',
    'called',
    'selected',
    'submitted',
    'replayed',
    'measured',
    'supported',
  ]),
  value: z.union([z.boolean(), z.string()]),
  scope: z.string(),
  refs: z.array(z.string()),
})
type Claim = z.infer<typeof claim>
export function requirements(task: Task): Claim[] {
  const items: Record<Task, string[][]> = {
    T1: [
      ['temporal', 'frame.position'],
      ['frame-temporal', 'scene.color'],
      ['both', 'scene.resolved'],
    ],
    T2: [
      ['matrix', 'ground'],
      ['matrix', 'resolve'],
      ['matrix', 'elevation'],
      ['matrix', 'frames'],
    ],
    T3: [
      ['actors', 'grants'],
      ['actors', 'ledger'],
      ['actors', 'reentry'],
    ],
  }
  return items[task].map(([input, subject]) => ({
    input,
    subject,
    predicate: 'supported',
    value: task !== 'T1',
    scope: task === 'T3' ? 'gameplay' : task === 'T1' ? 'plan' : 'recording',
    refs: [
      task === 'T1'
        ? input === 'both'
          ? 'examples/rendering/water/stage.ts#waterScene'
          : 'examples/passage/scene.ts#plan'
        : task === 'T2'
          ? 'solution/scene.ts#build'
          : 'solution/pad.ts#createPad',
    ],
  }))
}
export function publicTask(task: Task) {
  return {
    ...briefs[task],
    instructions: shared,
    needs: requirements(task).map(({ input, subject, predicate, scope }) => ({
      input,
      subject,
      predicate,
      scope,
    })),
  }
}

/** Only the external checker's findings count as support. References are not votes. */
export function assessClaims(expected: Claim[], raw: unknown) {
  const remaining = new Set(expected.map((c) => c.input + '#' + c.subject))
  const groups = new Map<string, Claim>()
  let invalid = 0
  if (Array.isArray(raw))
    for (const row of raw) {
      const parsed = claim.safeParse(row)
      if (!parsed.success) {
        invalid++
        continue
      }
      const { refs, ...body } = parsed.data
      const id = hashContent(body)
      const existing = groups.get(id)
      groups.set(id, { ...body, refs: [...new Set([...(existing?.refs ?? []), ...refs])] })
    }
  for (const item of groups.values()) {
    if (item.value === 'unknown') continue
    const match = expected.find(
      (e) =>
        e.subject === item.subject &&
        e.input === item.input &&
        e.scope === item.scope &&
        e.predicate === item.predicate &&
        e.value === item.value,
    )
    if (!match || !item.refs.length || item.refs.some((r) => !match.refs.includes(r))) invalid++
    else remaining.delete(item.input + '#' + item.subject)
  }
  return { errors: invalid, missing: [...remaining], total: groups.size }
}

export function plan(runId: string, inputs: Record<'A' | 'B' | 'C', string>, judge: string) {
  if (
    !runId ||
    ![judge, ...Object.values(inputs)].every((id) => /^sha256:[a-f0-9]{64}$/.test(id)) ||
    new Set(Object.values(inputs)).size !== 3
  )
    throw Error('Expected three distinct public copies and a judge reference')
  const attempts = schedule(['A', 'B', 'C'] as const, 6, 20261227).map(
    ({ task: condition, repeat: block }) => {
      const task = tasks[(block - 1) % 3]
      const repeat = Math.ceil(block / 3)
      const attemptId = [runId, condition, task, repeat, 1].join('-')
      return {
        attemptId,
        task,
        condition,
        repeat,
        retryOf: null,
        inputs: inputs[condition],
        evaluation: hashContent({ judge, condition, inputs: inputs[condition], task: publicTask(task) }),
      }
    },
  )
  return {
    version: 2,
    runId,
    mode: 'plan',
    modelCalls: 0,
    seed: 20261227,
    judge,
    limits,
    model: 'gpt-6.3-astra',
    reasoning: 'medium',
    tasks: tasks.map(publicTask),
    attempts,
  }
}
