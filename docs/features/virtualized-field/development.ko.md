# Virtualized Field 통합 개발 계획

**03 Ultra 완료 · 04 실행 전**　[03 검증 기록](progress.ko.md) · [04 요청](prompt.ko.md#improve) · [설계](contract.ko.md) · [인수 시험](acceptance.ko.md) · [개발 모드 규칙](../../../rules/development-mode/README.md)

아래 번호는 P0~P4의 구현 의존 순서와 재개 위치다. 04에서는 [개선 조건](acceptance.ko.md#improvement)에 따라 03 통합본의 병목과 변동 폭을 먼저 측정한다.

<a id="scope"></a>

## 1. 구현 범위와 경계

| 작업 단위 | 현재 연결할 곳 | 03에서 책임질 산출물 |
| --- | --- | --- |
| 선언과 컴파일 | [Field 공개 경로](../../../packages/engine/src/field/index.ts), [단위](../../../packages/engine/src/units/catalog.ts), [Operation](../../../packages/engine/src/operation/plan.ts) | `packages/engine/src/field/` 아래 의미 선언·스키마, 순수 변환 서명, query 포트와 정규형, [공개 예시](contract.ko.md#api) |
| 권한과 관측 | [Observation](../../../packages/engine/src/observation/index.ts), [공급 비교](../../../packages/engine/src/observation/match.ts), [표현 계약](../../../packages/rendering/src/representation/contract.ts) | 원천별 판과 기여, 허용 오차와 정밀화, CPU 기준 공급자. 표시 계획과 공급자 등록은 렌더링 패키지에 둔다 |
| 변경과 저장 | [Execution](../../../packages/engine/src/execution/link.ts), [월드](../../../packages/engine/src/worlds/execution.ts), [저장 묶음](../../../packages/engine/src/execution/bundle.ts), [저장소](../../../packages/engine/src/persistence/store.ts) | 기존 호스트에 들어갈 단계·상태 스키마와 공동 저장 기여자, 불변 페이지 수명과 실패 복구. 범용 스케줄러를 추가하지 않는다 |
| 도메인 연결 | [물리](../../../packages/engine/src/physics/geometry.ts), [입자](../../../packages/engine/src/vfx/frame.ts), [물질](../../../packages/rendering/src/features/material/environment.ts), [구름](../../../packages/rendering/src/features/cloud/host.ts), [매질](../../../packages/rendering/src/features/fog/march.ts), [빛](../../../packages/rendering/src/lighting/policy.ts) | 물리량을 다루는 순수 법칙과 상태는 엔진의 해당 도메인에 둔다. 기존 렌더링의 외관·피복·이력은 관측을 받아 표시한다. [세 상호작용](coupling.ko.md)을 하나의 실행 계획으로 연결한다 |
| 실행과 측정 | [배치](../../../packages/engine/src/execution/batch-plan.ts), [표현 스트림](../../../packages/rendering/src/representation/stream.ts), [기기 호스트](../../../packages/rendering/src/representation/device-host.ts), [오프라인](../../../packages/rendering/src/offline/material.ts) | 장치별 구현, 실제 브라우저 판독, 작업자 분할과 재조합, 상주·전송·시간 계측, 기준 재생과 비교 도구 |

**패키지 방향**　`everlight-engine/field`는 기존 엔진의 선언·연산·시간·권한에 의존한다. 물리·물질 등은 그 계약의 소비자다. 렌더링이 관측을 표현 공급자와 장치에 연결한다. 엔진에서 렌더링 구현이나 예제를 가져오지 않는다. 미커밋 상태인 인접 피처의 시험·제안은 대조 자료로만 취급한다. 해당 파일 유무에 따라 핵심 제품 기능이나 인수 시험이 달라져서는 안 된다.

**병렬 분담**　통합 담당자가 공유 공개 경로·스키마 버전·실행 조립과 최종 판정을 맡는다. P0의 형식과 고정 입력을 기준으로 읽기·표현, 변경·복원, 독립 수치 대조·기기 시험을 나눌 수 있다. 같은 파일은 한 담당자만 수정한다. 예컨대 P2의 보존식과 장애 주입은 P1 광학 측정과 독립적으로 준비하되 P2 통과는 P1의 원천 전환 시험 뒤에 판정한다. 장치 환경과 비교 입력은 착수 때부터 확보한다.

<a id="phases"></a>

## 2. 의존성과 완료 근거

| 단계 | 선행과 작업 순서 | 단계가 끝날 때 실제로 보여 줄 결과 |
| --- | --- | --- |
| P0 | [01 구현 지도](analysis-engine.ko.md)와 현재 공개 경로의 차이를 확인한다. 기존 시험과 예시를 보존하고 [의미·API·IR](contract.ko.md#meaning)부터 연결한다 | [A0](acceptance.ko.md#a0) 전체. 원천 두 개를 합성해 JSON 재링크 후 두 월드에서 읽는다. API 검색·설명과 타입 시험에서 같은 선언이 보인다 |
| P1 | P0의 읽기 계획에 해석식·격자·복셀, 무상태 VFX와 구름을 연결한다. 동일 원천에 대한 [관측 경계](runtime.ko.md#read)를 CPU에서 먼저 완성한다 | [A1](acceptance.ko.md#a1) 전체. 광로별 판정과 불확실성, 부분 전환, 표시 누락·복수 뷰·재생성, 기존 생육 결과를 대조한다 |
| P2 | P0의 쓰기 선언과 P1의 기여 식별을 사용한다. 한 시계, 유한체적 수송, 접촉·위임·퇴적, 구간 창, [저장과 복구](runtime.ko.md#save)를 연결한다 | [A2](acceptance.ko.md#a2) 전체. 발송·수신 중단과 퇴출 후 새 프로세스에서 실제 저장소로 복원한다. 한쪽 실패를 숨긴 성공 응답을 잡는다 |
| P3 | P1의 표시와 P2의 공동 판을 연결한다. [모래](coupling.ko.md#sand), [구름](coupling.ko.md#cloud), [열·수분](coupling.ko.md#cycle) 순으로 확장한다 | [A3](acceptance.ko.md#a3) 전체. 접촉부터 관측 광량까지 같은 판을 추적하고 지연된 반작용, 수렴·발산과 여덟 개입의 불변량을 함께 증명한다 |
| P4 | P0~P3의 기준 결과를 잠근 뒤 [실행 경로](runtime.ko.md#device)를 나눈다. 희소 타일·요약·분할·상주·편집·기기 복구를 통합한다 | [A4](acceptance.ko.md#a4) 전체와 A0~A3 재실행. 실제 두 그래픽 API, 오프라인·Worker, 다섯 규모의 수치와 제한을 분리해 04가 같은 입력을 다시 실행할 수 있게 한다 |

### 03에서 처음부터 끝까지 연결할 경로

1. 공개 모듈만 사용하는 소비자가 원천·변환·출력·교환을 선언하고 저장 형식으로 내보낸 뒤 다시 연다. 권한이 없는 원천의 직접 읽기와 변경은 실패해야 한다.
2. 월드가 실제 접촉 기록과 시계를 생산한다. 물질 소유자가 이동과 이력을 확정한다. 관측 투영을 읽은 표시 경로와 물리 판정 경로가 원천·시각을 함께 보고한다. 별도 시험 코드에만 있는 수지 계산으로 제품 경로를 대신하지 않는다.
3. 화면을 중단하고 저장한 후 새 세대에서 이어 간다. 같은 입력의 중복 수신·퇴적·구름 이동과 열 전달을 검사한다. 실제 렌더러와 오프라인 출력, 관측자가 없는 재생의 상태를 비교한다.
4. [02 입력](acceptance.cases.json)으로 기대값을 재계산한 검증자와 제품 경로를 분리한다. 기준 해법이 제품 코드를 가져오거나 제품이 정답 파일을 읽으면 해당 대조는 무효다. 외부 규칙 등록 한 건과 설치 패키지에서 공개 예시를 검증한다.

<a id="checks"></a>

## 3. 명령과 기록

05에서 확정한 실행 순서와 증거는 [최종 교차 검증](final.ko.md#replay)에 모았다. 04의 소스 판에서 저장 경계를 수정한 뒤 같은 입력으로 다시 측정했다.

아래는 저장소 루트에서 사용하는 현행 진입점이다. [01의 공식 CLI 조회와 한계](analysis-engine.ko.md#discovery)를 함께 확인한다. API 인덱스가 오래됐으면 실제 소스·내보내기와 대조하고 03에서 패키지를 만든 뒤 재조회한다.

```bash
node --import tsx packages/cli/src/main.ts find guide 'virtualized representation' --limit 3
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/field
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/field#sampleField,everlight-engine/operation#compile,everlight-engine/observation#match' --read-only
node --import tsx docs/features/virtualized-field/analysis-probe.mjs
node --import tsx docs/features/virtualized-field/analysis-worlds.mjs
node --import tsx docs/features/virtualized-field/analysis-storage.mjs
node docs/features/virtualized-field/analysis-check.mjs
node --import tsx --test tests/docs.test.ts
```

**회귀**　[기존 통합 재실행 목록](analysis-evidence.ko.md#tests)의 각 파일을 현재 작업 트리와 대조한다. 기존 실패와 새 실패를 분리하고 누락된 로컬 파일은 이유를 남긴다. 03에서는 `npm run build:core`, `npm run check:public-api`, `npm run package:core`, 공개 모듈 설치본 호출과 영향받은 패키지 회귀를 실행한다. 이전 CLI 색인이나 소스 경로에서만 성공한 예시로 완료하지 않는다.

**03에서 추가할 시험 진입점**　다음 이름은 계획이다. 시험별로 저장소의 기존 실행 방법을 재사용하고 내부 경로가 달라지면 실제 명령을 진행 기록에 갱신한다.

| 진입점 | 목적 |
| --- | --- |
| `tests/virtualized-field/*.test.ts` | A0·A1의 CPU 참조, A2 실행·복구, A3 결합, A4 격리·작업자·규모 및 공개 경로 |
| `packages/rendering/tests/virtualized-field/*.test.ts` | 읽기 공급자와 계획, 광학·표현 전환·오프라인·장치 손실 |
| `tests/virtualized-field/browser.mjs webgpu`와 `webgl2` | 실제 장치 식별, 화질·기기 손실과 프레임 측정. 소프트웨어 대체 여부 명시 |
| `tests/virtualized-field/replay.mjs` | 고정 입력·경로·실행 번호를 받아 원시 시간, 상태 비교, 메모리와 전송량, 결과 위치를 출력 |

**진행 기록**　03 착수 시 이 폴더에 `progress.ko.md`를 만들고 README에서 연결한다. 단계와 시험 ID별로 코드 판·미커밋 차이, 환경, 입력 식별자, 재현 명령, 기대·실제, 통과·실패·미실행, 증거 파일, 다음 재개 위치를 남긴다. 측정에는 실행별 시계열과 표본 수, p95·최댓값, 사용한 후보 수, 장치와 대체 사유를 보존한다. 큰 캡처는 기존 산출물 경로에 두고 결과에서 찾게 한다. 기존 제안·원문·01 측정값을 바꾸지 않는다.

### 중단과 재개

새 반례가 생기면 해당 계약과 시험만 다시 검토한다. 시험 오류는 원인 단계에서 수정하고 영향받은 경로를 재실행한다. 실제 기기·외부 입력이 빠졌을 때는 의존한 검증만 미실행으로 표시하고 나머지를 계속한다.

04A에서 동일 조건 5회 기준을 고정한다. 절대 예산과 기능이 모두 통과하면 변경 없이 종료한다. 04B에서는 미달한 CPU·Worker 프레임과 CPU 수송 포함 틱 각각의 p95를 20% 이상 줄이거나 해당 예산에 도달한다. [반복성·회귀·품질과 자원 조건](acceptance.ko.md#improvement)을 같은 후보가 모두 만족하면 즉시 완료한다. 재개분 포함 변경안 3개를 소진하거나 필수 검증이 불가능하면 미완료로 중단한다. 05에서는 독립 검증자가 [원래 절대 예산](acceptance.ko.md#budget) 충족 여부를 다시 판정한다.

### 02에서 확인한 근거

2027-01-01 작업 트리에서 위 세 검산과 [01의 42개 회귀 파일](analysis-evidence.ko.md#tests)을 다시 실행했다. 기존 시험 352개가 통과했다. 개별 셀 저장 후 900 g 또는 1,100 g으로 열리는 부분 복구, 50 ms의 미소비 사건 수 3·0·1·0, 지표·공중의 최종 네 칸과 안개 판정 차이를 재현했다. 기존 복셀의 계수 반올림이 투과율에 남는 차이는 [정밀도별 허용치](acceptance.ko.md)에 반영했다. A0~A4의 신규 시험 32개, 실제 기기의 통합 성능과 04 후보 비교는 03 이후의 검증 대상이다.
