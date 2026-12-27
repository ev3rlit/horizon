# Reinforcement Learning Editor 진행 기록

**2026-12-27 · [선택한 학습 월드의 게임 화면](v3/implementation.ko.md#watch)** · Chrome과 패키징한 Electron에서 관리자가 시작한 실제 Spellimals 학습을 B에서 C로 바꿔 관전했다. 완료한 기록을 연결 상태와 오프라인에서 다시 열어 3D 재생, 정지와 이어보기를 확인했다. 일반 관측 기록은 관측값으로 연다.

**2026-12-27 · [범용 학습 모니터링과 Spellimals 분리](v3/implementation.ko.md)** · 기본 배치에는 6개 관찰·제어 도구를 두고 이전 14개 배치는 예제로 보존했다. Live World의 세대 검사, 범용 기록, 예제 판독과 관리자 등록을 분리했다. [확인한 범위](v3/implementation.ko.md#tests)와 [기존 P5-C·D 잔여 작업](#resume)을 구분한다.

**2026-12-27 · [캔버스 전환 구현과 검증](v2/implementation.ko.md)** · 새 탭은 빈 캔버스로 열리고 우클릭으로 강화학습 도구 14종을 개별 또는 한 번에 삽입한다. [설계](v2/proposal.ko.md)와 [사용 순서](implementation.ko.md#start)를 갱신했다. 아래 최초 03의 P5-C·D 미완료 항목과 04의 누적 예산은 유지한다.

[제안서](proposal.ko.md) · [개발 계획과 인수 시험](development.ko.md#phases) · [모드별 프롬프트](prompt.ko.md)

**03 Ultra P0~P5 통합 구현 · 전체 미완료** · [실행 방법](implementation.ko.md#start) · [24개 판정](implementation.ko.md#acceptance) · [P5-C·D 재개 조건](#resume)

[02 통합 설계](contract.ko.md) · [24개 시험과 판정 근거](contract.ko.md#acceptance) · [현재 재개 지점](#resume)

## 01 Ultra · 전체 시스템 분석

2026-12-27 · `.worktrees/spellimals-rl` · `feat/spellimals-rl`. 시작 시점의 소스는 `a431c35e`, 로컬 `main`은 `a8c5c8fb`, 공통 조상은 `9d146ca7`이다. 기존 변경은 이 피처의 제안서·계획·프롬프트와 목록·이력뿐이었다. 이를 `b0a05736`에서 분리해 보존했다.

P0~P5를 시드 101000의 결정 0 → 1부터 대조했다. 기존 예제의 실행 결과와 에디터의 구현 판정은 분리한다. 에디터 03의 24개 인수 시험은 미실행이며 04B 변경안 사용량은 0/3이다.

### 화면과 전송 조사

[에디터 진입과 배포 경계](analysis.ko.md#surface), [관전과 부분 확정](analysis.ko.md#host), [경계 검산](surface.probe.mjs)을 기록했다. 브라우저 Live World·아레나·Spellimals, 기본 설정 Electron 전환, 프로젝트와 전송 시험을 확인했다. 소프트웨어 WebGL 2의 초기화 실패는 별도 한계로 남긴다.

### 기록과 정책 대조

`d52dfbc1`의 화면·전송 조사에 이어 [첫 전이와 기록 누락](analysis.ko.md#records), [정책 비교](analysis.ko.md#comparison)를 [메모리 사본](records.probe.mjs)으로 검산했다. 64개 환경 전이가 Python과 맞았다. 전체 슬롯과 마지막 초기화가 각각 빠진 사본은 여정 단위 재생에 성공했다. 시드 110001의 같은 차례도 입력 출처에 따라 관측 19개와 마스크 1칸이 달랐다.

### 수집기와 실행 수명

`c67eee20`의 기록 대조를 바탕으로 [수집기 재생](collector.probe.py)과 [실행 수명](analysis.ko.md#lifetime)을 확인했다. 첫 콜백 중단은 기록 4건과 버퍼 0건, 자동 초기화 실패는 기록 16건과 버퍼 12건이었다. 정상 재생의 최종 통계는 원본과 일치했지만 이를 첫 관측에 소급하면 409개 값이 달라졌다. 모델 호출과 갱신은 대역을 사용했다.

## 검증과 재개

| 관련 시험 | 01에서 직접 확인한 근거 | 남은 범위 |
| --- | --- | --- |
| P0-A~D | [환경과 Python 64행 일치, 사본 누락 3종](analysis.ko.md#records) | 신규 파일 읽기와 부분 행 복구, 실행 완전성 판정 |
| P1-A~D | [월드와 프로젝트 읽기, 게임·아레나 화면](analysis.ko.md#surface). 프로젝트 66개, 아레나 Chrome 포함 4개, Live World 통합과 기본 Electron 전환 통과 | 학습 기록 전용 화면과 실제 배포본 |
| P2-A~D | [동일 슬롯 충돌, 부분 확정, 응답 유실](analysis.ko.md#host). HTTP 2개 및 Python gRPC 직렬·워커 대조 통과 | 관리자 등록, 연결 세대와 누락 복구 |
| P3-A~D | [수집기 4가지 경로](analysis.ko.md#collector). 학습기 호출 직전과 반환을 구분 | 실제 모델 계측, 실패한 갱신 격리와 기록 손실 처리 |
| P4-A~D | [고정 입력과 경기 대조](analysis.ko.md#comparison). 관전·수동 적용은 Chrome, 실제 모델 추천은 기존 03 기록으로 확인 | 새 에디터의 동일 입력 검증과 비교 화면 |
| P5-A~D | [호스트 종료와 실험 완료의 차이](analysis.ko.md#lifetime). 기존 탭 종료 전후 8개 결과 일치 | 제어권·안전한 정지와 통합 실행 |

[기존 회귀 35개와 원본 재생](development.ko.md#evidence), [검산 명령](analysis.ko.md#surface), 에디터 타입 검사와 빌드를 확인했다. 시험 묶음은 일부 중복되므로 단순 합산하지 않는다. 문서 파일 링크는 통과했다. 전체 문서의 색인 도달성 검사는 선행 작업에서도 누락된 `docs/features/graphics/v2/README.md`와 `docs/features/procedural-modeling/verification/v4/fit.ko.md` 두 건으로 실패했다.

**01 종료 시점** — [02에서 결정할 여섯 가지 질문](analysis.ko.md#design)을 한 번에 검토해 `contract.ko.md`를 작성한다. 이 피처의 03 구현·04 측정·05 검증과 예제의 본 훈련·동결 평가·참가자 시험은 실행하지 않았다.

## 02 Max · 통합 설계

2026-12-27 · `feat/spellimals-rl` · 시작 판본 `d37d825e`. [01의 여섯 질문](analysis.ko.md#design)을 P0~P5 하나의 설계로 다룬다. 새 동작의 검증은 03에서 시작한다.

### 원본과 선택 · P0-A~D, P1-A~D, P4-A~D

[세 대안](contract.ko.md#boundary)을 비교해 조회 모델을 분리했다. [결정 키](contract.ko.md#identity)와 [완전성 검사](contract.ko.md#integrity), [고정·이동·오프라인 읽기](contract.ko.md#workspace), [저장된 답과 경기 비교](contract.ko.md#comparison)를 정했다. 기존 03의 `records.probe.mjs`와 `surface.probe.mjs`를 같은 명령으로 재실행했다. 직전 마스크 64건 일치, 결과 마스크 오판 35건, 같은 슬롯 두 세션 중 최신 한 건, 입력 차이 19개·마스크 차이 1칸을 재확인했다. 원본은 수정하지 않았다.

### 실행과 학습기 · P2-A~D, P3-A~D, P5-A~D

`8f3bafe3`의 결정 키를 [실행 등록과 재연결](contract.ko.md#live), [학습기 사건과 보존 범위](contract.ko.md#monitor), [권한·중복·정지·회수](contract.ko.md#control)에 적용했다. 기존 03의 개행 포함 연속 32행 최댓값은 240,269바이트다. 1 MiB 페이지는 설계 상한이며 실제 응답과 지연은 03·04에서 시험한다.

[수집기 재생 명령](analysis.ko.md#collector)을 같은 가상환경에서 다시 실행했다. 콜백 중단 4/4/0, 재설정 실패 16/12/12, 갱신 진입 예외와 정상 대조 각 64/64/64, 최종 통계 소급 차이 409개를 확인했다. 이 값은 벡터 기록·단계 카운터·버퍼의 대조다. 정책·갱신은 대역이며 실제 새 계측과 제어는 미실행이다.

### 인수 시험과 측정 · P0-A~P5-D

`3a298ec5` 이후 [구현 순서와 경로](contract.ko.md#implementation), [24개 시험의 입력·기대값·근거](contract.ko.md#acceptance), [04 고정 절차](contract.ko.md#measure)와 [회귀 범위](contract.ko.md#regression)를 정했다. [설계 검산기](contract.check.mjs)를 입력 없이 실행하고 기존 03을 지정해 한 번 더 실행했다.

- 계획과 시험 이름 24개, 판본당 예열 3회와 측정 10쌍, 100회 탐색·오름차순 95번째 및 합성 자료의 5%·250ms 경계가 맞았다.
- 기존 A의 첫 두 토큰·마스크·결과와 Python 전이, 64개 탐색 대상의 순서·시드, 페이지 크기가 일치했다. 별도 문서 사본의 시험 ID 중복·사전 마스크 교체·실행 쌍 역전·순위 96·탐색 간격 16은 각각 검산에 실패했다.
- [기존 회귀 첫 명령](development.ko.md#evidence)을 다시 실행해 35/35 통과했다. 03의 새 화면·실행 관리자·계측·제어 인수 시험과 04의 성능 측정은 아직 실행하지 않았다.

02 종료 시 피처 문서의 링크·앵커와 프롬프트 다섯 개를 검사했다. `node --import tsx --test tests/docs.test.ts`는 변경 전후 모두 2/3 통과했다. 상대 링크 검사는 통과했고, 색인 도달성은 01에서 확인한 그래픽·절차 모델링 문서 두 건으로 실패했다. 새 문서에는 도달할 수 있다.

## 03 Ultra · P0~P5 통합 구현

2026-12-27 · `feat/spellimals-rl`, 시작 `08a2da28`, 제품과 시험 `aad5b67f`, [사용 안내와 인수 근거](implementation.ko.md) `2f025998`. 기존 Spellimals 03은 읽기 전용으로 두고 새 실행은 `artifacts/rl-editor-03`에 분리했다. 시험별 기대값과 최초 차이 및 재검사, 고정 입력과 실행 명령은 [03 판정표](implementation.ko.md#acceptance)에 있다.

| 범위 | 실제 결과 | 검증 근거 |
| --- | --- | --- |
| P0-A~D | 84행·64전이·16종료, 직전 마스크 64/64. 누락은 요청 3부터 격리하고 복구 행은 재집계하지 않는다. | `original.log`, `suite-arena.log` |
| P1-A~D | A 선택 0 → 830틱·+0.1. Chrome·Electron 재열람과 2D 전투, 두 좌석 및 렌더 실패 시 표를 확인했다. 마지막 좌석 폭 손상도 거부한다. | `workspace-arena.log`, `reopen-done.log` |
| P2-A~D | 조회 전용 CLI, 1초 지연과 재연결, 부분 확정·기록 실패 통과. 파일이 깨진 뒤 이전 상세가 남지 않도록 두 고정을 철회했다. | `attach-last.log`, `detail-arena.log`, `records-host.test.mjs` |
| P3-A~D | 실제 정책 입력·수집 64·갱신 1. 두 앱에서 각각 사건 36/36, 차이 0건. 콜백·초기화·갱신 중 예외를 대조했다. | `trainer-control.log`, `browser-done.log`, `electron-done.log` |
| P4-A~D | 고정 손패 40/64 변경, 점검 12경기. 수정 표시가 사라지던 사본을 거절하도록 수정했다. 새 추천 10은 사용자 확인 뒤 사본에서만 실행했다. | `manual-before.log` → `manual-after.log`, `advice-done.log` |
| P5-A~B | 시작 응답 유실 후 실행 1개, 소유권 위반 거절. 행동·초기화·갱신 직전 정지, 마지막 갱신 뒤 만료를 확인했다. | `live.mjs`, `test_monitor.py` |
| P5-C | 정지 중 종료와 제어 단절은 회수 통과. Python 강제 종료에서 프로세스 그룹 회수 확인, 내부 계수는 미검증이다. | `control.log`, `suite-arena.log` |
| P5-D | 두 앱에서 시작부터 다시 열기까지 통과, 탭 종료 뒤에도 점검 완료. 독립 코어 소비자 실패로 필수 배포 회귀 미통과. | `browser-done.log`, `electron-done.log`, `detach.log`, `boundary-proof.log` |

추가 시험 25/25, 기존 집중 회귀 35/35, 에디터 프로젝트 66/66, 예제 31/31, 타입 검사와 에디터 빌드, 실제 앱·Python 시험을 [실행 판본별로 구분](implementation.ko.md#tests)했다. 초기 지표 대기 실패는 다시 빌드해 해결했다. 별도 Studio의 `model3d` 타입 오류를 남기고 화면 자산을 빌드해 일반 ASAR를 검증했다. `node --import tsx --test tests/docs.test.ts`는 2/3이다. `docs-proof.log`에 기존 `graphics/v2/README.md`와 `procedural-modeling/verification/v4/fit.ko.md`의 색인 누락 두 건이 남았다. 이 피처의 링크와 앵커, 프롬프트 5개, 인수 항목 24개의 제목·순서, 원본 네 개의 실행 ID·해시와 신규 실행 세 건의 사건 수·정상 종료 계수는 대조를 마쳤다.

<a id="resume"></a>

## 03 Ultra 재개 지점

**전체 판정은 미완료다.** [03 요청](prompt.ko.md#implementation)을 재개하면 먼저 `aad5b67f`와 [고정 지문](implementation.ko.md#tests)을 대조하고 이미 통과한 범위는 재사용한다.

1. **P5-C**. 정지 중인 시험용 Python 프로세스 강제 종료 뒤 `failed`와 프로세스 그룹 소멸은 확인했다. 호스트 자체가 사라져 종료 전 내부 수치를 남기지 못한 경우, 독립적으로 관측 가능한 자원 회수 증거를 보강한다. 정상 종료의 계수를 대입하지 않는다.
2. **P5-D**. [배포 실패 근거](implementation.ko.md#regression)를 확인한다. `08a2da28`에서도 독립 소비자가 `dist/core/spatial/index.js`의 `three`를 찾지 못했다. 코어 의존성 계약이 복구된 판본에서 `npm --prefix packages/editor run test:boundary`와 영향받은 시험을 다시 확인한다. 플레이어 전용 경로와 일반 ASAR 검증은 통과했다.
3. **04·05 미실행**. [04 입력과 도구](implementation.ko.md#measure)는 보존했다. 예열·처리량 측정·상세 100회는 실행하지 않았다. 04B 변경안 누적 **0/3**이다. 본 훈련·동결 평가·참가자 시험은 대상에서 제외한다.
