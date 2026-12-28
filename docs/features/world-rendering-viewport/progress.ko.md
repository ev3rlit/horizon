# World Rendering & Viewport · 진행과 재개

[01 전체 시스템 분석](analysis.ko.md) · [인수 시험](development.ko.md#acceptance) · [02 Max 프롬프트](prompt.ko.md#design)

**2026-12-28 · 로컬 `main` · 01 Ultra 완료.** 다음 작업은 P0~P5 전체의 02 Max 통합 설계다. 기존 경로 네 개를 추적하고 포트 부재, 세션 충돌, 장면 차이를 재현했다. 18개 시험의 **현행 동작**을 기록했으며 신규 기능 인수는 미실행이다. 제품 소스·학습 프로토콜·기존 배치를 수정하지 않았다.

- 시작 시점 `9f00e431`, 분석 기준 `10a457ac`. 이후 병행 작업과 구분해 [실행·캔버스](analysis-runtime.mjs) `95e4c826`, [워커·기록](analysis-worker.mjs) `01d3d246`, [실기 화면](analysis-screen.mjs) `64b9e678`, 복제·재열람 보강 `e96cc009`를 커밋했다.
- macOS arm64, Apple M1 Max, Node 24.18.0, Chrome 159.0.8154.113, WebGL 2의 ANGLE Metal. 기존 `packages/editor/dist/index.html`의 SHA-256은 `f2f7fa537ef9937af3e283a82c9ae92c3e159601de229c27d5d9a76ba0d7b9b3`이다. 이 값은 진입 파일만 식별한다. 설치 패키지 전체의 지문은 02에서 정한다.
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

| ID | 근거 | 01에서 바꾼 입력 → 기대와 실제 | 02에서 결정하거나 고정할 내용 |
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

## 3. 재개 순서와 남은 한도

1. [02 Max 통합 설계](prompt.ko.md#design)에서 [다섯 쟁점](analysis.ko.md#next)을 함께 결정하고 `contract.ko.md`와 `fixtures/02/`에 반례와 독립적인 기대값을 고정한다. 분석 스크립트에는 현재의 실패 동작을 재현하는 검사도 있다. 03에서 수정한 동작에는 새 기대값을 쓰고 이 실험은 기준 판본에서 비교한다.
2. 02 이후 [03 Ultra](prompt.ko.md#implementation) 한 번으로 P0~P5를 이어서 구현한다. 공통 화면의 WebGPU·WebGL 2, 패키징한 Electron, 두 프로젝트 설치 교체, 장시간 연속 출력과 가시성 전환은 미검증이다. 브라우저의 WebGL 2와 기록 장치 시험으로 대신 판정하지 않는다.
3. [04 Persistent](development.ko.md#measure) 기준 **0/15회**, 변경안 **0/3개 소진, 3개 남음**. 기준 충족 시 변경 없이 종료한다. 필수 증거 부족·기준 미확보·3개 소진 시 미완료로 중단한다. 이번 정지 화면 비교와 CPU 학습에서 관전 비용이나 p95 충족을 추론하지 않는다.
4. [05 Ultra](prompt.ko.md#verify)는 미착수다. 계약이나 입력이 바뀐 범위만 다시 검토하고, 최종 통합본에서 18개 시험을 독립적으로 판정한다.
