# Graphics v3 02 · 제작 선언과 실행 인터페이스

[통합 설계](architecture.ko.md) · [공간과 대표](representation.ko.md) · [재질과 시간](appearance.ko.md) · [실행과 실패](execution.ko.md) · [설계 검산](design-verification.ko.md)

**첫 예제는 현재 엔진에서 실행할 수 있다.** 이후 `declare`와 추가 필드는 03에서 구현할 계약이다. 모든 타입은 읽기 전용 자료로 취급한다. 예제는 [패키지 공개 진입점](../../../../packages/rendering/package.json)에 대응하는 소스 경로를 사용한다. 시험 장면은 검산용 입력이다.

<a id="today"></a>
## 1. 현재 선언을 보존하는 교체

[기존 암석 장면](../../../../packages/rendering/tests/gpu/geometry-lit.scene.ts)의 복원자를 바꾼다. [해안 장면](../../../../examples/rendering/water/shore.ts#L42)에서 쓰는 동일한 패턴이다. 일반 TS, 직렬화된 호출, 전개 문서의 교체·원복을 검산한다.

```ts
import assert from 'node:assert/strict'
import { z } from 'zod'
import { library, defineFeature as call } from '../../../../packages/engine/src/composition/index.ts'
import { render, compileSource, sourceFeature, type Feature,
  type Document, type Plan, type Capabilities, type ExecutionPolicy,
  type RenderingSource, type RenderingLibrary, type RenderPorts
} from '../../../../packages/rendering/src/index.ts'
import { checkFrame, temporalResolve } from '../../../../packages/rendering/src/features/index.ts'
import { createRecordingDevice } from '../../../../packages/rendering/src/backend.ts'
import type { RenderWorld, HostModule, HostContext, ViewOptions } from '../../../../packages/rendering/src/host/index.ts'
import type { FrameInputs, SubmissionReceipt, DisplayGroupRequest, DisplayGroupReport } from '../../../../packages/rendering/src/integration/index.ts'
import type { Result } from '../../../../packages/engine/src/result.ts'
import lit from '../../../../packages/rendering/tests/gpu/geometry-lit.scene.ts'

const before = render.hash(lit.document)
const base = render.define('rocksBase', lit.document, render.remove('resolve.bilinear', 'feature'))
const calls = library({
  'example.rocks@1': call(z.strictObject({}), () => base),
  'resolve.temporal@1': sourceFeature(temporalResolve)
})
const input = {
  kind: 'rendering.source', version: 1, id: 'rocks', contract: 'frame',
  program: {version: 1, compose: [
    { use: 'example.rocks@1', options: {} },
    { use: 'resolve.temporal@1', options: {sharpness: 0.3} }
  ]}, bindings: []
} satisfies RenderingSource
const direct = render.define('rocks', base, temporalResolve({sharpness: 0.3}))
const edited = render.define('rocks', render.parse(render.serialize(direct)),
  render.override(temporalResolve({sharpness: 0})))
const restored = render.define('rocks', edited, render.override(temporalResolve({sharpness: 0.3})))
assert.notEqual(render.hash(direct), render.hash(edited))
assert.equal(render.hash(direct), render.hash(restored))
for (const compute of [true, false]) {
  const device = createRecordingDevice({compute})
  try {
    const caps = device.capabilities
    const expanded = compileSource(JSON.stringify(input), calls, caps)
    if (!expanded.ok) throw Error(JSON.stringify(expanded.error))
    assert.equal(render.hash(expanded.value.document), render.hash(direct))
    assert.ok(checkFrame(restored, caps).ok)
    const bad = render.compileResult(render.define('bad', lit.document, temporalResolve()), caps)
    assert.ok(!bad.ok && bad.error.code === 'render.ambiguousOrder')
    console.log(compute, render.hash(direct), render.hash(edited), render.hash(restored))
  } finally { device.dispose() }
}
assert.equal(before, render.hash(lit.document))
```

`render.hash`는 [편집 출처를 제외한 문서](../../../../packages/rendering/src/ir/document.ts#L72)의 비교값이다. 호출 순서·경로는 별도로 보관한다. [withParameters](../../../../packages/rendering/src/ir/feature.ts#L113)는 프로세스 안에서 원래 정의를 찾을 때만 재구성할 수 있다. 읽어 온 JSON에는 버전이 고정된 함수를 다시 호출해 `override`한다. 선언에 장치, 캐시, 클로저를 저장하지 않는다.

<a id="author"></a>
## 2. 새로 제안하는 공개 함수

`@everlight/rendering/features`에서 아래 `far`와 개별 함수를 같은 정의로 내보낸다. 각 호출은 [기존 Feature](../../../../packages/rendering/src/ir/types.ts#L439) 하나를 돌려준다. `far.frame`만 단일 역할이고 나머지는 사용자 ID를 갖는다. 그룹은 항상 원본 메시를 후보로 가지며 `proxy`는 여러 원본을 묶은 삼각형 대표의 허용 여부다. 복셀과 깊이 영상은 그룹을 참조하는 별도 선언이므로 하나만 제거하거나 교체할 수 있다.

```ts
type Id = string
type Pair = readonly [number, number]
type Vec3 = readonly [number, number, number]
type Named = { readonly id: Id }
type Sampling = Named & {
  seed: number
  spatial: 'grid' | 'white' | 'blue'
  temporal: 'fixed' | 'stbn'
  sequence: Id
}
type Coverage = Named & (
  | { mode: 'opaque' }
  | { mode: 'cutout', mip: 'threshold' }
  | { mode: 'hashed' | 'stochastic', mip: 'area', samples: Id }
)
type Appearance = Named & {
  material: Id
  normals: 'length' | 'slopeMoments'
  micro: 'normal' | 'displaced'
  samples: Id
  lighting: 'all' | 'importance'
  glints: boolean
}
type Group = Named & {
  source: Id
  appearance: Id
  coverage: Id
  proxy: boolean
  protect: 'none' | 'silhouette' | 'individual'
  errorPx: number
  maxCoverDelta: number
  maxLightDelta: number
}
type Volume = Named & { group: Id, brick: 8 | 16, directions: 16 | 64 }
type Picture = Named & { group: Id, texels: 64 | 128 | 256, layers: 1 | 2 }
type Clip = Named & {
  source: Id
  appearance: Id
  stepM: number
  levels: number
  quads: 128 | 256 | 512
  errorPx: number
}
type FarFrame = {
  cellM: number
  maxLeaf: number
  history: 'off' | 'local'
  transition: 'step' | 'dither' | 'stochastic'
  frames: number
  samples: Id
}
type Roles = {
  frame: FarFrame, sampling: Sampling, coverage: Coverage, appearance: Appearance,
  group: Group, voxel: Volume, impostor: Picture, clipmap: Clip
}
type Makers = { readonly [K in keyof Roles]: (data: Readonly<Roles[K]>) => Feature }
declare const far: Makers
```

| 역할 | ID와 연결 규칙 | 검사 |
| --- | --- | --- |
| `frame` | `far.frame` 1개. 셀 한 변 m, 최대 잎 배치 수, 표본열과 이력 정책을 소유한다. | `cellM`은 2의 거듭제곱인 1~4096m, `maxLeaf`는 1~4096 정수. `step`은 0프레임, 나머지는 2~64프레임이다. `local`은 1:1 시간축 복원자 하나를 요구한다. |
| `sampling` | `far.sampling.<id>`. `sequence`는 서명한 표본 자료의 키다. 생성형 격자·백색은 `builtin.grid`·`builtin.white`를 쓴다. | 시드는 u32, STBN은 blue와 유효한 시간축 복원자 필요. `fixed`는 위상 0으로 고정한다. |
| `coverage` | `far.coverage.<id>`. `opaque`, 보정 밉의 고정 문턱, 실제 면적 밉의 해시·확률 판정 중 하나다. | `cutout`의 문턱은 원본 재질에서 읽는다. 불투명 입력에 마스크 정책, 색 투명층에 이진 점유율을 암묵적으로 연결하면 거부한다. |
| `appearance` | `far.appearance.<id>`. `material`은 문서의 재질 프로그램 ID다. 픽셀 크기에 따른 외관과 조명 선택을 연결한다. | 원본 표면 행의 프로그램과 일치해야 한다. 사전 적분할 수 없는 동적 식에는 근경의 원래 식과 직접 형상을 유지한다. |
| `group` | `far.group.<id>`. 해당 공간 배치 집합과 통계·점유율 정책을 연결한다. 다른 재질 프로그램은 별도 그룹으로 묶는다. | `errorPx`는 원본 픽셀 단위의 양수, 두 `Delta`는 [0,1]의 면적 절대차와 선형 광량 상대차다. `individual`은 집합 대표를 금지하고 원본 ID를 유지한다. |
| `voxel`·`impostor` | 각각 `far.voxel.<id>`, `far.impostor.<id>`. 같은 그룹에 형식별 최대 한 정책을 연결한다. | `brick`은 블록 한 변 표본 수, `directions`는 전체 방향 수, `texels`는 한 방향의 한 변, `layers`는 광선별 깊이층 상한이다. `individual` 그룹에는 둘을 붙이지 않는다. |
| `clipmap` | `far.clipmap.<id>`. `source`는 높이·표면 필드 묶음이다. `quads`는 링 한 변의 구간 수다. | `levels`는 1~24 정수, `stepM`은 양수이며 기준 격자에 정확히 정렬한다. `errorPx`는 양수다. 최외곽에서 지형이 보이는 범위 전체를 덮지 못하면 상위 지형 자료를 요구한다. |

위 이름은 `@everlight/rendering/features`의 명시적인 `far` 내보내기 기준이다. 개별 정의는 `farGroup`, `farFrame`처럼 `far` 뒤에 역할명을 붙이며 기존 `frame`과 구별한다. 각 ID의 마지막 사용자 토큰은 영문자로 시작하는 영숫자·밑줄·하이픈 1~48자다. 문서 전체 이름은 [기존 ID 규칙](../../../../packages/rendering/src/ir/schema.ts#L7)을 따른다. `source`와 `material`은 완전한 ID, 나머지 정책 참조는 해당 역할 안의 사용자 토큰이다. 정수는 안전한 범위, 수는 모두 유한해야 한다. 예제의 값은 명시적 입력이다. 1판에서 필수 옵션을 임의 기본값으로 채우지 않는다.

<a id="compose"></a>
## 3. 같은 정책을 두 지역에 적용하기

아래 `foundation`은 일반 프레임·표면·일반 기하·그림자·대기·조명·시간축 복원·출력과 `stone`, `leaf` 재질이 준비된 문서다. `far.frame`은 공통 프레임을 재선언하지 않는다. 근경·원경이 동일한 원본을 둘 다 내지 않도록 월드 공급자가 각 배치의 소유 구역을 명시한다.

```ts
declare const foundation: Document
const stone: Appearance = {
  id: 'minerals', material: 'stone', normals: 'slopeMoments',
  micro: 'displaced', samples: 'field', lighting: 'importance', glints: true
}
const detail = render.compose(
  far.sampling({id:'field', seed:4083, spatial:'blue', temporal:'stbn', sequence:'rank.v1'}),
  far.coverage({id:'leaves', mode:'hashed', mip:'area', samples:'field'}),
  far.coverage({id:'solid', mode:'opaque'}),
  far.appearance(stone),
  far.appearance({...stone, id:'canopy', material:'leaf', micro:'normal', glints:false})
)
const grove: Group = {
  id:'grove', source:'valley.trees', appearance:'canopy', coverage:'leaves',
  proxy:true, protect:'silhouette', errorPx:0.75, maxCoverDelta:0.02, maxLightDelta:0.03
}
const forest = render.compose(
  far.group(grove),
  far.voxel({id:'branches', group:'grove', brick:8, directions:64}),
  far.impostor({id:'crowns', group:'grove', texels:128, layers:2})
)
const relief = render.compose(
  forest,
  far.group({...grove, id:'ridge', source:'valley.rocks', appearance:'minerals', coverage:'solid'}),
  far.impostor({id:'boulders', group:'ridge', texels:64, layers:1}),
  far.clipmap({id:'land', source:'valley.ground', appearance:'minerals',
               stepM:0.125, levels:13, quads:256, errorPx:0.75})
)
const valley = render.define('valley', foundation, detail, relief,
  far.frame({cellM:128, maxLeaf:512, history:'local', transition:'dither',
             frames:8, samples:'field'}))
const coast = render.define('coast', valley,
  render.override(far.group({...grove, source:'coast.trees'})),
  render.override(far.appearance({...stone, glints:false})))
const onlyVolumeAndMesh = render.define('forestStudy', valley,
  render.remove('far.impostor.crowns', 'feature'))
```

`coast`의 나무와 반짝임만 바뀐다. 지형과 암석 입력은 그대로다. 원본 `valley`는 계속 재사용할 수 있다. 한 요인씩 평가할 때는 두 교체를 각각 다른 문서에 적용한다. 지문 원복 시험에서는 문서 ID도 원복한다. `onlyVolumeAndMesh`에서 `ridge`의 방향 영상은 유지된다. 모든 소비자가 없는 자료는 계획에서 제거한다.

같은 `grove`를 저장하는 호출 한 건은 다음과 같다. `rendering.source`의 `program.compose`에 들어가는 조각이다.

```json
{"use":"far.group@1","options":{"id":"grove","source":"valley.trees","appearance":"canopy","coverage":"leaves","proxy":true,"protect":"silhouette","errorPx":0.75,"maxCoverDelta":0.02,"maxLightDelta":0.03}}
```

[현재 호출 전개](../../../../packages/rendering/src/ir/source.ts#L105)와 [합성 라이브러리](../../../../packages/engine/src/composition/library.ts)를 유지한다. 역할마다 `far.<role>@1`을 등록한다. 전개 결과를 다시 조합할 때는 `far.replace.<role>@1`이 같은 입력으로 `render.override`를, `far.remove@1`이 `{role,id}`로 `render.remove`를 반환한다. 단일 `frame` 제거는 `{role:'frame'}`이다. 호출 위치는 `program.compose[i].options`에서 개별 필드까지 추적한다.

<a id="compile"></a>
## 4. 기존 IR에서 계획까지

1. **두 작성 경로에 검사 하나를 사용한다.** [현재 defineFeature](../../../../packages/rendering/src/ir/feature.ts#L60)의 ID는 정의 시 고정된다. 역할 생성 함수가 이름과 판별자를 먼저 검사하고 그 ID로 정의를 만든다. `id`는 피처 ID에, 나머지 값은 `parameter.number/integer/choice/boolean/text`에 기록한다. 중첩 JSON을 문자열 매개변수로 숨기지 않는다. 호출 어댑터는 [defineCall](../../../../packages/rendering/src/engine.ts)의 엄격한 객체·판별 합집합으로 같은 함수를 호출한다. 모르는 키, 현재 변형과 무관한 값, 선언하지 않은 변환은 거부한다.
2. **`Feature`의 기존 형식을 쓴다.** 각 정책은 버전 1, 카테고리 `far`, 정규 ID와 파라미터, 해당 역할이 제공하는 모듈과 입력을 가진다. `far.frame`은 한 번만 업로드·목록·대표 표면·이력 검증 패스를 선언한다. 그룹마다 화면 전체 패스를 만들지 않는다. 선택된 구현의 [resources·passes·modules·slots·cycles](../../../../packages/rendering/src/ir/types.ts#L425)로 실제 읽기·쓰기·의존성을 내보낸다. 원본 참조는 자산 키이며 임의 문자열을 파일 경로로 실행하지 않는다.
3. **컴파일 때 관계를 한 번 연결한다.** [문서 검사](../../../../packages/rendering/src/ir/semantics.ts#L198)와 직접 [compilePlan](../../../../packages/rendering/src/compile/plan.ts#L62)의 공통 경로에 `linkFar`를 둔다. 등록된 역할과 버전, 정규 ID·파라미터·필수 출력 계약을 모두 검사한다. 출처와 무관하게 같은 검사를 적용한다. 빈 참조, 순환, 중복 소유, `frame` 누락, 잘못된 단위와 문턱, 표본·시간 정책 충돌을 거부한다. 설치한 자료와 실제 재질·배치의 검사는 바인딩 시 반복한다.
4. **계획과 상태의 경계를 유지한다.** `Plan.far?`만 추가한다. 인덱스는 정규 역할·ID 순으로 부여하고, 재질 프로그램·표본·지형·표시 경로를 숫자 참조로 연결한다. 실제 장치 경로는 [implementation](../../../../packages/rendering/src/ir/compose.ts#L320)의 `needs`와 실측 능력·한도를 사용한다. 카메라·시각·도착 페이지·정책의 현재 캐시 상태는 문서 키에 넣지 않는다. [전체 키와 정책](../../../../packages/rendering/src/compile/plan.ts#L76)은 유지한다.
5. **실행 정책을 끝까지 전달한다.** 기존 `compileSource(input, library, capabilities, ports?)`와 `checkFrame(document, capabilities)` 끝에 선택적 `execution?: ExecutionPolicy`를 추가한다. `far.frame`이 있으면 생략 시 `{resolution:'native',mode:'auto',trace:'counters'}`로 정규화한다. 직접 컴파일·호스트 준비도 같은 정규화와 [완전한 프레임 검사](../../../../packages/rendering/src/features/frame/check.ts#L17)를 수행한다. 아직 조립 중인 부분 문서는 직렬화·편집이 가능하다. `far`가 없는 기존 문서에는 기존 계획·스키마·동작을 보존한다.

```ts
type Route = 'direct' | 'compute' | 'hardware' | 'tiles'
type Form = 'original' | 'trianglePage' | 'proxy' | 'voxel' | 'impostor' | 'ring'
type Consumer = 'main' | 'aux' | 'shadow' | 'reflection' | 'probe'
type FarPlan = Readonly<{
  version: 1
  roles: readonly {id: Id, role: keyof Roles, featureIndex: number,
                   dependencies: readonly number[]}[]
  uses: readonly {owner: number, form: Form, consumer: Consumer,
                  route: Route, passes: readonly Id[], resources: readonly Id[]}[]
  requiredSources: readonly {key: Id, kind: 'placements' | 'ground' | 'samples'}[]
  rejected: readonly {id: Id, reason: string}[]
}>
type Linked = Plan & {readonly far: FarPlan}
declare function linkFar(document: Document, caps: Capabilities,
                         execution: ExecutionPolicy): Result<FarPlan>
declare function compileSourceV3(input: unknown, library: RenderingLibrary, caps: Capabilities,
  ports?: RenderPorts, execution?: ExecutionPolicy): ReturnType<typeof compileSource>
```

`compileSourceV3`로 표시한 서명은 기존 `compileSource`의 마지막 인자를 설명한다. 별도 컴파일러를 내보내지 않는다. `linkFar`는 렌더링 패키지 내부의 순수 연산이다. 전반부에서 역할·참조를 검사하고 후반부에서 선택된 패스·자원과 대조해 `uses`를 확정한다. 참조의 방향은 소비자 → 제공자다. 그룹이 대표 정책을 역으로 찾는 색인은 종속성 그래프 밖에서 파생한다. 명시한 강제 경로가 사라지면 거부한다.

<a id="host"></a>
## 5. 원본과 호스트의 연결

[월드 바인딩](../../../../packages/rendering/src/integration/binding.ts#L22)은 기존 값·격자 출력에 사용한다. 대형 디렉터리와 페이지 읽기를 숫자 포트로 위장하지 않는다. `@everlight/rendering/host`에서 원본과 세션 계약을, `/integration`에서 기존 `FrameInputs`·`SubmissionReceipt`와 결합하는 어댑터를 제공한다. 아래 자료형의 `revision`과 `generation`은 재사용하지 않는 안전 정수다. 여러 소스의 판을 독립적으로 추적한다.

```ts
type SourceVersion = Readonly<{key: Id, revision: number, manifest: string}>
type Publication = Readonly<{
  world: Id, lineage: Id, snapshot: string, stamp: FrameInputs['stamp'],
  sources: readonly SourceVersion[]
}>
type Cell = readonly [level: number, x: number, z: number]
type Part = 'directory' | 'placements' | 'mesh' | 'proxy' | 'brick' | 'views'
  | 'height' | 'coverage' | 'moments' | 'samples'
type Page = Readonly<{
  source: SourceVersion, part: Part, address: string, bake: string,
  bytes: number, decodedBytes: number, digest: string
}>
type Deposit = Readonly<{
  request: number, generation: number, page: Page, data: Uint8Array
}>
type Provider = Readonly<{
  source: SourceVersion
  roots: readonly Page[]
  read(page: Page, abort: AbortSignal): Promise<Uint8Array>
}>
type Eye = Readonly<{
  id: Id, kind: Consumer, camera: ViewOptions['camera'], size: Pair,
  cut: boolean, previous: number | null
}>
type Request = Readonly<{
  seq: number, publication: Publication, deviceGeneration: number,
  time: number, delta: number, eyes: readonly Eye[]
}>
type Ref = Readonly<{batch: number, slot: number, generation: number}>
type Draw = Readonly<{
  owner: Id, node: string, form: Form, ref: Ref, pages: readonly Page[],
  error: readonly [px: number, areaDelta: number, lightDelta: number],
  status: 'exact' | 'bounded' | 'overLimit'
}>
type Demand = Readonly<{page: Page, users: readonly Id[], rank: number}>
type Choice = Readonly<{
  view: Id, draws: readonly Draw[], needs: readonly Demand[],
  omitted: readonly {node: string, reason: 'outside' | 'occluded'}[]
}>
type FarLimits = Readonly<{
  totalBytes: number, cacheBytes: number, workBytes: number,
  hostBytes: number, encodedBytes: number, flightBytes: number,
  uploadBytes: number, reads: number
}>
type Lease = Readonly<{
  id: number, request: Request, choices: readonly Choice[],
  deviceGeneration: number, planHash: string
}>
type DisplayIdentity = Readonly<{sequence: number, view: Id, lease: number}>
type StagedContext = HostContext & {readonly display?: DisplayIdentity}
type GroupHooks = Readonly<{onAccepted(lease: number, receipt: SubmissionReceipt): void}>
declare function createDisplayGroupV3(hooks?: GroupHooks): {
  render(request: DisplayGroupRequest & {readonly lease?: number}): DisplayGroupReport
  dispose(): void
}
type Session = Readonly<{
  module: HostModule
  prepare(request: Request, world: RenderWorld): Result<Lease>
  adopt(id: number, receipt: SubmissionReceipt): Result<void>
  abort(id: number, reason: 'unsubmitted' | 'unknown' | 'lost'): void
  retire(generation: number, submission: number): Result<void>
  dispose(): void
}>
declare function createFarSession(plan: Linked, providers: readonly Provider[],
  limits: FarLimits): Result<Session>
```

- `FrameInputs.apply`로 얻은 같은 판의 `RenderWorld`는 일반 원본만 보유한다. 전체 배치 디렉터리는 별도다. 게임 바인딩이 없는 정적 입력은 호스트가 월드·시계·시작 원본을 선언하고 같은 형태의 게시 표식을 한 번 생성한다. `publication.stamp`는 한 시점의 일관성, `SourceVersion`은 자료 재사용을 판정한다. 정지한 에셋이 틱마다 재생성돼서는 안 된다.
- `prepare`는 현재 가용한 불변 자료와 완료 큐를 고정하고 필요한 읽기를 예약한다. 호출 중에 네트워크·파일 응답을 기다리지 않는다. 같은 렌더러·계획을 쓰는 뷰는 한 세션을 공유한다. 다른 계획은 독립 세션에서 같은 불변 자료만 공유한다. `Lease`는 표시 요청을 위해 보존한 선택과 자원 참조다. `Choice.draws`는 호스트가 정한 덮개다. GPU가 좁힌 실제 가시 목록은 별도 제출 기록으로 이어진다.
- `module`은 렌더러 생성 시 설치한다. `request.eyes`의 색 뷰는 동일한 ID·카메라·뷰포트의 `RenderView`와 1:1이고 그림자·반사·프로브는 생성한 색 뷰와 패스 ID에 귀속한다. `previous`는 해당 뷰가 마지막으로 채택한 제출 번호다. `adopt`는 수락된 각 제출에서 한 번만 호출한다. `retire`에는 장치 완료가 확인된 제출만 전달한다. [부분 성공과 재시도 규칙](execution.ko.md#lifecycle)을 따른다.
- `Draw` 등은 의미를 설명하는 논리 행이다. 실제 목록은 열별 정수 배열·외부 버퍼·인덱스 범위로 저장한다. `frame`이나 `scope`에 귀속된 객체를 문서로 직렬화하지 않는다. `Result`의 실패는 [기존 엔진 오류](../../../../packages/engine/src/result.ts)와 같은 코드·경로·문맥·단계를 가진다.

**표시 요청과 뷰의 식별.** [현재 HostContext](../../../../packages/rendering/src/host/types.ts#L9)는 같은 크기와 카메라의 두 뷰를 구별할 ID가 없다. [표시 그룹의 준비 단계](../../../../packages/rendering/src/integration/group.ts#L51)에서 이미 각 뷰의 입력을 읽으므로 제출 시점에 순번만 넘겨서는 늦다. 위 `StagedContext`와 `createDisplayGroupV3`는 기존 `HostContext`와 `createDisplayGroup`에 추가할 선택 필드와 인자를 나타낸다. 기존 호출 형태를 유지한다.

1. `prepare`가 성공하면 같은 세션의 그룹에 `group.render({...input, seq: request.seq, lease: lease.id})`를 전달한다. 그룹은 `stage`에서 각 `view.id`와 `seq`, `lease`를 묶어 [실행 문맥](../../../../packages/rendering/src/host/view.ts#L701)의 `display`에 넣는다. 재시도 동등성 검사에도 `lease`를 포함한다.
2. 모듈은 세션 내에서 이 세 값으로 `Choice`를 찾고 계획 해시·월드 판·장치 세대·카메라·크기·시각과 컷을 대조한다. 공유 작업은 같은 요청의 소비자 합집합만 읽는다. 준비를 맡은 뷰의 ID를 공유 입력의 키로 쓰지 않는다.
3. [생성 시 탐색](../../../../packages/rendering/src/host/view.ts#L430)은 선언된 입력 형식과 크기만 확인하며 선택·쓰기·이력 갱신을 하지 않는다. 실제 원경 실행에 식별 정보나 관찰자가 없으면 장치에 쓰기 전에 거부한다. 단일 뷰도 원경을 쓰면 한 뷰짜리 표시 그룹을 거친다. 기존 원경 미사용 뷰의 직접 `render`는 유지한다.
4. 그룹은 영수증을 보존한 직후 `onAccepted(lease, receipt)`를 호출한다. 어댑터가 `session.adopt(lease, receipt)`의 실패를 기록한다. 공유 제출의 `receipt.view`는 그대로 `null`이다. 수락 시점과 장치 완료 시점은 [각각 처리한다](execution.ko.md#lifecycle).

<a id="negative"></a>
## 6. 잘못된 조합을 막는 위치

```ts
// @ts-expect-error 확률 판정에는 실제 면적 밉이 필요하다
const wrongMip: Coverage = {id:'leaves', mode:'hashed', mip:'threshold', samples:'field'}
// @ts-expect-error 표본 제공자를 생략할 수 없다
const noSamples: Coverage = {id:'leaves', mode:'stochastic', mip:'area'}
// @ts-expect-error 지원하지 않는 깊이층 수
const tooDeep: Picture = {id:'rock', group:'ridge', texels:64, layers:3}
// @ts-expect-error 실행 정책에 축소 배율을 지정할 수 없다
const reduced: ExecutionPolicy = {resolution:'adaptive', trace:'off', mode:'auto'}
// @ts-expect-error 실행할 작업의 ID가 필요하다
const unbound: ExecutionPolicy = {resolution:'native', trace:'detail', mode:'forced', force:{route:'tiles'}}
declare const loose: Plan
// @ts-expect-error 아직 연결되지 않은 계획
createFarSession(loose, [], {} as FarLimits)
```

타입으로 증명하지 못하는 중복 소유, 자료의 판·서명, 실제 정점 변위, 카메라의 수치 범위와 장치 수용량은 [단계별 오류와 인수 시험](execution.ko.md#errors)으로 검사한다. `@ts-expect-error`가 사용되지 않아도 타입 시험은 실패한다.
