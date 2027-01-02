# 절차적 텍스처 IR을 만들고 PBR 채널을 검산하기

하나의 재질에서 **높이는 그대로 두고 거칠기 반응만 뒤집으면** 무엇이 달라질까요? 두 격자의 높이 차이는 사라지고, 높이와 거칠기의 상관 부호는 뒤집혀야 합니다. 이 대조 실험으로 생성, 관측, 독립 재생 경로를 확인합니다. 원본 이미지, 네트워크, GPU 없이 저장소 루트에서 실행할 수 있습니다.

<a id="graph"></a>

## Procedural material · 텍스처 IR 작성과 재생
<!-- everlight {"key":"graph","keywords":["procedural material","material graph","texture IR","procedural texture","텍스처 IR","텍스쳐 IR","절차적 머티리얼","PBR","texture library","texture.definitions","절차적 텍스처 함수","텍스처 평가"],"apiRefs":["@everlight/rendering/material#createMaterialGraph","@everlight/rendering/material#packMaterialGraph","@everlight/rendering/material#restoreMaterialGraph","@everlight/rendering/material#bakeMaterial","@everlight/rendering/texture#definitions"]} -->

[텍스처 함수 표](../../../skills/everlight/references/patterns/material-composition.md)에서 입자와 퇴적, 판재, 도막, 직조와 봉제, 유기물 산포에 필요한 연산을 고릅니다. `@everlight/rendering/texture`를 `texture`로 가져와 `texture.names`로 목록을 보고 `texture.definitions('litterFrame@1', 'fallenStem@1')`의 반환값을 `material.createMaterialGraph`의 `definitions`에 넣습니다. `graph.catalog('fallenStem@1')`에서 입력과 출력 포트를 확인합니다. 정의는 그래프에 직접 포함되므로 기본 재질 호스트에서 다시 열 수 있습니다.

[실행 가능한 시편](../../../skills/everlight/scripts/material.mjs)의 `sample()`은 `materialPrimitives`와 `materialPalette`를 등록합니다. `graph.catalog()`에서 함수의 `use`, 입력 단위, 기본값과 출력 포트를 찾습니다. `as`로 호출에 이름을 붙이고 `{ ref, port }`로 결과를 연결합니다. `surface@1`의 `relief`에는 정규화한 값, `depthM`에는 그 값이 나타내는 깊이 범위를 m 단위로 넣습니다.

```sh
node --import tsx skills/everlight/scripts/material.mjs compare
```

`graph.apply`가 편집을 받아들여도 초안에 미연결 입력이 남을 수 있습니다. `read().valid`와 `lastGoodDigest === digest`를 확인합니다. `save()`는 편집용 그래프를, `packMaterialGraph`는 사용한 정의와 호스트 의존성을 고정한 번들을 만듭니다. 아래는 방금 만든 시편의 번들 판을 먼저 기록하고 새 프로세스로 읽는 예입니다.

```sh
sample=$(mktemp)
node --import tsx skills/everlight/scripts/material.mjs bundle > "$sample"
digest=$(node -p "JSON.parse(require('node:fs').readFileSync(0, 'utf8')).bundle.digest" < "$sample")
node --import tsx skills/everlight/scripts/material.mjs replay "$digest" < "$sample"
```

시편의 `{ bundle, render }`에서 `render`는 별도의 실행 조건입니다. 보관한 결과를 검증할 때는 제출 당시 기록한 번들 판과 격자 조건을 사용합니다. 같은 문서에서 판을 다시 꺼내면 문서 교체를 판별할 수 없습니다. `replay`는 이 시편과 같은 기본 호스트, 외부 입력 없는 그래프와 완전한 XY 격자를 전제로 합니다.

<a id="observe"></a>

## Spatial Analysis · 두 채널의 관계와 잔차
<!-- everlight {"key":"observe","keywords":["spatial analysis","conditional descriptor","scale residuals","PBR channel correlation","공간 분석","다중 스케일 잔차"],"apiRefs":["@everlight/rendering/material#materialSpatialTile","@everlight/rendering/material#materialSpatialSource","everlight-engine/observation/analysis#profile","everlight-engine/observation/analysis#compile","everlight-engine/observation/analysis#execute","everlight-engine/observation/analysis#conditionalDescriptor","everlight-engine/observation/analysis#scaleResiduals","@everlight/rendering/texture#profile","@everlight/rendering/texture#bind"]} -->

`materialSpatialTile`에서 깊이의 절반을 뺀 높이와 물리 거칠기를 얻습니다. `materialSpatialSource`로 각 채널을 등록하고 분석 프로파일의 슬롯에 연결합니다. [텍스처 평가 프로파일](../../../skills/everlight/references/guides/spatial-analysis.md)은 `texture.profile()`로 가져옵니다. `analysis.compile(analysis.request(texture.profile(), ['heightRoughness']))`가 성공하면 `texture.bind(compiled.value, observation)`으로 높이와 거칠기만 연결합니다. `state === 'ok'`일 때 `analysis.execute(compiled.value, bound.bindings)`로 관측합니다. `need`가 나오면 누락된 채널이나 기준면부터 확인합니다.

```sh
node --import tsx skills/everlight/scripts/texture.mjs compare
```

이 시편은 군락 마스크 안에서 직조의 거칠기 반응만 반전합니다. 높이·휘도 세 대역의 차이는 0이고 높이·거칠기 상관의 부호가 바뀌어야 합니다. 다음 코드는 더 작은 프로파일에서 상관식만 골라 컴파일합니다.

```sh
node --import tsx --input-type=module <<'JS'
import * as a from 'everlight-engine/observation/analysis'
import { sample, replay, profile } from './skills/everlight/scripts/material.mjs'
const compiled = a.compile(a.request(profile, ['response']))
if (!compiled.ok) throw Error(JSON.stringify(compiled.error))
for (const doc of [sample(), sample(true)]) {
  const result = await a.execute(compiled.value, replay(doc, doc.bundle.digest))
  if (!result.ok) throw Error(JSON.stringify(result.error))
  const { state, value, reason } = result.value.features.response
  console.log(state, value ?? reason)
}
JS
```

결과가 각각 +1과 −1에 가깝습니다. `compare` 명령의 `bands`에는 높이의 세 대역 차이가 모두 0으로 나옵니다. `region`은 중립면 이상에 한정한 상관과 선택 표본 수입니다. 실제 데이터에서 한 채널이 상수이거나 조건에 맞는 표본이 없으면 상관을 정의할 수 없습니다.

<a id="iterate"></a>

## Composable Learning · 후보 변경의 영향 읽기
<!-- everlight {"key":"iterate","keywords":["composable learning","material reconstruction","재질 재현","반복 개선","조건부 PBR"],"apiRefs":["everlight-engine/observation/analysis#compare","everlight-engine/observation/analysis#rows","everlight-engine/observation/analysis#structure","@everlight/rendering/material#materialPattern","@everlight/rendering/material#materialPerception","@everlight/rendering/material#reviewMaterialAppearance"]} -->

같은 분석식으로 기준과 두 후보의 Descriptor를 얻었다면 `previous = a.compare(reference, first, rules)`, `current = a.compare(reference, second, rules, previous)` 순서로 비교합니다. `a.rows(current, { sort: 'distance' })`의 `delta`는 후보 값에서 기준 값을 뺀 값이고, `change`는 현재 거리에서 이전 거리를 뺀 값입니다. 상관의 부호가 반대일 때 높이 오차만으로는 이 차이를 발견할 수 없습니다.

구조·외관·비용 중 유지해야 하는 특성을 따로 적습니다. 다음 관측식과 수정할 생성 함수는 실험자가 고릅니다. 사람이 시각적으로 확인할 때는 두 후보의 조명, 노출, 시점과 실제 면적을 맞춥니다. [재현 검증](../../../skills/everlight/references/verification/material-reconstruction.md)에서 판정과 미측정 항목을 구분합니다.

<a id="compute"></a>

## GPU Compute · 값 변경과 실행 계획 재사용
<!-- everlight {"key":"compute","keywords":["GPU material bake","GPU Compute","materialPairBake","shader recompilation","시드 변경","셰이더 재컴파일"],"apiRefs":["@everlight/rendering/material#planMaterial","@everlight/rendering/material#materialSeedHost","@everlight/rendering/material#materialBake","@everlight/rendering/material#materialPreviewBake","@everlight/rendering/material#materialPairBake"]} -->

| 필요한 결과 | 선택과 확인 |
|---|---|
| CPU 기준 평면 | `bakeMaterial`은 즉시 표본을 계산합니다. |
| GPU 물리 평면 | `planMaterial`의 `compute: 'prefer'`는 지원 장치에서 저장 텍스처를 사용합니다. `'require'`는 Compute를 쓸 수 없으면 거부합니다. `materialBake`는 렌더 문서에 연결할 피처를 만듭니다. |
| 표시용 미리보기 | `materialPreviewBake`는 색·법선·ORM과 높이를 묶습니다. 표시용 거칠기에는 잃어버린 기울기 분산이 포함됩니다. |
| 전체 격자의 한 쌍 통계 | `materialPairBake`가 두 채널의 생성과 집계를 결합합니다. 마지막 두 텍셀만 캡처합니다. |

[GPU 검산 경로](../../../skills/everlight/references/patterns/material-gpu-compute.md)를 따라 입력 하나를 바꾸고 같은 값을 다시 제출합니다. 뷰 준비, 값 변경 후 실행, 결과 읽기를 따로 잽니다. 같은 입력에서 실제 패스가 생략됐는지 확인합니다. CPU 시편이 통과해도 장치 실행은 별도 검증입니다.
