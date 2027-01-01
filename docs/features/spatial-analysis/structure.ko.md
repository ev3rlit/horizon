# 공간 구조를 보고 생성 함수를 고를 수 있는가

2027-01-01 · [시편과 가설 비교](evidence-structure/comparison.html) · [04A 결과](improvement.ko.md) · [사전 계획](evidence-structure/plan.json) · [검산 판정](evidence-structure/verdict.json) · [직접 사용](#usage) · [재검산](#checks)

**AI는 이미지와 재질명 없이도 판재의 평행한 홈과 벽돌의 엇갈린 줄눈을 구분해 서로 다른 생성 함수를 골랐다.** 나무판에서는 가로 13칸마다 이어지는 세로 홈을 만들었다. 벽돌에서는 17칸 × 9칸 단위를 만들고 다음 행을 반 칸씩 밀었다. 나머지 네 표면에는 반복 격자를 넣지 않았다.

**기존 B를 교체할 수 있는 결과는 0종이다.** 새 골격 6개가 구조 조건을 통과하고 그중 5개에서 기존 보조 오차가 줄었다. 동시에 04A에서 B가 맞춘 주 오차는 6개 모두 커졌다. 따라서 생성 IR은 재사용할 **구조 예제**로 남겼다. 새 제작 도구는 골격과 보존할 특성을 따로 판정한다. 필수 보존 조건이 없거나 근거가 부족하면 교체 판단을 보류한다.

## 1. 04A가 드러낸 문제

[04A](improvement.ko.md)에서 A는 이미지를 보며, B는 메트릭을 보며, C는 메트릭으로 편집한 뒤 동결된 시편을 한 번 확인하며 제작했다. 세 제작자가 따라야 할 기준은 같은 원본이다. A의 결과를 C에 넘겨 따라 그리게 하면 관측 방식과 함수 선택의 관계를 알 수 없다.

판재 B는 깊이와 노이즈 크기를 조절해 높이 폭 오차를 98.7% 줄였다. 그런데 그 수치만으로는 표면에 길게 이어지는 홈이 있는지 알 수 없다. C는 마지막에야 누락을 확인했다. 반대로 벽돌 B는 축별 반복 신호를 받은 뒤 기존 `brickPattern`을 썼다. 무엇이 반복되는지, 어디까지 이어지는지, 이웃한 줄의 상대 위치가 어떤지를 **첫 편집 전**에 제공하기로 했다. 골격을 고른 다음에야 노이즈를 주 구조로 쓸지 미세한 변화로 쓸지 결정할 수 있다.

| 원본에서 관측한 사실 | AI가 선택한 구성 | 실제로 남은 차이 |
| --- | --- | --- |
| [나무판](evidence-structure/results/s03/target.json) · X 방향 직선 지지율 0.718, Y 0.001, X 반복 13칸, 음의 왜도 | [s03](evidence-structure/ir/s03.json) · `stripes`의 좁은 띠를 `1 − mask`로 파고, 좌표를 [3, 1]로 바꾼 `noise`를 `blend`로 섞었다. 띠 간격 선언은 0.105 m다. | [결과](evidence-structure/results/s03/3.json)의 지지율은 0.731 / 0.001, 간격은 13칸이다. 평균 선형 RGB는 원본 [0.153, 0.133, 0.106]에 비해 [0.041, 0.034, 0.027]로 어둡다. |
| [벽돌](evidence-structure/results/s04/target.json) · X/Y 간격 17/9칸, 한 행 아래에서 가로 반 칸을 더 옮기면 상관이 0.086 증가 | [s04](evidence-structure/ir/s04.json) · `brickPattern`에 66.5 × 36 mm와 `shift = 0.5`를 주고, `brick`과 `cellId`를 곱해 높이를 달리했다. `mortar`는 색에도 썼다. | [결과](evidence-structure/results/s04/3.json)의 두 간격은 일치했다. 이동에 따른 상관 증가는 0.400으로 과장됐다. 전체 방향 오차도 B의 0.1323에서 0.4852로 커졌다. |

나무판 A도 세로 홈을 만들었다. 그러나 반대 축에서 검출한 가장 큰 직선 변화는 원본 0.072, A 1.414, 새 골격 0.090이다. A의 불필요한 가로 이음까지 정답으로 복사할 이유가 없다. 기존 B의 세로 홈 지지율은 0.028이었다. 제작자에게 보이지 않은 [별도 검사](../../../tests/spatial-analysis/structure/score.mjs)에서도 세로로 반 창 떨어진 가로 차분 벡터의 코사인이 원본 0.661, B −0.009, 새 골격 0.735였다. 이 측정은 긴 선의 연속성에 대한 보조 근거다.

## 2. 공통 관측과 제작을 나눈 방법

| 층 | 이번에 확인한 동작 |
| --- | --- |
| [Spatial Analysis](proposal.ko.md#structure) | [`lineSupport@1`](../../../packages/engine/src/observation/math/orientation.ts) 하나를 추가했다. [`structure`](../../../packages/engine/src/observation/analysis/profile.ts)는 이를 기존 방향 텐서와 축별 `pair → correlation`에 합성한다. [실행기](../../../packages/engine/src/observation/analysis/execute.ts)는 요청한 특징만 계산한다. 코어는 재질명·원본 경로·생성 함수 목록을 모른다. |
| [재질 프로파일](../../../scripts/composable-learning/structure.mjs) | 채널은 중립 영점의 높이(m), 분석 영역은 경계 밖을 잇지 않는 완전한 2D 창이다. [저장한 분석 IR](evidence-structure/profile.json)에 높이 모멘트도 합성했다. 두 축 모두 반복 근거가 있을 때에만 대각 이동 관측을 추가한다. 봉우리 선택과 조건 분기는 현재 호스트에서 수행한다. |
| [Composable Learning](../composable-learning/proposal.ko.md#structure) | AI가 가설과 대안, 둘을 구별할 관측, 사용할 함수와 연결, 예상 결과를 정한다. [제작 도구](../../../scripts/composable-learning/material.mjs)는 엔진의 기존 함수 22개의 설명·입출력·단위·옵션을 제공한다. 특정 재질에 맞는 조합을 자동으로 추천하거나 탐색하지 않는다. |
| [실행과 검토](../../../scripts/composable-learning/author.mjs) | 골격은 기존 함수 최대 16개와 `relief` 출력으로 선언한다. 사용되지 않는 노드, 잘못된 포트·단위, 외부 에셋, 제작자가 정한 노드별 시드를 허용하지 않는다. 구조가 통과하면 골격을 잠그고 최대 8개의 추가 함수로 색·거칠기·깊이를 정한다. 최종 결과에서 구조를 다시 확인한다. |

### 구조 검사의 범위

- **긴 선과 방향**　같은 위치의 부호 있는 전진차분을 직교 방향으로 평균한 뒤 그 에너지를 전체 경사 에너지로 나눈다. X에서 큰 값은 세로로 이어지는 경계를 뜻한다. 두 축 각각 지지율 차이 ≤ 0.22를 요구한다. 지지율이 0.10 미만인 축에서는 최대 투영 경사 증가도 0.70 이하여야 한다. 방향은 이방성을 길이로 하고 법선각을 두 배로 한 벡터 사이 거리의 절반이 0.18 이하여야 한다. 원본 왜도의 절댓값이 0.5 이상이면 부호도 확인한다.
- **반복과 행 이동**　축마다 1~44칸의 상관을 조회한다. 2칸부터 상관 ≥ 0.10, 양쪽 골과의 차이 ≥ 0.05인 국소 봉우리를 찾는다. 두 배 거리 주변에도 봉우리가 있어야 한다. 허용 폭은 첫 간격의 20%와 한 칸 중 큰 값이다. `null`은 미확정이다. 한 축이라도 지지율 ≥ 0.30과 간격이 함께 확인되면 원본에서 확인된 각 간격을 같은 허용 폭으로 검사한다. 반 칸을 함께 옮겼을 때 상관 증가가 원본에서 0.05보다 크면 후보도 최소 0.025를 요구한다.
- **불규칙한 표면**　강한 직선과 반복의 결합이 없으면 1·2·4·8·16·32칸 상관의 평균 절대차를 축마다 0.18 이하로 제한한다. 원본에서 미확정인 축에 강한 직선과 새 반복이 함께 생기면 실패한다. [콘크리트 첫 골격](evidence-structure/results/s05/2.json)은 두 축의 상관 오차로 탈락했고 [다음 골격](evidence-structure/results/s05/3.json)은 통과했다.
- **한계**　경사면도 직선 지지율이 높다. 대각선·곡선·짧은 선은 전체 폭으로 평균할 때 약해지고, 두 번째 주기가 창 밖에 있으면 긴 간격을 놓칠 수 있다. 평탄하거나 누락된 자료는 미측정이다. 흙은 중립 초기 IR도 구조 기준을 통과했다. 이 기준만으로 작은 입자의 크기와 밀도, 결함, 실제 질감의 유사성을 확정할 수 없다.

이 수치는 04A를 보고 정한 개발용 기준이며 [후속 실행 전 등록](evidence-structure/plan.json)했다. 새 기준으로 기존 A/B/C를 다시 읽은 수치는 사후 진단에만 쓴다. 04A의 성공 판정과 선택은 그대로 유지했다.

## 3. 같은 원본에서 무엇이 나아지고 악화됐나

표의 화살표는 판정 시드 101에서 **기존 04A B → 구조를 먼저 관측한 별도 제작 결과**다. 두 값 모두 원본에 대한 오차이며 작을수록 좋다. [직접 대조한 원값](evidence-structure/crosscheck.json)과 [원래 계산식](improvement.ko.md)을 함께 제공한다.

| 재질 · 새 IR | 골격에서 선택한 함수 | 기존 주 오차 | 보조 오차 |
| --- | --- | ---: | ---: |
| [모래](evidence-structure/ir/s01.json) | 좌표 변환 두 번과 다중 스케일 노이즈 | 높이 폭 0.397 → 7.837 mm | 방향 TV 0.1233 → 0.0660 |
| [흙](evidence-structure/ir/s02.json) | 한 축을 늘린 좌표의 노이즈 | 입자 지름 0.947 → 27.693 mm | 높이 폭 2.839 → 2.824 mm |
| [나무판](evidence-structure/ir/s03.json) | 평행 분할, 반전, 좌표 변환, 노이즈, 혼합 | 높이 폭 0.052 → 0.188 mm | 방향 TV 0.5378 → 0.1883 |
| [벽돌](evidence-structure/ir/s04.json) | 행이 엇갈린 사각 분할과 셀별 혼합 | 상관 MAE 0.0325 → 0.1227 | 면적률 0.0317 → 0.0801 |
| [콘크리트](evidence-structure/ir/s05.json) | 좌표 변환, 노이즈, 거듭제곱 | 입자 지름 7.884 → 32.709 mm | 방향 TV 0.1023 → 0.0675 |
| [암석](evidence-structure/ir/s06.json) | 회전·축척을 적용한 좌표의 노이즈 | 방향 TV 0.0368 → 0.0694 | 높이 폭 1.346 → 0.793 mm |

높이 폭은 P95−P5, 입자 지름은 각 표면의 상위 20% 높이 영역에서 8방향으로 연결된 성분의 등가 지름 P10·50·90을 사용한다. 방향 TV는 12칸 방향 분포의 총변동거리다. 상관 MAE는 축마다 21개의 지연에서 얻은 자기상관의 평균 절대차다. 반복 간격만 같아도 나머지 지연에서 오차가 커질 수 있다. 면적률은 중립 높이 이상인 비율이다.

### 보존 조건을 추가한 이유

검산 이후 [표면 관측](../../../scripts/composable-learning/detail.mjs)과 [조건 합성](../../../scripts/composable-learning/review.mjs)을 추가했다. `error.step`, `error.size`, `error.axis`, `error.pitch`, `error.area`를 필요에 따라 기존 평가 IR로 요구할 수 있다. 휘도·거칠기의 평균과 표준편차, 높이 구간별 휘도 차, 높이와 거칠기의 상관도 별도 조건으로 쓸 수 있다.

[사후 검산](evidence-structure/verdict.json)은 저장해 둔 특징에 각 재질의 04A B 주 오차를 허용 상한으로 적용했다. 통과 0/6은 기존 성과를 하나도 잃지 않겠다는 가정의 결과다. 향후 허용 오차는 용도에 맞춰 제작 전에 정한다. 구조·보존 중 필수가 하나라도 실패하면 `fail`, 미확정이 남거나 필수 보존 항목이 없으면 `need`다. 둘 다 충족하면 `pass`다. 통과도 선언한 조건에 한정되며 재질 채택은 AI 또는 사용자가 결정한다.

<a id="usage"></a>

## 4. AI가 사용할 제작 경로

[후속 재합성 도구](refinement.ko.md#usage)는 아래 `finish` 경로를 유지하면서 `refine`으로 세부 요철을 추가하고 `fit`으로 보정 곡선을 검토할 수 있게 한다. 아래 6종은 그 기능을 추가하기 전의 고정 실험이다.

[로컬 제작 세션](../../../scripts/composable-learning/author.mjs)은 검산에서 사용한 관측식과 생성기 연결을 재사용한다. 호스트는 원본과 시드, 허용 기준을 고정하고 AI에는 `reference`와 `send`만 노출한다. 다음 예제는 엔진 루트에서 `node --import tsx --input-type=module`로 실행할 수 있다. 합성 줄무늬를 이용해 호출 순서를 보여 준다. 실제 AI가 제출한 여섯 가설과 선택은 [제작 원장](evidence-structure/ledger.jsonl)에 있다.

```js
import { openAuthoring } from './scripts/composable-learning/author.mjs'

const source = {
  commit: 'example', boundary: 'valid', datum: 'neutral',
  samples: {
    width: 128, height: 128, extentM: [1, 1],
    heightM: Array.from({length: 128 ** 2}, (_, i) => Number(i % 16 < 2) * 0.01)
  }
}
const policy = {
  schema: 'spatial-evaluation', version: 1,
  checks: [{ id: 'depth', from: 'error.step', unit: 'm', max: 0.0001, required: true }]
}
const session = await openAuthoring(source, { seed: 17, policy })
if (session.state !== 'ok') throw Error(session.reason)
const { reference, send } = session
console.log(reference.axes.map(x => x.pitch))
const { functions } = await send({
  op: 'hypothesis', hypothesis: '세로로 긴 띠가 한 축에서 반복된다.',
  alternative: '두 축에 가는 줄이 있는 격자다.',
  falsifier: '반대 축에도 강한 직선과 반복 간격이 함께 검출되면 첫 설명을 기각한다.'
})
console.log(Object.keys(functions), await send({ op: 'inspect', use: 'stripes@1' }))
const sketch = await send({
  op: 'sketch', prediction: '가로 16칸마다 세로 띠가 생긴다.',
  shape: {
    compose: [{ use: 'stripes@1', options: { as: 'bands', sizeM: 0.125, angle: 0, share: 0.125 } }],
    relief: { ref: 'bands', port: 'mask' }
  }
})
if (sketch.structure.status !== 'pass') throw Error(JSON.stringify(sketch.structure))
const final = await send({
  op: 'finish', prediction: '간격을 유지하고 높이 폭을 10 mm로 맞춘다.',
  coat: { compose: [], color: [0.1, 0.2, 0.3], roughness: 0.6, depthM: 0.01 }
})
console.log(final.review.status, final.declaration.bundle.digest)
```

- `openAuthoring`은 88~512칸의 두 축과 물리 크기가 있는 완전한 창을 받는다. `hypothesis`에서 대안과 기각 근거를 함께 제출하면 목록이 열린다. `inspect`로 탐색하고 `sketch`로 골격을 확인한다. 가설이나 골격을 다시 제출하면 이전 잠금이 풀린다. `finish`는 잠긴 높이 연결을 바꿀 수 없다. 제출 순서와 필드는 검사하지만 가설의 과학적 타당성은 사람이 검토할 수 있게 기록해야 한다.
- `measured.inputs`는 골격이 통과한 뒤에만 제공한다. 예를 들어 `from: 'candidate.luminance'`, `reference: 'reference.luminance'`, `distance: 'absolute@1'`, `unit: 'normalized'`를 기존 검사에 넣어 밝기를 보존한다. 입력 채널을 제공하지 않으면 관련 필수 조건은 보류한다. `finish`는 호스트가 직접 측정한 값을 쓴다.
- 호스트에서 개별 기능을 시험할 때는 `node --import tsx scripts/composable-learning/author.mjs list`, `inspect stripes@1` 또는 표준입력 JSON을 받는 `observe`, `sketch`, `finish`, `review`를 사용한다. 이 명령은 독립 도구다. 순서와 자료 격리가 필요하면 세션을 사용하고 AI에 원본이나 개별 명령 접근권을 주지 않는다. `review`는 신뢰할 수 있는 저장 관측만 받는다. 세션 자체가 실험 예산·권한·파일 격리를 제공하지는 않는다.
- 조건을 어겼을 때 구조부터 고쳐야 하는지, 골격을 유지하고 표면만 수정할지, 다른 영역을 더 관측할지 AI가 결정한다. 실제 후속 검산에는 [등록한 세션 규약](../../../tests/spatial-analysis/structure/protocol.mjs)을 사용했다. 이후 추가한 범용 제작 세션과 보존 검사는 합성 입력과 동결된 기록으로 확인했다.

<a id="checks"></a>

## 5. 검증 범위와 종료

- [04A 원장](evidence-04/ledger.jsonl)의 18실행·72평가에 [후속 원장](evidence-structure/ledger.jsonl)의 6실행·19평가를 연결했다. [검산기](../../../tests/spatial-analysis/structure/audit.mjs)가 선행 지문, 여섯 제작자, 중립 출력의 일치, 제출 순서·응답·함수·최종 골격을 확인한다. 첫 후보부터 두 시드와 판정·재생을 한 묶음으로 예약했다. 콘크리트만 4개, 나머지는 3개였다. 무효 요청은 0건이다.
- 이전 대화가 없는 개별 AI 세션 6개에 같은 지시문을 제공했다. 제작자는 128² 높이 관측과 시드 401에서 얻은 피드백만 사용했다. 구조 통과 뒤에는 외관 집계도 제공했다. 이미지·이름·기존 결과·시드 101의 채점은 전달하지 않았다. 제작자 분리는 도구 사용 지침과 전달 기록으로 확인했다. 운영체제 전체의 파일 접근을 추적하지 않았다.
- [사전 기준](evidence-structure/plan.json)은 판재·벽돌과 불규칙 표면 한 종 이상에서 제작자가 유지한 IR이 101에서도 통과하고 원본 없이 재생되는 것이다. [6개 모두](evidence-structure/summary.json) 충족했다. [독립 재생](evidence-structure/replay.json)은 읽기를 선언과 CPU 커널로 제한하고 쓰기·소켓 차단도 확인했다. 시편당 262,144바이트 평면 4개가 모두 일치했다. [별도 검산](evidence-structure/crosscheck.json)에서 원본 6개와 기존·신규 생성 결과 24개의 지지율·축별 상관 등 576개 값을 대조했다. 최대 절대차는 3.84 × 10⁻¹³ 이하였다.
- **누적 24실행·91평가로 중단했다.** 실행 상한에 먼저 도달했으므로 평가 잔량 5회를 사용할 수 없다. 공유 상한의 산술 잔량은 138실행·1,529평가다. 04A 완료 판정을 바꾸거나 04B·정식 비교·05를 시작하지 않았다. 이번 자료로 비용이나 시각적 품질의 우열을 판정하지 않는다. 토큰과 비용은 미측정이다. 재질당 한 번이며 관측 항목, 허용한 합성 방식, 편집 기회도 함께 달라졌다. 101은 제작자에게 숨겼지만 04A에서 이미 본 입력이다.

| 검증 | 결과 |
| --- | --- |
| [프로파일](../../../tests/spatial-analysis/structure/profile.test.ts) · [반례](../../../tests/spatial-analysis/structure/controls.test.mjs) · [제작](../../../tests/spatial-analysis/structure/author.test.mjs) | [20건 통과](evidence-structure/regression/controls.tap). 기존 대조 4건 포함. 같은 히스토그램에서 셔플·엇갈림·회전·반전·잘못된 주기·추가 이음을 구분했다. 지형과 재질에 같은 선언을 적용해 32²·64²에서 0.25 m 반복을 확인했다. |
| [P0~P3](evidence-structure/regression/trace.json) | 23 + 16 + 21 + 54 = 114건 통과. A01~A30, 대응 항목 364개. [배포 CLI](evidence-structure/regression/cli.json)는 합성 지형에서 직선 지지율 1과 0, 4칸 상관 1을 반환했다. [재질·지형 통합](evidence-structure/regression/integration.txt), [CPU와 워커](evidence-structure/regression/cpu.json), [편집기](evidence-structure/regression/editor.txt)도 확인했다. |
| [WebGPU](evidence-structure/regression/webgpu.json) · [WebGL 2](evidence-structure/regression/webgl2.json) | 기존 히스토그램 16조건의 GPU 실행과 WebGL 2 환경에서의 CPU 대체 및 강제 GPU 거부를 대조했다. 새 직선 지지율은 CPU에서 확인했다. |
| [비교 화면](evidence-structure/regression/view.json) | Chrome에서 1,290 px와 390 px로 6종 × 4보기 × 4시편을 검사했다. 이미지 192회 로드, 가설 펼침, IR 링크, 가로 넘침, 외부 요청을 확인했다. 그림은 재생한 절차적 결과만 포함한다. |
| [저장소 회귀](evidence-structure/regression/root.json) | 이 작업본에서 5,459건 중 첫 실행 5,430건 통과, 로컬 통신 제한으로 23건 실패, 브라우저 6건 생략. 통신 허용 후 해당 파일의 24건이 통과했고 Chrome 4건도 통과했다. 이름별 합산 **5,457건 통과, 2건 생략**이다. 전체 훈련 데모와 `game-rules`가 이 작업본에 없다. 예제만 복사한 보조 시도는 번들에 실패했고, 두 의존성이 있는 상위 작업본에서 별도 6건이 통과했다. 이 결과는 합산에서 제외했다. |

### 기존 기록만 검산하는 명령

Node 24.18.0, macOS arm64, 작업본 `d39dee90`에 이번 변경을 더한 상태에서 실행했다. 등록한 소스와 잠금 파일의 지문을 대조하므로 변경된 버전은 다른 실험으로 취급한다.

```sh
node --import tsx tests/spatial-analysis/dev04/verify.mjs
node --import tsx tests/spatial-analysis/structure/verify.mjs
node --import tsx --test tests/spatial-analysis/structure/profile.test.ts tests/spatial-analysis/structure/controls.test.mjs tests/spatial-analysis/structure/author.test.mjs tests/spatial-analysis/dev04/controls.test.mjs
npm run build:core
node packages/cli/build.mjs
node --import tsx tests/spatial-analysis/structure/cli.mjs
node tests/spatial-analysis/structure/view.test.mjs
```

[단계별 회귀 명령](acceptance.ko.md#commands)은 기존과 같다. [선택 IR 재생](../../../tests/spatial-analysis/structure/replay.mjs)은 macOS의 `sandbox-exec`가 필요하다. 아래 마지막 명령만 카탈로그의 원본을 읽는다. 재생된 바이트와 저장해 둔 관측을 확인하며 새 제작 세션을 열지 않는다.

```sh
node tests/spatial-analysis/dev04/replay.mjs
node --import tsx tests/spatial-analysis/structure/replay.mjs
PH04=../procedural-material-03/artifacts/catalog/04 node --import tsx tests/spatial-analysis/structure/crosscheck.mjs
```
