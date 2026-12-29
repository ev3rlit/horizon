# Everlight Progressive Composition 사용법

한 번 선언한 순서에서 확정할 단위만 바꾼다. 계산은 [Operation](../../../packages/engine/src/operation/index.ts), 순서와 대기는 [실행기](../../../packages/engine/src/progressive/run.ts), 원본 변경과 이력은 각 문서가 담당한다.

[설계](contract.ko.md) · [인수 기준](development.ko.md#cases) · [실행 결과](progress.ko.md#implementation)

<a id="castella"></a>

<a id="giraffe"></a>

## 기린

[한 파일에 모은 기린 선언](../../../examples/procedural-modeling/castella/design.ts)은 몸통, 네 다리, 목, 머리, 표정, 갈기와 꼬리를 여섯 구간으로 합성한다. 구간별로 멈췄다가 [외부 작성기](../../../examples/procedural-modeling/castella/author.mts)로 수정하거나 계속 조립할 수 있다.

저장소 루트에서 `npm run live:giraffe`를 실행한다. 출력된 주소를 브라우저에서 열면 처음에는 조명과 바닥만 보인다. 주소 끝에 `&shot=front`를 붙이면 앞에서 비스듬히 보고, `&shot=face`를 붙이면 얼굴을 가까이서 본다. WebGL 2로 시작하려면 `npm run live:giraffe -- --api webgl2`를 쓴다.

**카메라는 각 창에서 따로 움직인다.** 드래그로 회전하고 휠이나 두 손가락 핀치로 확대·축소한다. Shift를 누른 채 끌거나 오른쪽 버튼으로 끌면 화면을 평행 이동한다. 더블클릭으로 처음 구도로 돌아간다. 조립, 수정, 되돌리기를 진행해도 현재 구도가 유지된다.

**기린은 조립하는 도중에도 움직인다.** Live Canvas에서 `legs`가 들어오면 걷기 시작한다. `head`에서 귀가 쫑긋하고 `face`에서 눈을 깜빡이며 `finish`에서 꼬리가 움직인다. [동작 곡선](../../../examples/procedural-modeling/castella/idle.ts)의 `idleAt`에서 `blink`의 시작 시점을 추가하면 [두 눈과 속눈썹](../../../examples/procedural-modeling/castella/eyelids.ts)이 함께 반응한다. 자세는 관람 창에서 계산하며 모델 패키지에는 편집한 기본 형상이 남는다.

**어깨와 잔털을 가까이서 본다.** `legs`를 추가하면 [네 다리와 몸통](../../../examples/procedural-modeling/castella/limbs.ts)이 한 표면으로 이어진다. `&shot=side&motion=walk`에서 어깨와 엉덩이가 걸음에 따라 부드럽게 휘는 모습을 볼 수 있다. `neck`을 추가하면 [목까지](../../../examples/procedural-modeling/castella/mantle.ts) 이어진다. `head`를 추가한 뒤 `&shot=face&motion=play`에서 [귀와 뿔 끝의 털](../../../examples/procedural-modeling/castella/fringe.ts)을 볼 수 있다. 잔털은 몸의 움직임을 따라간다.

**스페이스바로 멈추고 다시 걷는다.** 네 발을 모두 디딘 뒤 멈추며 눈, 귀, 꼬리는 계속 움직인다. 주소 끝에 `&shot=side&motion=walk`를 붙이면 기린을 화면 중앙에 두고 옆에서 따라간다. 발굽이 땅에 닿은 동안 바닥 선과 발굽 사이 간격을 살펴볼 수 있다.

옆에서는 앞다리가 먼저 접혔다가 착지 전에 펴지는 모습이 잘 보인다. 정면에서는 골반에 이어 어깨가 움직이고 목과 머리가 따라간다. [보행 선언](../../../examples/procedural-modeling/castella/stride.ts)의 `fore`와 `hind`에서 각각 `duty`로 접지 비율을 정하고 `crest`로 발을 들어 올리는 구간에서 최고점에 도달할 시점을 정한다. [실제 기린 영상과 비교한 기록](progress.ko.md#castella-walk)에 설정값과 검증 방법을 남겼다.

시스템에서 동작 줄이기를 사용 중이면 정지 상태로 열린다. `&motion=walk`는 보행과 대기 동작을 함께 재생하고 `&motion=play`는 대기 동작만 재생한다. `&motion=still`은 기본 형상에서 정지한다. 어느 경우에도 카메라를 돌릴 수 있다.

두 번째 터미널에서 서버가 출력한 `SESSION=...` 한 줄을 실행한다. 연결 파일은 공유하지 않는다. 아래 명령은 한 줄씩 실행하며 어느 구간에서도 기다릴 수 있다.

```sh
giraffe() {
  node --import tsx examples/procedural-modeling/castella/author.mts "$SESSION" "$@"
}
giraffe body
giraffe legs
giraffe neck
giraffe head
giraffe earSpan 166
giraffe face
giraffe finish
giraffe spotSize 145
giraffe undo
giraffe status
```

처음부터 완성본을 보고 싶으면 빈 세션에서 `giraffe finish`만 실행한다. `finish`는 마지막 부품까지 추가하고 다음 지시를 기다린다. `end`는 이번 조립을 종료한다. `refresh`는 현재까지 보낸 그룹에 수정된 모델 함수를 반영하며 조절값을 유지한다.

| 조절값 | 기본값과 허용 범위(mm) | 관찰할 변화 |
| --- | --- | --- |
| `neckLength` | 565 · 345~765 | 어깨는 그대로 두고 머리와 갈기가 목을 따라간다. |
| `earSpan` | 148 · 90~210 | 양쪽 귓바퀴의 폭이 함께 바뀐다. |
| `eyeSize` | 42 · 26~55 | 두 눈의 반지름이 바뀐다. |
| `spotSize` | 166 · 75~275 | 몸부터 볼과 귀 뿌리까지 무늬가 함께 바뀐다. |

`giraffe export`는 `.everlight-exports/castella.model.package`를 처음 한 번 만든다. 기존 파일은 덮어쓰지 않는다. 같은 저장소에서 `npm run live:giraffe -- --port 5858 --open .everlight-exports/castella.model.package`로 저장된 선언을 다른 창에서 확인할 수 있다. 패키지에는 몸통·다리·목의 선언이 각각 남는다. 이 저장소의 실행기가 열 때마다 [피부와 잔털](../../../examples/procedural-modeling/castella/groom.ts)을 합성하고 [털 재질](../../../examples/procedural-modeling/castella/coat.ts)과 [조명](../../../examples/procedural-modeling/castella/studio.ts)을 적용한다.

## 순수 계산으로 시작하기

[설치 소비자](../../../tests/fixtures/progressive-consumer.mts)는 아래 일곱 주문을 3개씩 합산한다. 누적값은 16 → 31 → 38이다. 중간값은 다음 계산의 초기값이 된다.

```ts
import { z } from 'zod'
import { partial, collection as c } from 'everlight-engine/operation'
import { advance, assembly, bindFold, compileProgressive, ids, progressive } from 'everlight-engine/progressive'
import { ok, type Result } from 'everlight-engine/result'

function read<T>(r: Result<T>) {
  if (!r.ok) throw Error(r.error.code)
  return r.value
}

const schema = z.strictObject({ id: z.string(), amount: z.number() })
type Order = z.infer<typeof schema>
const orders = Array.from({ length: 7 }, (_, i) => ({ id: 'order-' + (i+1), amount: i+1 }))
const build = partial(progressive<Order>, assembly({ delivery: orders }))
const saved = JSON.stringify(build(c.chunk(ids, 3)))
const plan = read(compileProgressive(JSON.parse(saved), { id: 'total', schema }))
const balance = bindFold<Order, number>(10, (value, items) =>
  ok(items.reduce((n, item) => n + item.amount, value)))
const run = read(plan.open(balance))
try {
  for await (const step of advance(run)) {
    read(step)
    console.log(balance.read().value)
  }
} finally {
  run.dispose()
}
```

`plan.document`은 저장할 데이터다. `plan.explain()`으로 출처와 경계, 열린 입력에서 기다릴 조건을 본다. `plan.open`을 다시 호출하면 독립적인 실행이 생긴다. 같은 소유자에 결합하면 원본은 공유하므로 판 충돌을 확인한다. [비가환 계산 시험](../../../tests/progressive.test.ts)은 기존 `collection.reduce`를 컴파일해서 사용한다. [이벤트 예제](../../../examples/procedural-modeling/motorcycle/events.ts)는 Execution 한 턴에서 받은 여러 요청을 차례로 처리한다.

## 같은 부품에서 분할식 바꾸기

[모터사이클 선언](../../../examples/procedural-modeling/motorcycle/design.ts)을 [화면 없는 실행](../../../examples/procedural-modeling/motorcycle/standalone.ts)과 두 CLI가 함께 읽는다. `c`는 Operation의 `collection`이다. `ids`와 `sections`는 `everlight-engine/progressive`에서 가져온다.

| 분할식 | 모터사이클 확정 횟수 | 열린 입력에서의 조건 |
| --- | ---: | --- |
| `list(ids)` | 1 | `cut` 또는 `end` |
| `sections` | 5 | 해당 단계 닫기 |
| `c.chunk(ids, 1)` | 18 | 항목마다 |
| `c.chunk(ids, 2)` | 9 | 두 항목, 마지막 나머지는 구간 끝 |
| `c.flatMap(sections, xs => c.chunk(xs, 2))` | 11 | 두 항목 또는 해당 단계 끝 |

자식 선언의 한 묶음은 부모가 더 쪼개지 않는다. `cutAfter: true`는 상위에서도 유지한다. 직접 작성한 그 밖의 식은 입력이 닫힌 뒤 계산한다. 분할식이 원래 키를 빠뜨리거나 두 번 쓰거나 순서를 바꾸면 거절한다. 여러 제안을 동시에 확정할 수 없는 위젯은 `uiProposals`와 `bindUIProposals`로 한 건씩 처리한다. 실행 중인 게임의 임의 효과를 자동으로 분할하지 않는다.

## 뷰포트 밖에서 모터사이클 조립하기

`npm run live:moto`로 호스트를 연다. 터미널에 출력된 주소로 접속하고 다른 터미널에 출력된 `SESSION=…` 줄을 입력한다. 주소 끝에 `&shot=saddle`을 붙이면 안장을 확대한다. 뷰포트는 읽기 전용이다.

```sh
ember() { node --import tsx examples/procedural-modeling/motorcycle/author.mts "$SESSION" "$@"; }
ember body
ember saddle 840
ember +lamp --more
ember pending
ember +handlebar --more
ember +mudguards
ember upholster
ember undo
ember redo
ember resume
ember end
```

차체는 90배치다. 두 번의 미리보기에서는 99개와 108개를 보여 주고 저장은 90개만 한다. 머드가드가 도착하면 112개가 확정된다. `upholster`는 이미 확정된 안장 함수를 교체해 113배치로 만든다. 시트 높이와 마감 부품을 그대로 둔다. `undo`·`redo` 후에는 `resume`으로 대기 중인 진행을 다시 열어야 한다. `end`는 입력을 닫는다. `ready`가 남으면 `next`를 한 번에 하나씩 호출한다. 대기 중에는 폴링할 필요가 없다.

[절차적 가죽·테두리·실](../../../examples/procedural-modeling/motorcycle/materials.ts)은 모터사이클 스튜디오가 재질 역할을 해석할 때 적용한다. 모델 패키지에는 편집 가능한 형상과 재질 참조를 저장한다. 셰이더와 실행 중인 세션은 포함하지 않는다. `npm run test:progressive:saddle` 실행 후 다음 명령으로 다시 열 수 있다.

```sh
npm run live:moto -- --open artifacts/live-runtime/ember-saddle-webgpu/ember-saddle.model.package
```

<a id="finishes"></a>

### 같은 조립 상태로 부품 확대하기

열려 있는 Live Canvas 주소 끝에 아래 매개변수 중 하나를 붙인다. 카메라를 바꾸는 동안 조립 순서와 편집 이력은 그대로 유지된다.

| 주소에 붙일 값 | 관찰할 부분 |
| --- | --- |
| `&shot=tank` | 연료탱크의 투명 코팅 아래 금속 입자와 핀스트라이프 |
| `&shot=engine` | 엔진의 주조 표면과 배기 헤더의 청색·보라색·금색 열변색 |
| `&shot=wheel` | 타이어의 사선 홈과 브레이크 디스크의 동심원 |
| `&shot=exhaust` | 소음기 덮개의 직조 무늬와 금속의 연마 방향 |
| `&shot=lamp` | 전조등의 중앙 렌즈와 발광 링, 방향지시등의 교차 무늬 |
| `&shot=dials` | 두 계기판의 눈금과 정지 상태를 표현한 바늘 |

[부품별 재질](../../../examples/procedural-modeling/motorcycle/finishes.ts)은 물체 좌표를 미터 단위로 읽는다. 등간격으로 원을 접는 함수를 타이어 홈과 계기판 눈금에 함께 사용한다. 홈은 색·거칠기·법선으로 보인다. 충돌 형상과 타이어의 외곽선은 유지된다. 배기관의 색과 바늘은 고정된 연출이다.

[모터사이클 스튜디오](../../../examples/procedural-modeling/motorcycle/studio.ts)는 모터사이클 옆에 그림자를 드리우는 보조광을 둔다. 냉각핀 간격 15 mm를 고려해 주변광 차폐 반경은 75 mm로 설정했다. 탱크 줄무늬 위로 도장의 반사광이 이어지고, 엔진에 가까운 배기관 굴곡에만 열변색이 보인다. [렌즈 표면](../../../examples/procedural-modeling/motorcycle/optics.ts)은 발광과 표면 기울기로 표현하며 유리 내부의 굴절은 계산하지 않는다.

`npm run test:progressive:finishes`로 WebGPU와 WebGL 2에서 같은 구도를 캡처한다. `artifacts/live-runtime/ember-studio-{webgpu,webgl2}/` 아래에 전체 모습 `bike.png`, 전방 사선 `front.png`와 위의 여섯 확대 화면이 저장된다. 전조등을 815 mm에서 865 mm로 올린 화면은 `raised.png`, 되돌린 직후의 안정된 화면은 `restored.png`, 같은 세션을 다시 연 화면은 `reopened.png`다.

## 외부 대화에서 들어온 새 선언과 수정

`ember send command.json`은 별도의 명령 파일에서 `append`, `revise`, `replan` 등을 읽는다. 부품 이름이 예제 목록에 없어도 `modelParts.schema`에 맞는 함수·호출·위치를 한 항목으로 보낼 수 있다. `more: true`로 연 단계는 같은 이름의 다음 `append`에서 `more`를 생략해 닫는다. `cut`과 `end`는 열려 있는 단계를 강제로 닫지 않는다.

- **확정 전의 수정**은 `pending`에 보이는 `key`와 `digest`를 `edits: [{ key, beforeDigest: digest, item }]`으로 보낸다. `item`은 같은 ID의 새 선언이다. [전조등 예제](../../../tests/live-runtime/progressive-view.mjs)처럼 최종 확정 때 원형과 각 수정본을 모두 검사한다. 한 번 공개하고 수정 횟수만큼 되돌릴 지점을 추가한다.
- **확정 뒤의 수정**은 `values` 또는 `replaceModelFunction`으로 만든 `source`를 보낸다. 함수 교체와 모듈 잠금은 한 변경이다. [실제 안장 예제](../../../examples/procedural-modeling/motorcycle/commands.mts)와 [이력 검증](../../../tests/live-runtime/progressive-author.mjs)을 참고한다.
- **직접 소유자를 편집한 경우**에는 `run.invalidate('edit')` 후 대기 후보가 있으면 `await run.refresh()`를 호출한다. 이력 이동에는 `run.invalidate('history')`를 쓴다. Live 어댑터는 이를 자동 처리한다.

기존 JSON-RPC 2.0 `live.apply` 요청의 `params.progress`에 명령을 넣는다. HTTP·WebSocket·Unix socket·stdio 모두 [같은 스키마](../../../packages/engine/src/live/progress-schema.ts)를 사용한다. `start`의 `run`은 첫 `changeId.sequence`이고 `expectedVersion`은 0이다. 이후에는 `live.observe`에서 얻은 원본 판과 진행 버전을 모두 사용한다. 미개설 모델에는 `assembly`도 보낸다. 기존 모델에서 시작하는 예시는 다음과 같다.

```json
{
  "kind": "start",
  "binding": "modelParts",
  "run": 1,
  "expectedVersion": 0,
  "partition": "sections",
  "input": "open",
  "sections": []
}
```

원격 분할식은 `sections`, `each`, `chunk`, `within`, `all`로 제한한다. `chunk`와 `within`에만 `size`를 넣는다. 대기 항목은 작성자 자격으로 `live.query`의 `query.progress.run`을 지정해 조회한다. 결과가 유실되면 같은 `changeId`로 조회한다. 확정 여부가 불명확하면 새 번호로 같은 효과를 보내지 않는다. [전송 대조 시험](../../../tests/live-runtime/progressive-transports.mjs)에서 세션 직접 호출과 네 전송 간 재접속을 비교한다.
