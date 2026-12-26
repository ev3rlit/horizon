# 선언형 3D 모델링

`everlight-engine/modeling`에서 도형과 배치를 합성합니다. TypeScript로 만든 모델과 [JSON 스키마](../../schemas/model.schema.json)를 따르는 파일이 같은 컴파일러를 거칩니다. 모델 데이터에는 렌더러나 그래픽 장치가 필요 없습니다.

## 편집할 모델 원본

치수와 편집 순서를 보존할 때는 [`modeling.source` v1](../../schemas/modelSource.schema.json)을 씁니다. [장갑판 원본](../../features/procedural-modeling/armor.source.json)은 `plate`를 왼쪽 `port`와 오른쪽 `starboard`에 배치합니다. 왼쪽만 모따기하고 윗면을 좁힌 뒤 안쪽을 올립니다. 기존 `model3d` 파일은 아래의 `compileModel`로 계속 읽을 수 있습니다.

저장소 루트에서 다음 명령으로 [수정 예제](../../../examples/procedural-modeling/edit.ts)를 실행합니다. 폭 8 m로 시작해 두 판을 10 m로 넓히고 왼쪽 돌출을 0.3 m로 낮췄다가 되돌립니다. 마지막 두 줄에 JSON과 YAML에서 복원한 같은 덮개 키가 나옵니다.

```sh
npm run build:core
node --import tsx examples/procedural-modeling/edit.ts
node --import tsx packages/cli/src/main.ts validate source -f docs/features/procedural-modeling/armor.source.json --json
```

실행 중인 편집기에서는 호출 ID와 현재 버전을 함께 보냅니다. 다음 코드는 저장소 루트에서 장갑판 원본을 열어 폭을 8 m로 바꿉니다.

```ts
import { readFileSync } from 'node:fs'
import { inspectModel, openModelSession } from 'everlight-engine/modeling'

const file = 'docs/features/procedural-modeling/armor.source.json'
const opened = openModelSession(JSON.parse(readFileSync(file, 'utf8')))
if (!opened.ok) throw Error(JSON.stringify(opened.error))
const session = opened.value
try {
  const { source, revision } = session.read().plan
  const next = session.edit({ document: source.id, revision, call: 'plate', field: 'width', value: 8 })
  if (!next.ok) throw Error(JSON.stringify(next.error))
  console.log(inspectModel(next.value).parts)
} finally {
  session.dispose()
}
```

- `workshop.search('box width')`로 표준 호출과 입력 스키마를 찾습니다. 사용자 레시피는 `defineFeature`와 `modelDefinitions`로 등록하고 버전과 내용 ID를 고정합니다.
- `compileModelSource`는 원본의 ID와 의존 관계를 검사합니다. `openModelSource`는 계산까지 마칩니다. 형상을 바꾼 뒤에는 해당 버전의 선택을 다시 구합니다. `session.undo(revision)`는 바로 전 원본을 새 버전으로 평가합니다. 실패한 변경은 마지막 정상 결과를 유지합니다.
- 저장할 값은 `session.read().plan.source`입니다. 표시하려면 `materializeModel(parts, plan.revision)`으로 메시를 만들고 `pickModelFace`에 표시 버전과 인스턴스·삼각형 번호를 전달합니다. `inspectModel`의 부피는 로컬 좌표 기준입니다.
- 에디터 선언 탭에서 **월드 사본 열기 또는 모델 원본 검사**로 JSON·YAML을 검사할 수 있습니다. 모델은 검사 전용입니다. [지원하는 편집과 재현 결과](../../features/procedural-modeling/progress.ko.md)를 참고하세요.

## 작은 탁상 조명

```ts
import {
  between,
  box,
  compileModel,
  compose,
  cone,
  cylinder,
  mirrorX,
  model,
  paint,
  sphere,
  translate,
} from 'everlight-engine/modeling'

const foot = paint('#805238', translate(0.12, 0.02, 0, box([0.06, 0.04, 0.18])))
const base = model(mirrorX(foot), translate(0, 0.055, 0, box([0.3, 0.03, 0.14])))
const arm = between([0, 0.07, 0], [0.08, 0.38, 0], cylinder({ radius: 0.012 }))
const shade = compose(
  paint('#169a86', cone({ radius: 0.1, height: 0.09 })),
  translate(0, -0.04, 0, paint('#ffdd87', sphere({ radius: 0.03 }))),
)
const lamp = model(base, arm, translate(0.08, 0.38, 0, shade))
const plan = compileModel(lamp)
```

`compose`는 선언 순서를 보존하는 공통 합성 연산입니다. 합성 결과와 완성한 모델 모두 다른 모델의 부품으로 사용할 수 있습니다. 사용자 정의 부품은 `defineFeature`로 옵션을 검증한 뒤 같은 노드를 반환할 수 있습니다. `modelResult`는 하위 선언의 실패를 전달합니다.

## 좌표와 형상 규칙

- `model3d` 버전 1은 오른손 좌표계, 미터, 라디안을 사용합니다. 형상의 중심이 로컬 원점입니다. 중첩된 변환은 안쪽부터 적용하며 `transform` 한 단계의 행렬은 열벡터 기준 `T · Rx · Ry · Rz · S`입니다. 크기 계수는 무차원이며 축마다 0이 될 수 없습니다.
- `box`는 세 축의 전체 길이를 받습니다. `sphere`는 정이십면체 각 모서리를 `detail + 1` 구간으로 나누고 반지름에 맞춥니다. `polyhedron`은 정팔면체, 정십이면체, 정이십면체의 외접 반지름을 받습니다.
- `cylinder`의 아래쪽은 −Y, 위쪽은 +Y입니다. `cone`은 윗반지름이 0인 원기둥 선언으로 합성됩니다. `between`은 로컬 Y의 −0.5와 +0.5를 두 끝점에 맞추고 XZ 단면의 크기를 유지합니다. 정확히 반대 방향일 때는 X축으로 반 바퀴 회전합니다.
- `plane`과 `disc`는 XY 평면에 놓이고 앞면은 +Z입니다. 원판은 안쪽 반지름을 주면 고리가 됩니다. `mirrorX`는 YZ 평면에 반사한 복제본과 원본을 순서대로 합칩니다.
- `paint`의 색은 sRGB 여섯 자리 16진수입니다. 가장 가까운 내부 선언이 우선하고 기본값은 흰색입니다. 메시에는 선형 RGB가 들어갑니다.

## 검증과 실행

`compileModel`은 선언을 복사해 고정하고 같은 도형은 `shapes`에 한 번만 저장합니다. `instances`의 각 항목에는 도형 인덱스, 열 우선 3×4 아핀 행렬, 색상, 앞면 반전 여부와 `ir` 안의 원본 경로 `source`가 있습니다. 원본을 수정해 파생 모델을 만들어도 기존 계획은 바뀌지 않습니다.

`bakeModel(plan, tessellate)`는 도형마다 한 번 호스트의 삼각형 생성 함수를 호출합니다. 호스트는 반시계 순서의 위치와 법선, 선택적 UV와 인덱스를 제공합니다. 엔진은 법선을 역전치 변환하고 반사 시 정점과 UV 순서를 함께 뒤집습니다. 출력은 인덱스를 펼친 Float32 버퍼와 각 원본 경로의 정점 구간 `ranges`입니다. UV를 생략하면 0으로 채웁니다. 호출자가 출력 버퍼를 소유합니다.

`compileModelResult`와 `bakeModelResult`는 선언이나 메시가 잘못된 경우 오류를 반환합니다. 겹치는 양 끝점, 안쪽 반지름이 바깥쪽 반지름 이상인 고리, 특이 행렬, 범위 밖 인덱스, 정점 300만 개 초과 등은 실패합니다. 완성되지 않은 버퍼를 게시하지 않습니다. 호스트는 부수 효과가 없는 삼각형 생성 함수를 제공해야 합니다.

저장소의 Three.js 어댑터는 `packages/scene/src/modeling.ts`에 있습니다. `examples/foxglove/models.ts`는 게임별 모양과 색을 선언하고 `geometry.ts`에서 어댑터를 선택합니다. 코어 배포본은 특정 그래픽 라이브러리를 요구하지 않습니다.
