# World Rendering & Viewport · 진행과 재개

[01 분석](analysis.ko.md) · [02 통합 설계](contract.ko.md) · [고정 입력 18개](fixtures/02/cases.json) · [03 Ultra 통합 구현](prompt.ko.md#implementation)

**2026-12-28 · 로컬 `main` · 02 Max 완료.** P0~P5의 화면 선언, 선택과 권한, 출력 수명, 구독, 게임·기록, 호환과 측정 조건을 한 계약에 정리했다. 다음은 [03 Ultra 한 번](prompt.ko.md#implementation)으로 P0-A부터 P5-C까지 구현하는 단계다. 제품 소스와 기존 배포물은 변경하지 않았다.

<a id="design"></a>

## 02에서 검산한 범위

`ae86d5fb`에서 시작했다. [이전 배치와 게임 원본](fixtures/02/sources.mjs) `2ee3a323`, [계약과 18개 사례](contract.ko.md#cases) `213ac998`, [판정식 검산](fixtures/02/check.mjs) `fcd4265b` 순으로 작업했다. 도중에 합쳐진 에디터 `a33f5768`에서 조회·회귀·이전 저장본·워커 반례를 다시 확인했다. 새로 추가된 `view` 속성의 위치 참조와 닫힌 패널의 비동기 읽기 해제는 [선택 포트와 수명](contract.ko.md#selection)에 반영했다.

저장소 루트, Node 24.18.0에서 실행한다. 실행 기록은 로컬 `artifacts/world-rendering-viewport/design-02/`에, 병합판 재실행은 그 아래 `integrated/`에 있다. 고정 입력·검산 코드와 아래 결과를 버전 관리한다.

```bash
node --import tsx packages/cli/src/main.ts find guide 월드 --limit 3
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/worlds#WorldRuntime.openView@instance'
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/worlds#WorldRuntime.openView@instance'
node --import tsx packages/cli/src/main.ts describe api 'authorize,pin,valid' --module observation
node --import tsx --test tests/multi-world-{scenes,inspection,manager,fork,snapshot}.test.ts \
  tests/world-hosting-projection.test.ts examples/spellimals/learning/spectator.test.ts
(cd packages/editor && node --import tsx --test tests/{live-world,stage}.test.ts \
  tests/rl/{observed-worlds,viewer,training-session}.test.ts)
node --import tsx --test tests/cinematic/observe*.test.ts tests/cinematic/renderer.test.ts
D=docs/features/world-rendering-viewport
node --import tsx "$D/analysis-runtime.mjs"
node --import tsx "$D/analysis-worker.mjs"
node --import tsx "$D/fixtures/02/sources.mjs"
node "$D/fixtures/02/check.mjs"
node_modules/.bin/prettier --check "$D"/fixtures/02/*.mjs
node --import tsx --test tests/docs.test.ts
```

| 확인한 입력 | 기대와 실제, 처음 갈리는 지점 | 근거 |
| --- | --- | --- |
| 공개 조회와 기존 회귀 | 월드 지침 151개, `openView` 직접 연결 예제 0개. 타입과 권한 API를 조회하고 실제 호출로 보완했다. 월드·호스팅 33건, 에디터 26건, 관측·렌더러 17건 모두 통과했다. | `guide/api/examples/grants.log`와 `runtime/editor/observe.log` 각각 |
| 로컬 두 출력과 A → B → A | 같은 0틱·체력 5, 자원 1개를 공유했다. 기존 `decision → viewport.world`는 입력 부재로 `binding.port`다. 세션 검사만 두면 과거 A의 10틱이 통과하고 요청 취소 시 사라졌다. 새 계약은 포트 추가 후 `binding.contract`로 거절하고 출력 요청 번호도 검사한다. | `local.log`, [P1-A·C, P2-B](contract.ko.md#cases) |
| 두 세션에서 같은 A | 시드 47341·102가 파일 `A.json` 하나를 공유했다. 첫 확정 전 표본은 도착했고 같은 전투에서 1413 → 1틱을 모두 수락했다. 새 기대값은 독립 파일 2개와 같은 전투 역행 거절이다. | `worker.log`, [P1-B, P4-A](contract.ko.md#cases) |
| 6개·14개 저장본과 게임 | 연결 5·15개와 저장 왕복 값 일치. 기사 60→61틱에 장비 1→2, Spellimals 2라운드 121틱에 투사체 6개·영역 1개·냉각 1개, 종료 1413틱·피해 370/449. `cart-2`의 기울기 0.0625 → −0.125 → 0.0625. [고정값](fixtures/02/game.json)과 차이 없음. | `sources.log`와 두 저장본 |
| 18개 사례와 [합성 입력](fixtures/02/measurement.json) | 사례 ID·필수 항목과 원본 표본을 대조했다. 512 KiB와 5%는 허용, 1바이트·1ns 초과는 거절했다. 20건의 보정 p95는 125ms였다. 처음에는 16건에 같은 최장 지연을 넣어 표시량 시험도 실패했다. 16번째가 p95이므로 가장 느린 표본을 분리해 16건 통과와 132ms 거절을 각각 확인했다. 보정·첫 표시·공백·정지·연속 화질 경계도 통과했다. | `check.mjs`, `check.log` |
| 문서와 형식 | 문서 시험 3건과 검산 코드 2개의 형식 검사 통과. 01에서 발견한 다른 피처의 색인 누락은 이미 `ae86d5fb`에서 해결됐다. | `docs.log`, `format.log` |

**판정 범위.** 재현된 기존 한계는 설계를 위한 반례다. 설계 검산에 남은 실패는 없다. 새 제품의 [인수 시험](development.ko.md#acceptance)은 **0/18개 실행**이다. 이 단계에서는 게임 화면의 실기 비교, 패키징한 Electron, 두 백엔드, 배포·자원 회수, 관전 비용을 측정하지 않았다. [04](contract.ko.md#measure)는 기준 **0/15회**, 변경안 **0/3개 소진, 3개 남음**이다.

## 01 분석 시점의 기록

**2026-12-28 · 로컬 `main` · 01 Ultra 완료.** 기존 경로 네 개를 추적하고 포트 부재, 세션 충돌, 장면 차이를 재현했다. 아래 1~2절은 분석 당시의 판본과 결과다.

- 시작 시점 `9f00e431`, 분석 기준 `10a457ac`. 이후 병행 작업과 구분해 [실행·캔버스](analysis-runtime.mjs) `95e4c826`, [워커·기록](analysis-worker.mjs) `01d3d246`, [실기 화면](analysis-screen.mjs) `64b9e678`, 복제·재열람 보강 `e96cc009`를 커밋했다.
- macOS arm64, Apple M1 Max, Node 24.18.0, Chrome 159.0.8154.113, WebGL 2의 ANGLE Metal. 기존 `packages/editor/dist/index.html`의 SHA-256은 `f2f7fa537ef9937af3e283a82c9ae92c3e159601de229c27d5d9a76ba0d7b9b3`이다. 이 값은 진입 파일만 식별한다. 설치 패키지 전체의 비교 범위는 [02 계약 7절](contract.ko.md#release)에 정했다.
- 진단용 원자료는 로컬 `artifacts/world-rendering-viewport/analysis-01/`에 있다. 아래 경로는 이 디렉터리 기준이며 별도로 표시한 경로는 저장소 루트 기준이다. 재현 코드와 관찰값을 버전 관리한다. 실행 폴더, 녹화물, 임시 주소와 권한은 커밋하지 않는다.

<a id="commands"></a>

## 1. 검증한 명령과 근거

저장소 루트에서 실행한다. 브라우저 시험은 로컬 서버 바인딩과 Chrome을 사용한다. M·K는 기존 CLI 산출물, M·G·L은 기존 에디터 빌드를 사용했다. 깨끗한 환경은 [준비 및 회귀 절차](development.ko.md#regression)로 해당 판을 먼저 빌드한다.

```bash
# R · 공개 API, 제안서 8절의 기존 경로와 확장 실험
node --import tsx packages/cli/src/main.ts find guide 월드 --limit 3
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/worlds#WorldRuntime.openView@instance'
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/worlds#WorldRuntime.openView@instance'
node --import tsx docs/features/world-rendering-viewport/analysis-runtime.mjs

# H · 월드와 호스팅, 워커, 관측, 기존 렌더러
node --import tsx --test tests/multi-world-{scenes,inspection,manager,fork,snapshot}.test.ts \
  tests/world-hosting-projection.test.ts examples/spellimals/learning/spectator.test.ts
node --import tsx --test tests/world-hosting.test.ts examples/spellimals/learning/host.test.ts
node --import tsx --test tests/cinematic/observe*.test.ts tests/cinematic/renderer.test.ts

# E · 편집 문서, 관리자, 학습 도구와 모션 프로젝트
(cd packages/editor && node --import tsx --test tests/{live-world,stage}.test.ts \
  tests/rl/{observed-worlds,viewer,training-session}.test.ts)
(cd packages/editor && node --import tsx --test --test-timeout=60000 \
  tests/{canvases,empty-canvas,workspace,panels}.test.ts \
  tests/rl/{world-frame.test.mjs,platform.test.ts,selection.test.ts})
(cd examples/motion-deformation && node --import tsx --test tests/*.test.ts tests/*.test.mjs)

# W · 두 워커 세션, 허가 철회, 순번과 틱, 기록 검산
node --import tsx docs/features/world-rendering-viewport/analysis-worker.mjs
# S · 두 표본과 같은 품질의 게임 장면 비교
node --import tsx docs/features/world-rendering-viewport/analysis-screen.mjs

# M · 월드 관리자, K · 기사 게임
node examples/multi-world-runtime/build.mjs
WORLD_EVIDENCE=artifacts/world-rendering-viewport/analysis-01/manager node tests/multi-world-editor.mjs
WORLD_EVIDENCE=artifacts/world-rendering-viewport/analysis-01/knight node tests/multi-world-render.mjs

# G · 화면 없는 기록, L · 실제 학습
PRODUCTION=1 npm --prefix packages/editor run test:rl:platform
PYTHONDONTWRITEBYTECODE=1 PYTHON="$PWD/.worktrees/spellimals-rl/examples/spellimals/learning/python/.venv/bin/python" \
  npm --prefix packages/editor run test:rl:monitor

# D · 문서와 분석 도구
node --import tsx --test tests/docs.test.ts
node_modules/.bin/prettier --check docs/features/world-rendering-viewport/analysis-*.mjs
```

L의 `PYTHON`은 이번 기기에 준비된 가상환경의 실행 파일이다. 실행 소스는 `main`이다. 다른 환경에서는 [학습 환경 준비](../../../examples/spellimals/learning/python/README.md)에 맞춰 경로만 지정한다. 04의 측정 실행으로 세지 않는다.

| 묶음 | 결과와 재현 근거 |
| --- | --- |
| R | [제안서 8절의 인라인 실험](proposal.ko.md#기존-경로-재현)도 그대로 실행했다. `v1, v2` 각각 0틱·체력 5, 연결은 `binding.port`. `cli.txt`의 인덱스 v3에는 `runtime.ts:513`과 시험 인용이 있고 해당 API의 예제 검색 결과는 0건이었다. 게임 호출부는 [직접 확인](../../../examples/multi-world-runtime/presentation.ts)했다. 확장 실험은 `runtime-probe.log`에 있다. |
| H · E | 계획의 필수 회귀 33 + 26 + 17 = **76건**, 추가 호스팅 30, 저장·연결 38, 모션 51을 합해 **195건 통과**, 실패·건너뜀 0건. `runtime.log`, `editor.log`, `observe.log`, `hosting.log`, `compat-local.log`, `motion.log`. 최초 제한 환경에서 로컬 포트 개방이 거절된 실행은 제외하고 정상 재실행을 집계했다. |
| W | `worker-probe.log`. 세션 2개·방 2개에 표시 파일 1개, 1틱과 1413틱의 독립 사본 일치. 종료 후 임대·세션·워커·진행 요청 모두 0개. |
| S | `screen.json`에 출력 조건, 리그 입력 차이와 PNG 6장의 SHA-256을 남겼다. `1-play.png`, `1-live.png`, `1-replay.png`와 `1413-*.png`를 비교한다. 정상 실행을 반복해 같은 차이를 확인했다. 시험 전용 메모리 계측이므로 편집기 배포물의 직접 비교와 구분한다. |
| M · K | `manager/result.json`, `manager/08-two-angles.png`, `manager/11-standalone-equipped.png`와 `knight/result.json`, `knight/lost.json`, `knight/restored.json`, `knight/released.json`. 관리자 두 모드와 게임의 장치 손실·복원 통과. |
| G · L | `platform.log`, `monitor.log`. 저장소 루트의 `artifacts/editor/browser-B49J0p/training-monitor.png` 및 `artifacts/rl-editor-03/monitor-7ruS5y/`의 `live-b.png`, `live-c.png`, `monitor.png`. 실제 B·C 선택과 학습 종료 후 기록 표시 통과. 이후 실행에서는 임시 경로·순번·수신 틱이 달라질 수 있다. |
| D | 분석 스크립트 3개의 포맷과 피처 문서의 링크·절·18개 ID 대조는 통과했다. 저장소 문서 시험은 2건 통과, 1건 실패했다. 병행 커밋 `1f63d1ad`에서 추가된 `docs/features/procedural-modeling/verification/v5/design.ko.md`로 가는 색인 연결이 없다. 이번 문서 변경만 제외한 사본에서도 같은 파일 1개가 누락됐다. `docs.log`와 `docs-without-01.log`에 기록하고 다른 피처는 수정하지 않았다. |

<a id="results"></a>

## 2. 시험별 상태와 다음 확인 지점

[입력별 기대·실제·첫 차이와 재사용 경계](analysis.ko.md#cases)를 기준으로 재개한다. **관찰**은 기존 경로가 기대 일부를 지원한다는 뜻이고 **차이**는 기대와 다른 동작을 재현했다는 뜻이다. **미실행**은 해당 통합 환경이 아직 없거나 이번 단계에서 검증하지 않은 경우다.

| ID | 근거 | 01에서 바꾼 입력 → 기대와 실제 | 02로 넘긴 쟁점 |
| --- | --- | --- | --- |
| P0-A | R | 차이 · 기본 시점 추가 → 정의에서 거절 | 선택적 등록 위치와 화면 없는 실행 |
| P0-B | R H | 차이 · 미등록 카메라 → 이름만으로 열림 | 검증 시점과 자원 회수 순서 |
| P0-C | E | 미실행 · 내장 모션만 확인, 별도 설치한 게임 없음 | 신뢰 코드·입력·자산 판본 대조 |
| P1-A | R | 차이 · 행동 참조 연결 → 계약 비교 전 포트 누락 | 월드 생산자·소비자와 저장 판본 |
| P1-B | R W | 차이 · 두 A → 로컬은 구별, 파일과 최신 목록은 합침 | 소유자·세션·배정·고정의 유효 범위 |
| P1-C | R W | 차이 · A 재선택 → 취소 없을 때만 과거 순번 수락 | 재선택·철회와 제출 사이의 지연 주입 |
| P2-A | E R G | 관찰 · 빈 탭·복제 성공, 연결 대기 전환 미실행 | 문서·대기·소멸·복귀와 편집 권한 |
| P2-B | R K | 관찰 · 출력 추가 → 0틱 유지, 한쪽 종료 후 다른 출력 유지 | 틱별 입력·난수·사건의 독립 비교 |
| P2-C | M K | 차이 · 장비 변경 → 관리자 SVG와 게임 3D로 분기 | 예제 장면·전술 지도 선택과 해제 |
| P3-A | H W | 차이 · 허가 철회 → 무효화 후에도 이미 읽은 값 유지 | 공개 범위 변경 후 흔적 제거 검사 |
| P3-B | H | 관찰 · 기준점 변경 → 새 공개 상태, 화면 재접속 미실행 | 전체 표본 재요청과 명령 분리 |
| P3-C | W E | 차이 · 구독 0개 → 표본 발행, 초과 크기 거절 | 생산자까지의 구독 신호와 정확한 용량 경계 |
| P4-A | R W L | 차이 · B → C 일치, 순번 증가 때 같은 전투의 틱 역행 수락 | 첫 확정 전 표시와 전투 초기화 경계 |
| P4-B | S W | 차이 · 변신만 변경 → 표시값 불변, 플레이 원복 성공 | 공통 장면과 도중 접속에 필요한 상태 |
| P4-C | G L W | 관찰 · 관측값 왕복, 손상된 앞 라운드는 전체 검산에서만 거절 | 과거 고정·최신 복귀·마지막 정상 위치 |
| P5-A | E R | 관찰 · 두 배치 저장·복제 → 내부 연결 각 20개 유지 | 구형 도구의 이행과 모션 편집 회귀 |
| P5-B | S M G L | 미실행 · 기존 경로별 비교만 수행, 통합 배포물 없음 | 두 프로젝트의 선언 변경·원복과 장치 기준 |
| P5-C | R K | 관찰 · 기록 출력 100회, 기사 GPU 복구 후 자원 회수 | 공통 출력의 로드 경합·숨김·손실·종료 |

## 3. 02 이후 재개 순서와 남은 한도

1. [다섯 쟁점](analysis.ko.md#next)은 [02에서 결정했다](contract.ko.md). 03 시작 전에 `fixtures/02/`의 원본·계약을 검산하고 기존 화면을 보존한다. 01 진단용 스크립트는 당시 실패 동작까지 단언하므로 기준 판본에만 적용한다. 새 동작은 [고정 입력과 기대값](fixtures/02/cases.json)을 사용한다.
2. [03 Ultra](prompt.ko.md#implementation) 한 번으로 P0~P5를 이어서 구현한다. 공통 화면의 WebGPU·WebGL 2, 패키징한 Electron, 두 프로젝트 설치 교체, 장시간 연속 출력과 가시성 전환은 미검증이다. 브라우저의 WebGL 2와 기록 장치 시험으로 대신 판정하지 않는다.
3. [04 Persistent](development.ko.md#measure) 기준 **0/15회**, 변경안 **0/3개 소진, 3개 남음**. 기준 충족 시 변경 없이 종료한다. 필수 증거 부족·기준 미확보·3개 소진 시 미완료로 중단한다. 01의 정지 화면 비교·CPU 학습이나 02의 합성 입력에서 관전 비용이나 p95 충족을 추론하지 않는다.
4. [05 Ultra](prompt.ko.md#verify)는 미착수다. 계약이나 입력이 바뀐 범위만 다시 검토하고, 최종 통합본에서 18개 시험을 독립적으로 판정한다.
