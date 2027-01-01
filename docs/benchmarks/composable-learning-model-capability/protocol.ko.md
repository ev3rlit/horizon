# 01 실행 절차 · 운영자용

[실험 질문과 비교 조합](README.md) · [조건표](round-01.json) · [공통 지시문](prompt.ko.txt) · [독립 평가](evaluation.ko.md)

조건표는 실행 전 계획이다. 실제 실행 시 복사본에 누락된 판과 해시를 채우고 변경 불가로 보관한다. 이 문서와 조건표는 제작 환경 밖에 둔다.

## 1. 공통 입력 준비

[가져오기 코드](../../../examples/studio/scripts/coast/build.mjs)와 로컬 `catalog.json`의 `scree`를 대조한다. 첫 회차 기준은 다음 세 파일이다. `-low` 미리보기, 다른 재질, 원본 ZIP과 가공본을 섞지 않는다.

| 입력 | 해상도 | 읽는 법 |
| --- | --- | --- |
| `scree-albedo.jpg` | 2048² | sRGB 색상. 선형 비교를 할 때 전달함수를 먼저 푼다. |
| `scree-normal.jpg` | 2048² | 가져오기 단계에서 방향을 맞춘 접공간 법선. Y는 위쪽이다. 각 성분을 −1~1로 변환하고 정규화한다. |
| `scree-arm.jpg` | 1024² | R은 cavity를 반영한 AO, G는 거칠기, B는 상대 높이다. B를 금속성으로 해석하지 않는다. |

평면은 3 × 3 m다. 카탈로그의 깊이 범위 0.027 m에 맞춰 높이 기준을 `(B / 255 − 0.5) × 0.027 m`로 통일한다. 이는 가져온 데이터에 정한 중립면이다. 독립적인 물리 높이 실측으로 간주하지 않는다. 원래 ZIP은 기본 다운로드 위치에서 확인되지 않았다. 이번 PBR 입력은 JPEG로 변환된 자료이며 채널 압축과 해상도 차이가 있다. 원본 아카이브로 바꿀 경우 모든 조건에 같은 입력을 쓰고 별도 회차로 남긴다.

저장소 루트에서 로컬 입력을 검산한다. 이 명령은 에이전트를 실행하지 않는다.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const plan = json('docs/benchmarks/composable-learning-model-capability/round-01.json')
const r = plan.reference
const source = json('examples/studio/scripts/coast/sources.json')[r.sourceKey]
const local = json(join(r.localDirectory, 'catalog.json'))[r.sourceKey]
assert.equal(source.id, r.id)
assert.equal(local.id, r.id)
assert.deepEqual(local.extent, [...r.extentM, r.heightRangeM])
for (const map of r.maps) {
  const data = readFileSync(join(r.localDirectory, map.file))
  assert.equal(createHash('sha256').update(data).digest('hex'), map.sha256, map.file)
}
const pairs = plan.conditions.map(c => c.model + '/' + c.effort)
assert.equal(pairs.length, 7)
assert.deepEqual([...new Set(plan.conditions.map(c => c.model))].sort(),
  ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra'])
assert.equal(new Set(pairs).size, pairs.length)
const runs = pairs.length * plan.budget.runsPerCondition
console.log(r.id, r.maps.length, 'maps', runs, 'runs', runs * plan.budget.maxCandidatesIncludingInitial, 'candidate limit')
JS
```

## 2. 제작자에게 보이는 범위

| 동일하게 제공 | 운영자만 보관 |
| --- | --- |
| 공통 필수 규칙과 단일 Everlight 스킬, 스킬에서 여는 일반 자료와 검산 예제 | 모델 배정표, 이 실험 문서, 독립 평가식과 블라인드 대조표 |
| 동일 커밋의 제품 엔진과 의존성, 동일한 CLI·공개 API 조회 환경, 분석 및 GPU 사용 권한 | 이전 재현 코드·IR·이미지·보고서, 개발 실험과 다른 실행의 캐시·출력 |
| 세 PBR 맵과 채널·단위 설명, 입력 및 제출 경로, 시간과 후보 한도 | 대화 이력, 개인 기억, 사용자 중간 피드백, 다른 에이전트와의 통신 |

1. 엔진 커밋과 실제 스킬 트리, 공통 규칙, 의존성, CLI 색인, 장치·드라이버와 평가 설정을 기록한다. 미커밋 스킬이 빠지지 않게 실제 배포본을 확인한다. 스킬 판과 작업 공간의 파일 목록·바이트를 각각 고정한다.
2. 허용할 파일만 복사한 공통 실행 환경을 만든다. 읽기 전용 엔진과 실행별 쓰기 공간을 분리한다. 홈·임시 파일·캐시·로그를 공유하지 않는다. Git 이력, 외부 검색, 상위 작업 공간과 공유 자산 경로를 통한 우회 열람도 차단한다. 워크트리만 나누면 Git 이력과 다른 디렉터리가 남을 수 있다.
3. 스킬의 참고 링크와 API 검색 결과, 필수 규칙이 여는 이력까지 확인한다. 이전 해답이 노출되는 기록은 공통 규칙의 의미를 유지한 동일한 실험용 발췌본으로 분리한다. 필수 규칙을 지키면서 분리할 수 없으면 격리 미확보로 기록한다. 과제 지시문에 추가 풀이 힌트를 넣지 않는다. 공통 스킬 자체에는 구조 관측 안내가 있으므로 이 실험은 **같은 스킬에서 단서를 찾아 적용하는 능력**을 관측한다.
4. 제작 전 빈 세션에서 허용된 CPU 시편, API 조회, GPU 사용 가능 여부와 금지 자료의 접근 차단을 시험한다. 배포본에 답안이나 타 실행이 보이면 고친 뒤 다시 확인한다. 모델·추론 수준이 지원되지 않으면 다른 조합으로 대체하지 않는다.
5. 실행 순서를 무작위로 정해 비공개 기록에 보존한다. 같은 GPU를 쓰는 제작은 겹치지 않게 배치하고 동일한 초기 캐시 정책을 쓴다. 각 실행은 이전 대화를 상속하지 않는 새 에이전트 한 명이 맡는다.

## 3. 제작과 제출

제작자의 과제 본문은 [공통 지시문](prompt.ko.txt) 그대로다. 공통 운영 조건은 환경에서 동일하게 제공한다. 제품 엔진은 수정하지 않는다. Spatial Analysis, GPU Compute, 시각 관측과 수동 조정의 선택은 자유다. 제작자에게 특정 기법 사용을 요구하거나 평가용 목표 수치를 알려 주지 않는다.

- 준비가 끝나고 과제를 전달한 시각부터 도구 대기를 포함해 30분이다. 첫 후보부터 최대 8개다. 충분하다고 판단하면 즉시 끝낼 수 있다.
- **후보 1개**는 비교 대상으로 생성하거나 평가한 서로 다른 생성 규칙 또는 매개변수 구성 한 벌이다. 배치에 들어 있는 서로 다른 구성은 각각 센다. 같은 구성의 해상도·조명·검증 시드 변경은 관측으로 센다. 시드 자체를 선택해 최종 형태를 고르면 그 탐색은 후보로 센다. 실패한 실행과 재시도도 별도 기록한다.
- 8번째 후보 이후 새 후보를 만들지 않는다. 남은 시간에 기존 후보 중 하나를 고르고 저장할 수 있다. 최종 IR 한 개와 필요한 정의, 재생 조건, 관측 근거와 한계를 제출한다. 원본을 재생 의존성이나 내장 데이터로 넣지 않는다.
- 제출·조기 종료·시간 만료 시 작업 공간을 동결한다. 제출자가 지정한 마지막 최종본만 평가한다. 지정이 없으면 미제출로 남긴다. 평가자가 가장 좋은 중간안을 골라 주지 않는다.
- 운영자는 각 후보의 판, 도구 호출, 관측, 수정과 선택 사유 등 공개된 증거를 남긴다. 내부 사고 과정은 수집하지 않는다. 기록이 없으면 해당 판단의 근거를 미관측으로 둔다.

## 4. 종료와 재시험

7개 조건을 한 번씩 시도한 뒤 멈춘다. 시간 초과, 미제출, 재생 실패도 시도에 포함한다. 노출·장치 장애·잘못된 배정은 환경 문제로 분리하고 원래 자료를 보존한다. 비교가 깨진 실행은 품질 순위에 넣지 않는다. 미실행 조건이 있으면 부분 결과로 표시한다.

모든 조건에 상태와 근거가 있고 유효 제출의 재생·공통 평가 및 사용자 익명 판정이 끝나면 회차를 마친다. 사용자 판정 전에는 정량 결과까지만 보고한다. 추가 반복은 결과가 엇갈린 쌍과 확인할 가설을 먼저 적고 별도 회차에서 같은 횟수로 진행한다. 첫 회차의 예산을 자동으로 늘리지 않는다.
