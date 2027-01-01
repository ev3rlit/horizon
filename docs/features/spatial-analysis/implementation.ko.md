# Spatial Analysis 03 · 관측에서 판단까지

[진행 기록](progress.ko.md) · [02 계약](contract.ko.md) · [인수 기준](acceptance.ko.md) · [장치와 실행 비용](execution-03.ko.md) · [작업본 차이](baseline.ko.md)

**같은 높이 조건에서 무엇이 달라지는지 한 번 선언한다.** 재질에서는 거칠기와 휘도를, 지형에서는 수분율을 연결한다. 위치·측도·판이 맞는 표본만 쌍으로 읽는다. 재질과 지형 사이에는 식을 공유하고, 서로 다른 물리량의 직접 채점은 거부한다.

## 사용 예

후속 적용 사례는 [구조 관측](structure.ko.md#usage)과 [스케일별 잔차 및 채널 관계 재합성](refinement.ko.md#usage)을 참고한다.

루트에서 `npm run build:core`를 실행한 뒤 다음 내용을 Node의 모듈 입력으로 실행할 수 있다. 분석식과 블록의 수명을 분리했다. 저장하는 것은 입력의 이름과 연산, 매개변수다.

```js
import * as a from 'everlight-engine/observation/analysis'

const h = a.input('h', { quantity: 'height', unit: 'm' })
const survey = a.profile({
  ...a.contrast().outputs,
  slope: a.gradient(h, { input: 'roi' }),
})
const request = JSON.stringify(a.request(survey, ['contrast']))
const plan = a.compile(JSON.parse(request))
if (!plan.ok) throw Error(plan.error.code)
const layout = { width: 10, height: 10, axes: ['x', 'z'], origin: [-5, -5] }
const x = Array.from({ length: 100 }, (_, i) => i % 10 + 0.5)
const bindings = {
  h: a.grid({ ...layout, quantity: 'height', unit: 'm', role: 'elevation', values: x }),
  v: a.grid({ ...layout, quantity: 'ratio', unit: 'normalized', role: 'moisture',
    values: x.map(v => 1 - v / 10) }),
  roi: [[0, 0], [10, 10]],
}
const run = await a.execute(plan.value, bindings)
if (!run.ok) throw Error(run.error.code)
const saved = JSON.stringify(a.pack(run.value))
const restored = a.unpack(JSON.parse(saved))
console.log(restored.features.contrast.value)
```

결과는 부동소수점 오차 범위 안에서 −0.8이다. 서쪽 절반은 `roi: [[0, 0], [5, 10]]`으로 바꿔 −0.4를 얻는다. 두 경우 모두 선택하지 않은 기울기는 실행하지 않는다. 채널을 추가하는 방법은 [실제 Poly Haven 입력](../../../tests/spatial-analysis/material.ts)과 [재질 시험](../../../tests/spatial-analysis/p0/material.test.ts)에 있다.

### 분석과 생성의 경계

- [프로파일](../../../packages/engine/src/observation/analysis/profile.ts)은 입력 타입, 연산 판, 연결, 순환, 영역과 출력 종류를 전부 검사한다. `profile({...p.outputs, ...})`로 재합성한다. 이름이 없는 함수나 공급자 콜백은 분석 문서에 넣지 않는다. [높이 양끝 집단](../../../packages/engine/src/observation/analysis/tails.ts)은 기존 Operation 문서로 실행하며 질량 순위는 동률을 보존하는 가중 순회로 처리한다. `compute`로 기존 표본 Operation도 연결한다.
- [입력](../../../packages/engine/src/observation/analysis/source.ts)은 격자와 채널, 소유 범위와 판, 유효성 및 가중치의 사본을 만든다. 권한과 최신 판을 대여 시점과 게시 직전에 검사한다. 공동 확정 근거가 없으면 `need(sync)`, 교정 없는 단위·좌표 불일치는 `analysis.incompatible`이다. 마스크의 0·1·2·3은 제외·유효·미상·미도착이다. 부분 측정은 명시적으로 허용한 경우만 돌려준다.
- [실행 계획](../../../packages/engine/src/observation/analysis/execute.ts)은 요청한 가지로 읽기를 좁히고 창·쌍·스펙트럼을 공유한다. `outsideRegion`은 영역 바깥의 이웃 표본을 빌릴지 정한다. 중심은 영역 안에만 소유한다. 미분은 기본 허용, 이동한 쌍은 기본 금지다. [경계와 예산 회귀](../../../tests/spatial-analysis/p2/halo.test.ts)는 중앙 차분, 순환, 이웃 표본 누락과 버퍼 부족을 구별한다. 바이트 예산에는 수치 작업 버퍼와 결과 사본이 들어간다. JS 객체 관리 비용과 공급자의 원본 보관량은 프로세스 메모리에서 따로 본다.
- [직렬화](../../../packages/engine/src/observation/analysis/store.ts)는 긴 수치 배열을 본문에서 분리하고 길이·형식·내용 참조를 검산한다. [실제 스키마](../../../packages/engine/src/observation/analysis/schema.ts)는 02 예시의 공통 문맥을 입력 슬롯별로 보존하고 특징에 영역·간격·역할을 저장한다. `repository`의 읽기·게시 권한과 원자적 저장은 호스트가 연결한다. 세션 캐시와 CLI의 명시적 파일 저장을 사용한다. 공개 가능한 요약의 권한은 원본 상세 조회 권한과 구별한다.
- [평가와 질의](../../../packages/engine/src/observation/analysis/records.ts)에서 `delta`는 후보−참조, `change`는 새 거리−기존 거리다. 음의 `change`가 개선이다. 거리와 허용량을 바꿀 때 저장 결과만 연다. 오차 구간이 판정선을 가로지르거나 상대 거리의 기준 구간에 0이 포함되면 보류한다. 비용 상한과 여러 참조를 함께 평가할 수 있다. 세부 근거는 행에 남기고 Metrics에는 상태 네 종류와 바이트·시간만 보낸다. 1만 개 후보 뒤 여섯 시계열의 후보 라벨은 모두 0개였다.
- [수학](../../../packages/engine/src/observation/math/index.ts)과 [도메인별 공급](../../../packages/engine/src/observation/analysis/domains.ts)은 엔진에 있다. 색 전달·법선·실제 변위·광학 해석은 렌더링에, 영역 선택·철회는 편집기에 둔다. HSV 채도와 기존 보정의 채널 범위 `max−min`은 별개로 측정한다. [분할 실행과 증분](execution-03.ko.md)은 창·합계·음영 판독 등 지원되는 경로만 선택한다. CPU가 기본이다.

### 빌드된 CLI에서 비교하기

`node packages/cli/build.mjs`로 CLI를 만든다. 아래는 [실제 통합 시험](../../../tests/spatial-analysis/integration.mjs)의 파일 입출력과 같은 형식이다. `survey.json`은 `{...a.request(a.contrast()), bindings: {h, v, roi}}`다. h와 v는 `a.grid`에 전달할 숫자 배열과 교정 정보로 작성한다. 표준 입력 `-`도 허용한다. 파일은 프로젝트 범위에서 읽는다.

```sh
cli=artifacts/cli/dist/everlight.mjs
node "$cli" analyze spatial --request survey.json --json > reference.json
node "$cli" analyze spatial --request candidate.json --json > candidate-result.json
printf '%s\n' '{"reference":"reference.json","candidate":"candidate-result.json","rules":{"contrast":{"tolerance":0.001}}}' > pair.json
node "$cli" compare spatial --request pair.json --json > run7.json
node "$cli" get spatial --result run7.json --feature contrast --evidence --json
```

`get`의 상태 필터는 전체 상태 수를 보존한다. 이전 비교 파일은 `previous`로 연결한다. [에디터 투영](../../../packages/editor/src/spatial-projection.ts)도 같은 기록을 읽는다. CLI와 공개 API는 배포 파일을 별도 프로세스에서 실행했고, 편집기 비교 함수는 별도 tsx 프로세스에서 실행했다. 클릭·철회 검사는 실제 Chrome에서 [편집기 컴포넌트](../../../packages/editor/src/SpatialObservation.tsx)를 마운트했다. 전체 Studio를 거친 수동 검수는 포함하지 않았다.

## 검증 결과를 읽는 법

| 관측 | 대조와 판단 |
| --- | --- |
| 재질 | `concrete_debris`의 같은 2 m × 2 m 영역에서 거칠기만 1 m 옮겨도 분포는 유지된다. 높이별 차는 −0.004961에서 +0.000950으로 바뀌었다. 배포 CLI의 부호 차는 +0.005911082이다. |
| 생성 IR | 기존 후보의 절대 오차 0.001389804는 허용량 0.001을 0.000389804 초과한다. 단일 포트를 바꾸면 휘도 차가 개선되고 세 시드에서 법선 거리가 악화했다. 편집 채택을 보류했다. 영점만 옮기는 대조에서는 EMSS 상승에도 84,840픽셀의 변화가 0이었다. |
| 독립 재생 | [격리 기록](evidence-03/replay.json)에서 읽은 파일은 선언과 공용 CPU 실행기뿐이다. 생성 선언·함수·설정 19,657 B, 공용 실행기 1,374,754 B, 원본 4,559,945 B다. 네 평면의 1,048,576 B가 전부 일치했다. 이 수치는 해당 시편 한 건의 결과다. |
| 시계·위상·표현 | [10·20 Hz](../../../tests/spatial-analysis/p3/time.test.ts)에서 0.1 s는 1·2틱, 변화율은 2 m/s다. 미확정 표본을 쓰지 않는다. [평면 고리](../../../tests/spatial-analysis/p3/topology.test.ts)는 임계값을 낮추면 구멍이 1개에서 0개로 줄었다. [면적 피복](../../../tests/spatial-analysis/p3/representation.test.ts)만 남은 표현에는 ID나 교차를 요구할 때 정밀 공급을 재요청한다. |
| 편집기 | [선택 로그](evidence-03/editor.json)에서 서쪽 절반을 선택한 후 이전 세대 게시 0건, 권한 철회 후 상세 표시 0건이다. [오차](evidence-03/editor-error.png) · [벡터](evidence-03/editor-vector.png) · [등고선](evidence-03/editor-contour.png) · [두 집단](evidence-03/editor-compare.png) · [5×10의 한계](evidence-03/editor-unavailable.png) · [8×8의 스펙트럼](evidence-03/editor-spectrum.png)을 확인할 수 있다. |

![서쪽 절반의 관측값, 분포와 그래프](evidence-03/editor.png)

## 03 종료 시점의 준비 기록

이후 [04A 개발 검증](improvement.ko.md)을 완료했다. [구조 우선 검산](structure.ko.md)에서는 공통 `lineSupport@1`과 합성 프로파일 `structure`를 추가했다. [AI 제작 도구](structure.ko.md#usage)는 이 분석식을 사용한다. 누적 24실행·91평가로 개발 실행 상한에 도달했다. 아래 0회는 당시 준비 입력의 상태다.

[04 준비 파일](../../../tests/spatial-analysis/pilot.json)은 개발용 여섯 원본과 공통 시작 IR, 규칙 판, 계측 항목과 최대 실행 수를 고정한다. `pilot.mjs`가 각 원본의 판과 파일 지문을 검사했다. A/B/C의 실행·후보 평가는 각각 0회다. [개발 검증](acceptance.ko.md#development04)은 18실행으로 시작하며 최대 24실행·후보 평가 96회다. 별도의 [정식 비교](acceptance.ko.md#formal04)에서는 계보 분리, 512 필터, 독립 평가자와 촬영 조건, 장치·모델·가격·회당 비용 한도, 계측 격리를 확정해야 한다. 정식 비교는 54회 단위로 판정하고 개발 검증을 포함해 누적 162실행 또는 후보 평가 1,620회 중 먼저 닿은 한도에서 멈춘다. 근거가 부족하면 판단을 보류한다. [05](acceptance.ko.md#final)에서는 빈 환경의 별도 검증자가 같은 원장과 미사용 계보를 재튜닝 없이 평가한다.
