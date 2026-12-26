# 렌더링 v3 모드별 개발 프롬프트

[우선순위와 완료 조건](development.ko.md) · [이전 검증](../../execution/measurements/verification.ko.md) · [Execution v2 프롬프트](../../execution/v2/prompt.ko.md) · [함께 실행하기](../../execution/v2/integration-prompt.ko.md)

## 시작 문장

한 단계씩 해당 모드에 붙여 넣는다. 공동 세션은 [공동 프롬프트](../../execution/v2/integration-prompt.ko.md)에서 시작한다.

| 모드 | 복사할 문장 |
| --- | --- |
| 01 Ultra | `docs/features/rendering/v3/prompt.ko.md의 공통 지침과 01을 실행해주세요. 검은 모래 지형의 높이·주기 반례와 장치 멈춤, 시간 결측, 화면 차이를 독립적으로 분석하고 재현 근거를 남겨주세요.` |
| 02 Max | `docs/features/rendering/v3/prompt.ko.md의 공통 지침과 02를 실행해주세요. 장치 실행 범위, 계측·화면·갱신 계약과 새 3D 레벨에 넘길 조건을 확정해주세요.` |
| 03 Ultra | `docs/features/rendering/v3/prompt.ko.md의 공통 지침과 03을 실행해주세요. RD-00~06을 병렬 구현하고 공동 02에서 확정한 시험 입력으로 기록 장치와 회귀 검사를 완료해주세요.` |
| 04 Persistent | `docs/features/rendering/v3/prompt.ko.md의 공통 지침과 04를 실행해주세요. 실기 제한을 지키며 두 API의 720p·1080p 비용과 화면을 측정하고 한도 안에서 개선해주세요.` |
| 05 Ultra | `docs/features/rendering/v3/prompt.ko.md의 공통 지침과 05를 실행해주세요. 시간 귀속과 픽셀·지연을 독립 검증하고 회귀 수정 후 API별 인계 판정을 남겨주세요.` |

## 공통 지침

1. [AGENTS.md](../../../../AGENTS.md), [헌법 전문](../../../../rules/constitution/README.md), [결정 이력](../../../records/history.ko.md), [개발 모드](../../../../rules/development-mode/README.md)를 먼저 읽어라. `git status --short --untracked-files=all`, `git diff --stat`, `git diff --cached --stat`, `git log -1 --oneline`으로 출발점을 확인하라. 기존 변경을 보존하고 요청 없는 브랜치 변경·스테이징·커밋·푸시를 하지 마라.
2. [엔진 사용법](../../../../rules/engine-usage/README.md)의 가이드·공개 목록과 describe에서 rendering, host, integration, Field와 Operation을 확인하라. [v2](../v2/README.md), [기존 실행 계약](../../execution/contract.ko.md), [이전 측정](../../execution/measurements/README.md), [v3 계획](development.ko.md), [주행 검증 조건](../../execution/v2/integration.ko.md)과 [지형의 장면별 기준](black-sand.ko.md)을 소스와 대조하라.
3. `packages/rendering/`과 해당 검사, 이 폴더의 문서를 소유하라. 새 측정 보조 코드는 `examples/rendering/` 안에서 분리하고 공동 예제·실행 코어·루트 설정·새 게임은 각 소유자에게 연결 요구를 전달하라. 이전 측정 입력·패치·판정은 유지하라. 기본 범위는 RD-00~06이다. P2·P3는 지정받은 행만 별도 진행하라.
4. [멈춤 기록](../v1/progress.ko.md#gpu-멈춤)과 [RD-01](development.ko.md)을 모든 단계에 적용하라. CPU와 기록 장치부터 확인하라. 실기 담당자 한 명만 배타 잠금과 프로세스 확인 후 API·장면을 한 번에 하나씩 실행하라. 소형 검사 25초, 장면 시작 55초, 프레임 15초를 넘기거나 장치 이상이 생기면 즉시 중단하고 재시도하지 마라. 원인 확인 전 밤 장면과 전체 GPU 묶음을 열지 마라.
5. 요청한 단계만 실행하라. 이전 결과의 소스·입력 해시와 실행 조건을 확인하고 최초 미충족 조건에서 재개하라. 이 폴더의 `progress.ko.md`에 단계·환경·변경 경로, 명령, 기대와 관측, 실패·미확인, 원자료, 다음 모드의 시작 문장을 한국어로 적고 목차에서 연결하라. 제품 변경은 03부터다. 새 레벨은 만들지 마라. 개발 중인 기능이 모두 `main`에 반영된 뒤 [데모 단계](../../execution/v2/demo-prompt.ko.md)에서 제작한다.

## 01 · Ultra · 원인과 미확인 범위

장치와 타이머, 셀 재질과 두 API의 출력, 지형·물의 위치와 주기·분할·뷰 그룹을 병렬로 조사하라. 05의 유효 표본 120/120과 1/120을 구분하고 (113, 148)의 실제 재질과 흔들림 0인 16점 검사의 차이를 기록하라. 원자료가 없으면 요약과 재현 결과를 구분하라. [두 CPU 반례](black-sand.ko.md)를 직접 실행하라. 게임 지면과 근접 메시의 높이 차이, 세 주기별 예산과 실제 완료 수를 기록하라.

```sh
npm run build:core
D=$(mktemp -d)
npm run bench:execution -- record "$D/record.json"
npm run bench:execution -- cells "$D/cells.json"
npm run bench:execution -- mock "$D/mock.json" base 1
```

**완료**. `evidence.ko.md`에 RD-00~06별 함수·근거·재현 명령·독립 기대값·미확인을 남겨라. 위 명령은 기록 장치만 사용한다. 실기 문제를 모의 검사로 해결했다고 판정하지 마라.

## 02 · Max · 장치 결과와 화면의 채택 기준

**어떤 프레임을 같은 입력의 유효한 결과로 볼 것인가?** 확정 판, 표시 요청, 그룹 채택, 개별 제출, 장치 완료, 화면 읽기의 식별과 생명주기를 정하라. 전체 쿼리와 패스 쿼리를 비교해 중첩·늦은 결과·다중 제출·장치 교체 때의 귀속과 결측 규칙을 선택하라. 명백한 제출 전 실패와 결과 불명을 구분하라.

**완료**. `contract.ko.md`에 허용할 장면과 해상도 순서, 모의 실패의 예상값, 같은 API·API 간·설정별 비교 기준, 정지·이동·국소 구역의 측정법을 확정하라. 수심·지면 보간 계약과 바퀴가 물에 닿을 때 허용할 화면 판을 공동 02에 넘겨라. 화면을 본 뒤 허용치를 바꾸지 마라.

## 03 · Ultra · 장치·화면·통합 준비

공동 02의 `docs/features/execution/v2/integration-contract.ko.md`를 확인하라. 장치 계측과 격리, 재질 반례와 출력 검사, 해상도·주기 정책, 고정된 게임 입력을 쓰는 연결 검사를 파일별로 분리해 병렬 구현하라. 공유 파일의 최종 연결은 한 명이 맡아라. 바뀌기 전 실패를 확인하고 같은 입력으로 수정 후 결과를 남겨라. 공개 API 추가 시 영문 JSDoc과 생성 목록도 검증하라.

- CPU와 기록 장치로 결측 사유·장치 교체, 두 번째 뷰의 제출 전 실패, 확인되지 않은 제출, 카메라 순서 역전, 하늘 분할 중 입력 교체, 입수 사건과 물보라의 판 불일치를 검사하라.
- RD-00의 접지·수심 일치와 24·30·60 fps의 분할 예산 회귀를 먼저 고정하라. RD-03은 실제 재질의 최초 차이를 찾을 수 있는 진단을, RD-04·05는 해상도별 참조와 한 변수 비교를, RD-06은 고정된 월드 확정본을 받는 시험을 제공하라. 아직 동결되지 않은 공유 필드는 가짜 공개 API로 채우지 마라.

```sh
node --import tsx --test packages/rendering/tests/{group,host,integration,source,source-contract,field,schedule,tools,water,terrain,atmosphere,cloud,scene-camera}.test.ts
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm run sample:execution
```

**완료**. RD별 구현과 위 회귀, 01의 기록 장치 재실행이 통과하고 실기 담당자가 동일한 조건을 복원할 수 있어야 한다. 실기 확인이 필요한 결함은 검증 대기로 유지하라.

## 04 · Persistent · 동일 화면의 실기 측정

[04의 완료와 중단](development.ko.md#04의-완료와-중단)을 지켜라. 다른 성능 작업과 분리하고 배타 실행하라. 단색 Field → 소형 하늘 → 셀 → 320×180 낮 → 720p → 1080p 순서에서 직전 조건을 통과한 경우에만 진행하라.

- **기준 측정 완료**. 03의 동일 조건에서 31프레임 예열, 4×31프레임 측정, 별도 31프레임 캡처를 독립 브라우저에서 2회 실시하라. 시드 17과 입력·카메라·출력 크기를 고정하라. 첫 프레임 4개와 후속 120개를 분리하고 API별 변동 폭·결측과 국소 오차를 보존하라. 장치 타이머 성공은 두 번 모두 유효 ≥114/120, 잘못 귀속한 수 0건이다. 미달 시 장치 속도 비교를 보류하라.
- **개선 완료**. 대상 장면과 해상도를 고정한 뒤 03과 후보를 AB·BA 한 쌍씩 비교하라. 두 API의 두 순서 모두 동기화까지 p50 ≥5% 감소, p95 증가 ≤10%여야 한다. 구현 변경은 정지·이동 오차 각각 ≤0.25단계, p99 ≤1, 이력·지연 변화 0이다. 설정 변경은 60 Hz·1분할 대비 두 평균 각각 ≤1, 추가 지연 ≤1프레임이다. 두 경우 모두 핵심 구역 누락 0건이면 종료하라.
- **중단**. 한 변수씩 총 3개 후보까지다. 장치 이상은 즉시 중단이다. 한도 내 목표 미달이나 필수 측정 누락이면 미완료로 기록하고 마지막 정상 설정을 유지하라. `measurements.ko.md`에 기각안과 재개 조건도 적어라.

## 05 · Ultra · 독립 교차 검증

시간 귀속·픽셀·주기 이력을 별도 검사기로 다시 집계하라. 세대가 다른 쿼리, 직전 프레임 값, 누락한 PNG, 잘못된 수위 판, 늦어진 하늘을 복사본에 주입해 각각 검출하라. 지형 보간과 실제 주기별 완료 횟수도 독립 검산하고 가까운 물 접촉과 먼 환경의 지연을 분리하라. 실기는 RD-01 허용 범위에서 직렬로만 재현하라. 회귀를 수정하고 03 검사와 `git diff --check`를 다시 실행하라. 측정 결과에 영향을 준 변경은 해당 조건을 다시 검증하라.

**완료**. API별로 허용한 실기 범위·유효 계측·화면·갱신·성능과 미해결 원인을 분리해 기록하라. 게임 경로의 잘못된 판·가림·미해결 회귀는 인계를 막는다. 장치 시간 결측과 한 장면의 품질 미달은 해당 주장만 보류하라. [공동 05](../../execution/v2/integration-prompt.ko.md)에 장치별 검사 근거를 넘겨라. 실제 주행은 데모 05에서 대조한다.
