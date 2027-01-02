---
id: guides/composable-learning
kind: guide
parent: guides
title: Composable Learning으로 관측에서 재합성까지
summary: 관측한 차이와 생성 원인에 대한 가설을 구분하고 한 변경이 개선하거나 훼손한 특성을 기록한다.
keywords: [Composable Learning, 휴리스틱, 가설, 반복 개선, 재질 재현, material reconstruction, metrics, compare, 모델 비교, 독립 에이전트]
related: [guides/spatial-analysis, guides/procedural-material, patterns/material-composition, verification/material-reconstruction]
guideRefs: [rendering/material#iterate, rendering/material#observe]
tests: [tests/everlight-skill-material.test.mjs, tests/spatial-analysis/p0/profile.test.ts]
---

## 다음 편집을 정하는 근거

먼저 어떤 구조가 눈에 띄는지 관측한다. 분포가 같아도 배열·간격·방향과 연결성은 달라질 수 있다. 기준과 후보를 같은 면적에서 보고 유지할 특징과 지금 바꿀 특징을 고른다. 사람이 충분하다고 한 부분은 유지한다. 가설과 생성 함수, 평가 기준은 과제에 맞게 직접 선택한다.

[시편](../../scripts/material.mjs)의 `compare`를 실행하면 높이의 평균과 세 대역 차이가 모두 0이다. 거칠기 반응을 반전한 후보의 상관은 약 −1이고 기준은 약 +1이다. 이때 높이의 세기를 바꾸겠다는 가설은 관측만으로 뒷받침되지 않는다. 같은 높이를 공유하는 다른 출력을 [추적](../patterns/material-composition.md)하면 바꿀 곳을 좁힐 수 있다.

## 개선과 악화를 함께 읽기

```sh
node --import tsx --input-type=module <<'JS'
import * as a from 'everlight-engine/observation/analysis'
import { sample, replay, observe } from './skills/everlight/scripts/material.mjs'
const measure = doc => observe(replay(doc, doc.bundle.digest))
const reference = await measure(sample())
const rules = { response: { metric: 'absolute' } }
const prior = a.compare(reference, await measure(sample(true)), rules)
const next = a.compare(reference, await measure(sample(false, 11)), rules, prior)
console.table(a.rows(next, { sort: 'distance' }).rows.map(
  ({ feature, state, delta, distance, change }) => ({ feature, state, delta, distance, change })
))
JS
```

- `delta`는 후보 값에서 기준 값을 뺀 값이고 `distance`는 선택한 거리다. `change`는 이번 거리에서 이전 거리를 뺀 값이다. 음수이면 해당 항목이 개선됐다. `null`이면 값을 계산할 근거가 있는지 먼저 확인한다.
- 위 후보에서는 상관이 회복되지만 평균 높이 차이가 생긴다. `moments`의 비교값은 평균이다. 분산은 `details`, 대역별 변화는 [잔차 관측](spatial-analysis.md)을 본다. m 단위 오차와 무차원 상관 거리는 서로 크기를 바로 비교할 수 없다.
- 원본 판, 분석식과 규칙을 고정한다. 프로파일을 수정했다면 기준과 이전 후보도 다시 계산한다. 여러 입력을 한꺼번에 바꾼 사례에서 원인을 밝히려면 한 가지씩 되돌려 본다.
- 매번 전체 이미지를 읽을 필요는 없다. 수치와 인상이 어긋나거나 새로운 구조가 의심되면 해당 영역과 조명부터 확인한다. 짧은 수동 편집과 사용자 피드백으로 결정해도 된다. 채택한 정의와 입력 범위, 관측식, 기각한 가설과 이유를 남긴다.

## 사용자 피드백을 한 번의 편집으로 옮기기

- “모양은 좋고 결만 약하다”면 기존 좌표·경계·높이를 유지한다. 다른 IR에서 미세 결 출력과 그 의존성만 가져와 보호 영역 밖에 합성한다. 색과 거칠기를 바꾼 경우 높이와 법선의 동일성을 검산한다.
- “잔가지 모양과 색이 비슷하다”면 먼저 배치와 피복을 보존한다. 개체 ID로 긴 곡선·꺾임·분기 유형과 수피 색을 선택한다. 픽셀마다 색을 다시 뽑으면 한 가지 안에서 무늬가 끊어진다. 기본 줄기에는 `fallenStem@1`을 쓰고 필요할 때 별도 경로로 분기를 합성한다. 이 함수 자체는 분기를 만들지 않는다.
- 수치와 인상이 다르면 전체 점수를 맞추기 전에 보존할 부분과 바꿀 부분을 나눠 본다. 봉제선 안팎이나 박리층 안팎을 비교하고, 같은 조건에서 확대해 사람이 선택할 수 있게 한다. 위치가 달라도 되는 재료에는 픽셀 오차만으로 결론 내리지 않는다.

## 모델·추론 수준 비교를 요청받은 경우

같은 엔진 판과 스킬, 원본 접근 범위, 작업 지시, 사용할 도구와 예산을 고정한다. 실행마다 이전 대화가 없는 세션과 별도 출력 경로를 쓴다. 기존에 푼 재질의 IR·수치, 다른 제작자의 결과와 평가자의 힌트는 주지 않는다. 실제 적용된 모델과 추론 수준을 기록한다.

제출을 마친 뒤 [공통 검증](../verification/material-reconstruction.md)에서 후보 이름을 가리고 같은 조건으로 다시 생성한다. 작업 중 피드백이 있었다면 독립 실행과 분리한다. 한 번의 결과는 해당 과제에서의 관찰로 남긴다.
