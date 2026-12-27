# Reinforcement Learning Editor 진행 기록

[제안서](proposal.ko.md) · [개발 계획과 인수 시험](development.ko.md#phases) · [모드별 프롬프트](prompt.ko.md)

**02 Max 통합 설계 완료 · 다음 작업은 [03 Ultra 통합 구현](prompt.ko.md#implementation)**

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

<a id="resume"></a>

## 03 Ultra 재개 지점

[02 설계](contract.ko.md)는 `8f3bafe3`, `3a298ec5`, `6de2aaa2`에서 P0~P5 전체를 다뤘다. 제품 코드는 `d37d825e`에서 바뀌지 않았다. 03은 [통합 구현 요청 한 개](prompt.ko.md#implementation)로 시작한다. [설계 검산](contract.ko.md#regression)과 [고정 입력](development.ko.md#inputs)을 대조한 뒤 **P0-A의 실행 열기와 검증 범위**부터 구현한다.

| 시험 | 02에서 확정한 계약 | 03에서 처음 확인할 결과 |
| --- | --- | --- |
| P0-A~D | [식별과 증거](contract.ko.md#identity) | 정상·부분·손상 사본별 판정과 첫 차이 |
| P1-A~D | [두 화면과 가져오기](contract.ko.md#workspace) | 브라우저와 Electron에서 같은 A와 아레나 좌석 |
| P2-A~D | [실시간 조회](contract.ko.md#live) | CLI 연결, 느린 탭·재등록과 누락 복구 |
| P3-A~D | [학습기 사건](contract.ko.md#monitor) | 실제 표본, 64건의 버퍼와 성공 갱신 1회 |
| P4-A~D | [비교 조건](contract.ko.md#comparison) | 저장된 답·한 선택 분기·점검 경기의 독립된 분모 |
| P5-A~D | [권한과 정지](contract.ko.md#control) | 시작부터 재열람까지 실제 경로와 실패 후 회수 |

**남은 범위** — 새 인수 시험은 24개 모두 미실행이다. 03 구현과 전체 회귀, 04 측정·개선, 05 교차 검증이 남았다. 04B 변경안은 누적 **0/3**이다. 예제의 본 훈련·동결 평가·참가자 시험은 범위 밖이다.
