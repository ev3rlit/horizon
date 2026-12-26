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
- 저장할 값은 `session.read().plan.source`입니다. 표시하려면 `materializeModel(parts, plan.revision)`으로 메시를 만들고 `pickModelFace`에 표시 버전과 인스턴스·삼각형 번호를 전달합니다. `inspectModel`의 부피는 로컬 좌표 기준입니다. 닫히지 않은 표면 에셋의 부피는 `null`입니다.

## 화면에서 선택하고 원본을 편집하기

1. 에디터 선언 탭에서 **월드 사본 열기 또는 모델 원본 검사**로 [장갑판 JSON](../../features/procedural-modeling/armor.source.json)을 엽니다. 검사를 통과한 `modeling.source`에서 **3D 편집**을 누릅니다. `model3d`는 선언 검사만 지원합니다.
2. 오른쪽 판의 윗면을 누릅니다. `starboard`의 `["plate","face","+Y"]`가 선택됩니다. 미리보기는 월드와 독립된 CPU 직교 투영 화면입니다. 각 픽셀의 깊이를 검사해 가장 가까운 삼각형에서 원본 면 키를 찾습니다. 회전한 뒤에도 보이는 면을 다시 선택할 수 있습니다.
3. `plate.width`의 원본 위치 `program.compose[0].options.width`와 영향받는 `port`, `starboard`를 확인합니다. 값을 10에서 8로 바꾸고 **적용**을 누르면 오른쪽 부피가 240에서 192 m³로 바뀝니다. 배치별로 달라지는 인수는 해당 부품을 선택했을 때만 보입니다.
4. **입력 취소**는 작성 중인 값을 지우고 **되돌리기**는 이전 원본을 새 버전에서 복원합니다. **선언에 반영**은 열린 탭의 사본만 갱신합니다. 파일로 보관할 때는 **JSON 저장** 또는 **YAML 저장**으로 사본을 내려받습니다. 월드에는 적용되지 않습니다.

외부 형상이나 리그를 참조하는 `workshop@3` 원본에서 `model.missingAsset`이 뜨면 **3D 편집**에서 **모델 에셋 파일**로 승인할 `ModelAssets` 묶음을 선택합니다. JSON 또는 YAML 파일로 1 MiB까지 읽습니다. 에셋은 편집 창을 닫으면 해제되므로 다음에 다시 열 때도 같은 버전의 묶음이 필요합니다. 원본 사본에는 참조만 저장됩니다. [식물 원본](../../features/procedural-modeling/verification/p34/plant.source.json)을 열고 [같은 판의 에셋](../../features/procedural-modeling/verification/p34/plant.assets.json)을 선택하면 [식물 예제](../../../examples/procedural-modeling/p4-plant.ts)의 줄기 조각을 편집할 수 있습니다.

## CLI와 구조화 요청으로 편집하기

다음 명령은 임시 프로젝트에 복사한 원본에서 실행합니다. `inspect model`로 원본 인수와 영향을 확인한 뒤 `edit model --dry-run`으로 검증한 요청 묶음을 그대로 저장합니다. 미리보기의 `revision`은 읽은 파일의 내용 버전이며 `nextRevision`은 저장할 파일의 내용 버전입니다.

```sh
work=$(mktemp -d)
cp docs/features/procedural-modeling/armor.source.json "$work/armor.json"
node --import tsx packages/cli/src/main.ts inspect model --project "$work" -f armor.json --part starboard --json
node --import tsx packages/cli/src/main.ts edit model --project "$work" -f armor.json --call plate --field width --value 8 --dry-run --json > "$work/preview.json"
revision=$(node -p "require(process.argv[1]).value.revision" "$work/preview.json")
node -p "JSON.stringify(require(process.argv[1]).value.requests)" "$work/preview.json" > "$work/batch.json"
node --import tsx packages/cli/src/main.ts edit model --project "$work" -f armor.json --with batch.json --expected-revision "$revision" --json
```

- `--with`에는 한 건 또는 배열 형태의 `modelRequestSchema` 자료를 전달합니다. `--with -`로 표준 입력을 써도 됩니다. 이전 값, 단위, 정의 버전이나 영향 범위가 다르면 묶음 전체가 거절됩니다. 파일이 바뀌면 `revision.conflict`, 잠금이 있으면 `revision.busy`를 반환합니다. 최신 파일을 다시 확인해 새 제안을 준비하세요.
- `workshop@3`에서 형상과 리그를 참조할 때는 `--assets assets.json`으로 승인한 `ModelAssets`를 명시합니다. 원본에 들어 있는 이름으로 임의의 파일을 열지 않습니다.
- SDK에서는 `openModelDocument`에 문서를 연 범위와 세대를 넘깁니다. `inspectModelArguments`로 얻은 인수에서 `proposeModelEdit`으로 요청을 만들고 `stage`가 반환한 작업을 `complete` 또는 `cancel`합니다. 가장 최근 요청만 확정할 수 있습니다. `present`의 `confirmed`가 완료되면 해당 표시 판을 `pick`에 전달합니다. 자세만 바뀌는 경우 `tick`과 `displayRevision`을 지정합니다. `retain`으로 빌린 프레임은 사용 후 `release`하고 문서를 닫을 때 `dispose`합니다.
- 파일 저장은 별도 동작입니다. `save`는 지정한 정상 판과 파일 버전을 확인합니다. 저장 호스트는 파일 잠금 안에서 교체 직전에 전달받은 `guard`를 실행해야 합니다. [게시와 편집 시험](../../../tests/modeling-document.test.ts)과 [저장 충돌 시험](../../../packages/cli/tests/modeling-edit.test.ts)에서 취소와 복원을 재현할 수 있습니다.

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

## 한 면을 칠하고 같은 부품을 반복 배치하기

원본 형식은 `modeling.source` v1입니다. 면 속성과 반복 배치를 쓰는 원본은 `library`를 `workshop@2`로 정하고 `openModelSource(source, workshopV2)`로 엽니다. 기존 파일과 `workshop@1` 호출은 그대로 유지됩니다.

```ts
import { openModelSource, workshopV2, materializeModel } from 'everlight-engine/modeling'
import { compile, fields, list } from 'everlight-engine/operation'

const places = compile(list(
  fields({ site: list('left'), position: list(-6, 0, 0) }),
  fields({ site: list('right'), position: list(6, 0, 0) }),
), { inputs: {} })
if (!places.ok) throw Error(places.error.code)
const source = {
  kind: 'modeling.source', version: 1, id: 'deck', library: workshopV2.name,
  unit: 'm', angle: 'rad', seed: 42, outputs: ['tiles'],
  program: { version: 1, compose: [
    { use: 'shape.box@1', options: { id: 'plate', width: 10, height: 4, depth: 6 } },
    { use: 'faces.attribute@1', options: {
      id: 'coat', input: 'plate', name: 'material', value: 'paint',
      faces: { keys: [['plate', 'face', '+Y']] },
    } },
    { use: 'part.instances@1', options: {
      id: 'tiles', input: 'coat', operation: places.value.document, bindings: {},
    } },
  ] },
}
const opened = openModelSource(source, workshopV2)
if (!opened.ok) throw Error(opened.error.code)
const { parts, plan } = opened.value
const display = materializeModel(parts, plan.revision)
if (!display.ok) throw Error(display.error.code)
console.log(parts.length, display.value.meshes.length, display.value.instances.length) // 2 2 4
```

두 배치가 같은 형상을 공유합니다. 윗면 도장과 나머지 면을 분리하므로 표시 메시가 두 개이고 그리기 배치는 네 개입니다.

- `faces.attribute@1`은 같은 부품에서 선택한 `{from, output}` 또는 중복 없는 고정 면 키를 받습니다. `role`과 `material` 중 하나를 바꾸며 새 부품의 `faces`를 돌려줍니다. `inspectModel`의 `faceAttributes`와 `pickModelFace`로 면별 결과를 확인합니다.
- `part.instances@1`은 각 행의 `site` 문자열 경로와 `position`, 선택적 `rotation`·`scale`을 사용합니다. 같은 경로를 두 번 쓸 수 없습니다. 중첩하면 바깥 장소부터 `placements`에 기록합니다. `workshopV2`의 배치 한도는 65,536개입니다. 호출 수 한도는 그대로 1,024개입니다.
- [복도 예제](../../../examples/procedural-modeling/corridor.ts)는 `resolveModelSites`로 입력 판과 완전한 구역 목록을 확인한 뒤 앞선 승자와 간격을 검사합니다. `spacing`은 로컬 XZ의 거리(m)입니다. 먼저 간격을 정하고 `budget`을 적용하므로 탈락 원인을 구별할 수 있습니다.
- [덮개 투영](../../../examples/procedural-modeling/cover.ts)은 `projectModelSurface`에 같은 부품 로컬 공간의 두 형상, 대상 면, 허용한 원본 면과 UV 표본을 전달합니다. 접선 공간 법선과 마스크를 읽습니다. 필수 교점이 없으면 `model.projection`이 발생합니다. `optional: true`에서만 누락된 자리를 `null`로 두고 `losses`를 돌려줍니다.

```sh
node --import tsx examples/procedural-modeling/p2-replay.ts --source 42 0 high | node --import tsx packages/cli/src/main.ts validate source --stdin --input-format json --json
node --import tsx examples/procedural-modeling/p2-replay.ts --summary 43 1 low
node --import tsx examples/procedural-modeling/p2-replay.ts --cpu
```

위 명령은 고예산 복도 원본 검사, 이동 후 저예산 배치 사유, 시드별 두 자세에서 같은 32곳의 CPU 값 확인 순서입니다. 원본에서 장식의 규격과 장소를 읽고 `corridorParts`가 해당 규격에 [회전체](../../../examples/procedural-modeling/engine-shapes.ts)를 적용합니다. 도장·금속·먼지와 조명은 [표시 예제](../../../examples/procedural-modeling/p2-scene.ts)에서 연결합니다.

## 편집 결과를 같은 시점에서 비교하기

생산자가 확정한 전체 입력과 시점 기록을 `readModelInputs`에 전달합니다. 전체 자료가 없어 `undefined`가 돌아오면 비교를 보류합니다. `observeModel`은 닫힌 형상과 배치, 원본 키와 별도로 주어진 선택·진단을 보존합니다. `compareModelEvaluations`에서 `match`는 허용 오차 이내 일치, `different`는 첫 차이, `deferred`는 입력 부족 또는 불일치입니다. [편집 60건과 게시 9건 재생](../../features/procedural-modeling/p3-replay.ko.md)에서 전체 계산 기준을 확인할 수 있습니다.


## 거리장과 관절이 있는 식물 편집하기

[식물 모델](../../features/procedural-modeling/verification/p34/plant.source.json)의 `library`는 `workshop@3`입니다. 열매는 `distance.sphere@1` → `volume.sample@1` → `volume.surface@1` 순서로 실행합니다. 단위는 m이고 음수가 내부입니다. `distance.combine@1`의 합집합과 차집합은 부호를 보존합니다. 정확한 거리 크기가 필요한 곳에서는 `signOnly` 결과를 거부합니다. 격자 밖으로 표면이 나가면 원점·간격·개수를 조정해 여유를 둡니다.

줄기는 `part.asset@1`에서 승인한 원형을 읽고 `part.sculpt@1`에서 지정한 반경과 감쇠로 정점을 움직입니다. `part.skin@1`에서 정점 키와 관절 이름으로 연결한 가중치의 합은 1이어야 합니다. 격자를 바꿔 열매를 다시 추출하면 새 정점 키에 맞는 가중치도 준비합니다.

```ts
import { openModelSource, poseModel, workshopV3, type ModelAssets } from 'everlight-engine/modeling'

function openWind(source: unknown, assets: ModelAssets) {
  const opened = openModelSource(source, workshopV3, 0, assets)
  if (!opened.ok) throw Error(opened.error.code)
  const { parts } = opened.value
  return (tick: number, speed: number) =>
    poseModel(parts, {
      tick, time: tick / 60, drivers: { wind: { tick, unit: 'm/s', value: speed } },
    })
}
```

연속 재생에서는 [식물 예제](../../../examples/procedural-modeling/p4-plant.ts)처럼 원본과 에셋을 한 번 열고 `poseModel`만 틱마다 실행합니다. `modelDisplayId`는 현재 평가의 표시용 번호입니다. 같은 파일을 두 번 열어도 원형이 섞이지 않도록 표시 메시 ID와 자세에 쓰고 원본에 저장하지 않습니다. [같은 모델의 세 자세와 원본 재생 명령](../../features/procedural-modeling/p34-replay.ko.md)을 참고하세요.

## 상세 면 선택과 정적 내보내기

간소화한 장면에서 `selectModelLevel`로 표시할 부품을 정하고 `repickModelFace`에 해당 판의 배치와 월드 광선을 전달합니다. 생략한 부품은 화면에서 고를 수 없고 상세 면을 하나로 특정할 수 없으면 면 편집을 보류합니다.

[GLB 내보내기 예제](../../../examples/procedural-modeling/p3-glb.ts)는 `@everlight/rendering/host`의 `exportModelGlb`로 현재 메시를 고정합니다. 형상 생성 이력·조각·리그·가중치와 부착점 등은 손실 목록에서 확인하고, 허용할 항목만 명시합니다. 재편집하려면 선언과 에셋 버전을 함께 보관하세요.
