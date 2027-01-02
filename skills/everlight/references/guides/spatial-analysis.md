---
id: guides/spatial-analysis
kind: guide
parent: guides
title: Spatial Analysis로 구조와 채널 관계 관측하기
summary: 물리 단위가 맞는 입력에 같은 분석식을 적용하고 조건별 표본 수와 대역별 편차를 읽는다.
keywords: [texture.profile, texture.bind, 텍스처 평가, Spatial Analysis, 공간 분석, 공간 구조, conditionalDescriptor, 조건부 관측, scaleResiduals, 다중 스케일 잔차, 상관관계, PBR channel correlation, materialSpatialSource, spatial descriptor]
related: [guides/procedural-material, guides/composable-learning, patterns/material-composition, patterns/material-gpu-compute, verification/material-reconstruction]
guideRefs: [rendering/material#observe, rendering/material#iterate]
tests: [tests/spatial-analysis/p0/profile.test.ts, tests/spatial-analysis/conditional/analysis.test.ts, tests/spatial-analysis/refinement/scales.test.ts, tests/everlight-skill-material.test.mjs]
---

## 텍스처 평가식 재사용

`texture.profile()`은 기존 Spatial Analysis의 선언을 반환한다. `analysis.request`로 필요한 항목을 고르고 컴파일한 다음 `texture.bind(plan, observation)`으로 필요한 채널만 연결한다. 반환된 `state`가 `need`이면 `slot`과 `reason`을 확인한다. 직접 정한 슬롯과 영역 입력은 `analysis.execute`에 직접 연결한다.

- 분포와 패턴은 `brightness`, `elevation`, `finish`, `direction`, `detail`, `relief`, `colorSeam`, `heightSeam`을 쓴다. 앞 세 항목은 평균과 분산 등 모멘트, `detail`과 `relief`는 휘도와 높이의 스펙트럼 대역이다. `colorSeam`은 선형 휘도만 본다. 같은 밝기의 다른 색은 별도로 확인한다.
- `heightRoughness`, `heightLuma`, `roughnessLuma`는 세 채널을 쌍으로 묶는다. 평균이 맞더라도 상관의 부호가 다르면 마스크 연결을 확인한다. 상수 채널이나 표본 부족으로 정의되지 않는 상관은 결측으로 남긴다.
- `analysis.profile({ ...texture.profile().outputs, ...추가식 })`으로 재합성한다. 스펙트럼과 방향 분포는 값 하나로 판단하지 말고 분포 거리도 확인한다. [실행 시편](../../scripts/texture.mjs)의 `compare`는 높이와 휘도의 세 대역 잔차를 별도로 반환한다.

## 입력부터 맞추기

[시편의 replay](../../scripts/material.mjs)는 완전한 생성 타일을 `materialSpatialTile(tile, extentM, commit, boundary)`에 넣어 중립면 기준 높이와 물리 거칠기를 얻는다. 측정 원본은 등록된 각 맵을 `MaterialObservation`의 `samples`에 넣는다. 파일을 읽고 단위를 보정하는 작업은 입력 측에서 한다.

- 가로·세로, `extentM`, 좌표 원점, 위에서 아래로 읽는 셀 중심과 경계 처리를 맞춘다. 같은 판의 맵에 같은 `commit`을 주고 내용이 바뀌면 판을 갱신한다. 결측 영역은 `validity`, 피복은 `coverage`로 구분한다.
- 높이는 `heightM`와 `datum`, 법선은 디코딩한 벡터와 `normalY`의 `up` 또는 `down`, 색은 RGB와 `colorEncoding`의 `linear` 또는 `srgb8`이 필요하다. 밝기에서 추정한 높이는 추정 근거와 단위를 명시한다. 깊이 범위를 모르면 물리 경사 판정을 보류한다.
- `materialSpatialSource(observation, role)`에서 `state === 'ok'`일 때 `source`를 연결한다. `need`라면 누락된 채널·좌표·축·전달함수 등 `reason`을 기록한다. 미측정 값을 0으로 대체하면 평균과 상관이 바뀐다.

## 원본 채널을 분석 쪽에만 연결하기

여기서는 파일 대신 왼쪽에서 오른쪽으로 증가하는 합성 경사면을 기준으로 쓴다. 실제 맵은 `samples`에 디코딩한 채널 배열을 넣고 실제 면적·기준면·판·출처를 지정한다. 이 예의 깊이와 면적은 검산용이다.

```sh
node --import tsx --input-type=module <<'JS'
import { materialSpatialSource } from '@everlight/rendering/material'
import * as a from 'everlight-engine/observation/analysis'
import { sample, replay, observe } from './skills/everlight/scripts/material.mjs'
const doc = sample()
const { width, height, extentM } = doc.render
const u = Float32Array.from({ length: width * height }, (_, i) => (i % width) / (width - 1))
const input = {
  samples: { width, height, extentM, heightM: u.map(x => (x - 0.5) * 0.002), roughness: u },
  commit: 'ramp-1', datum: 'neutral', boundary: 'valid',
  evidence: { height: 'derived', roughness: 'derived' }
}
function channel(name) {
  const item = materialSpatialSource(input, name)
  if (item.state !== 'ok') throw Error(item.reason)
  return item.source
}
const reference = await observe({ height: channel('height'), roughness: channel('roughness') })
const candidate = await observe(replay(doc, doc.bundle.digest))
console.table(a.rows(a.compare(reference, candidate)).rows.map(
  ({ feature, state, delta }) => ({ feature, state, delta })
))
JS
```

두 입력에서 모두 높이에 비례해 거칠기가 증가한다. 상관의 차이는 거의 0이지만 한쪽은 경사면이고 다른 쪽은 불규칙한 표면이다. 아래의 방향과 자기상관으로 차이를 더 살펴볼 수 있다.

`compare`는 분석식, 공간 컨텍스트, 역할·단위·기준면·인코딩의 일치를 검사한다. 예를 들어 sRGB 원본과 선형 생성색은 같은 선형 색 공간으로 실제 변환한 뒤 등록하고 변환 이력을 남긴다. 메타데이터만 바꾸면 측정의 의미가 달라진다.

## 한 번 선언하고 입력 교체하기

아래에서 생성된 표면과 별도의 경사 지형에 같은 분석 계획을 적용한다. 두 도메인의 평균을 직접 비교하려면 기준면과 공간까지 맞아야 한다.

```sh
node --import tsx --input-type=module <<'JS'
import * as a from 'everlight-engine/observation/analysis'
import { sample, replay } from './skills/everlight/scripts/material.mjs'
const doc = sample()
const h = a.input('h', { quantity: 'height', unit: 'm' })
const p = a.profile({ ...a.structure(h, [1, 2]).outputs, level: a.moments(h) })
const plan = a.compile(a.request(p, ['level', 'lag0_1']))
if (!plan.ok) throw Error(JSON.stringify(plan.error))
const terrain = a.grid({
  width: 32, height: 32, step: [1, 1], axes: ['x', 'z'],
  quantity: 'height', unit: 'm', role: 'elevation',
  values: Float64Array.from({ length: 1024 }, (_, i) => (i % 32) / 10)
})
for (const source of [replay(doc, doc.bundle.digest).height, terrain]) {
  const out = await a.execute(plan.value, { h: source })
  if (!out.ok) throw Error(JSON.stringify(out.error))
  console.log(source.channel.role, out.value.features)
}
JS
```

보관할 분석식은 `a.request(p, features)`를 JSON으로 남긴다. `compile`은 요청한 출력의 의존성을 계획한다. `execute`가 돌려준 Descriptor의 `features`에서 값·단위·상태·세부 분포를 확인한다. 원본 Descriptor를 재사용할 때는 원본 판, 보정, 영역과 프로파일이 일치하는지 확인한다.

## 어떤 차이를 볼 것인가

- **구조** · `a.structure`의 방향, 축별 직선 지지와 자기상관을 본다. 지연 거리는 격자 칸 수에 표본 간격을 곱해 해석한다. `materialPattern`의 `tiling`은 `repeat` 경계, `slope`는 물리 높이, `grains`와 `cracks`는 완전한 피복이 필요하다. 임계값과 연결 기준도 남긴다.
- **스케일** · `await a.scaleResiduals(reference.height, candidate.height)`는 블록 평균 B₂와 Bₖ를 사용해 `x − B₂`, `B₂ − Bₖ`, `Bₖ`의 표준편차를 비교한다. 기본 k는 8이다. 원점과 표본 간격을 맞추고 온전한 블록, 균일 가중치와 여러 큰 블록을 확보한다. 진폭이 같아도 위치와 모양은 다를 수 있다.
- **관계** · `a.correlation(a.pair(h, r))`로 동일 위치의 두 채널을 관측한다. [상관식만 요청하는 예](../../../../docs/guides/rendering/material.ko.md#observe)에서 한 슬롯씩 바꿔 본다. 상수 채널의 상관은 정의되지 않는다.
- **조건** · `await a.conditionalDescriptor(plan, bindings, [{ input: 'height', field: 'value', unit: 'm', min: 0 }])`에서 `plan`은 컴파일된 값이고 `height`는 시편의 입력명이다. 여러 조건은 모두 만족해야 한다. 하한은 포함하고 상한은 제외한다. `gradient`와 `laplacian`은 선택 전에 원래 이웃에서 계산한다. 양쪽의 `selected / eligible`을 함께 보고 작은 표본이나 피복 변화가 해석을 바꾸는지 확인한다.

[후보 간 변화 읽기](composable-learning.md)에서 다음 관측을 고른다.
