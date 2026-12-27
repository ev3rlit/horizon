# 게임과 시네마틱 엔진 · 진척과 재개

[02 통합 계약](contract.ko.md) · [창작 원문](mission.ko.md) · [엔진 시험 장면](test-scene.ko.md) · [구현 후 데모 인계](demo.ko.md) · [개발 계획](development.ko.md) · [03 Ultra 구현 요청](prompt.ko.md#implementation) · [01 기록](#baseline)

<a id="measure"></a>

## 04 Persistent · 2026-12-27

**사용자 요청으로 04A를 중단했다.** [중단 목록](evidence/04/stopped.json) 기준 40건 중 로그 회수 31건, 실패 1건, 중단 1건, 미시작 7건이다. 04B 변경안은 0개다. [측정 기록](measurements.ko.md)에 확인 범위와 결측을 남겼다. 선행 04는 미완료, P4-B 실물 출력은 보류, 05는 미실행이다. [후속 연출 피처](v2/proposal.ko.md)는 제안과 계획만 작성했다.

<a id="implementation"></a>

## 03 Ultra · 리뷰 후 엔진 재통합 · 2026-12-27

**P0~P5를 통합하고 24개 항목을 실행했다. P4-B의 물리 출력 동기 검증이 남아 03 전체 인수는 미완료다.** 두 API에서 각각 무중단 재생과 두 뷰를 연 동시 재생을 비교했다. 주 뷰의 2,881개 제출 가운데 경계 16곳을 읽었다. 재개와 화면 대조의 범위를 아래에 구분했다. [구현 범위와 제약](implementation.ko.md) · [04 측정 도구](measurement-03.ko.md) · [공개 조립법](../../../packages/engine/src/cinematic/README.md). 데모 제작은 별도다.

### 리뷰 후 변경

[재현 조건과 수정 결과](implementation.ko.md#03-재통합과-회귀-시험)를 정리했다. 기본 엔진이 네 실행 도메인을 제공한다. 제작 전용 기능은 [별도 패키지](../../../packages/cinematic-production/README.md)로 설치한다. [첫 구현 기록](evidence/03/)은 별도로 보존했다. 아래 검증은 재통합 판을 기준으로 읽는다.

### 판과 명령

`a8c5c8fb2464cc4f5b8b782b87c970cefe299448`에서 분리한 `.worktrees/cinematic-03`의 미커밋 구현이다. 작업 시작 시점의 헌법·결정 이력과 02 문서·입력을 가져왔다. 측정에 사용한 [소스·입력 140개](evidence/03-integrated/inputs.sha256)와 [검증 기록 48개](evidence/03-integrated/outputs.sha256)의 SHA-256을 별도로 대조했다. 아래 지문 확인은 보관한 판을 대상으로 한다. 시간 측정값을 포함한 기록은 다시 실행하면 달라진다. [장면 1판](fixtures/02/scene.json) · [사례 1판](fixtures/02/cases.json) · [예산](fixtures/02/budget.json). 테이크 7판, 시드 71, 게임 60 Hz, 영화 24 fps, 스테레오 48 kHz다. 실기 측정의 성능 수치로 사용할 수 없는 기능 시험이다.

[루트 설치와 배포 파일 준비](implementation.ko.md#build) 뒤 아래 명령은 이 워크트리 루트에서 Node.js 24.18.0으로 실행한다. 각 행의 식별자는 같은 이름의 시험 또는 기재한 도구에 대응한다. CPU 묶음에는 여러 인수 항목을 함께 검증하는 시험이 있다. 건수를 합쳐 인수 완료율로 사용하지 않는다.

```sh
node docs/features/cinematic-engine/contract.check.mjs
node --import tsx --test tests/{execution-clock,motion-clip,motion-extended-sampling,composition-projection,multi-world-fork,composition-streaming,world-hosting-commands}.test.ts packages/rendering/tests/{temporal-policy,group}.test.ts
node --import tsx --test --test-concurrency=3 tests/cinematic/*.test.ts
node --import tsx --test packages/rendering/tests/{orthographic-camera,scene-camera,camera,geometry,temporal-policy,group}.test.ts
node --import tsx --test --test-concurrency=2 packages/cli/tests/{camera,camera-authoring,camera-edits,camera-playback,adapter,argument-choices}.test.ts packages/editor/tests/{changes,commands,controls,edit,stage,ownership,position,spatial}.test.ts
node --import tsx tests/cinematic/production-browser.ts
node --import tsx tests/cinematic/production-reference.ts
node --import tsx tests/cinematic/discovery.ts
node tests/cinematic/consumer.mjs
node tests/cinematic/consumer.mjs --cli
# 장치 시험은 구현 기록에 적은 순서대로 실행한 다음 결과를 대조한다.
node scripts/cinematic/review03.mjs
shasum -a 256 -c docs/features/cinematic-engine/evidence/03-integrated/inputs.sha256
shasum -a 256 -c docs/features/cinematic-engine/evidence/03-integrated/outputs.sha256
```

[설계 검산](evidence/03-integrated/contract.txt) · [기존 회귀 104건](evidence/03-integrated/regression.txt) · [시네마틱 92건](evidence/03-integrated/cinematic.txt) · [렌더링 61건](evidence/03-integrated/renderer.txt) · [CLI·편집기 49건](evidence/03-integrated/cli-editor-regression.txt) · [CPU 기준 출력](evidence/03-integrated/reference.txt) · [API 추출](evidence/03-integrated/discovery.txt) · [외부 소비](evidence/03-integrated/consumer.txt) · [설치한 CLI](evidence/03-integrated/cli-consumer.txt). 설계 검산 15건과 시네마틱 92건, 기존 회귀 묶음 104·61·49건은 모두 통과했다. 일부 기존 회귀 파일은 묶음 간에 겹친다. 빌드 명령과 첫 실패는 [구현 기록](implementation.ko.md#build)에 있다.

### 24개 시험별 대조

각 행의 실제 실행과 검증 경계를 함께 기록한다. **부분**은 계약의 모든 판정 근거를 확보하지 못한 경우다. Chrome 159.0.8154.113의 [WebGPU](evidence/03-integrated/webgpu-play.json) · [WebGL 2](evidence/03-integrated/webgl2-play.json) · [실기 교정](evidence/03-integrated/calibration.txt) 결과를 기록 장치·게임 호스트·파일 디코더와 구별한다.

| ID | 입력과 기대 | 관측과 남은 확인 | 시험 소스 |
| --- | --- | --- | --- |
| `P0-A` | 세 형식의 의미 일치와 단일 리그 교체 | 같은 계획 지문, 주석 유지, 어깨만 −0.28 m. 판·중복 키 거절 | [plan](../../../tests/cinematic/plan.test.ts) |
| `P0-B` | 1° 변환, 위반 시 연결 거절 | π/180. 순환·단위·우선권·연쇄 세대·공간·시계 충돌 거절 | [plan](../../../tests/cinematic/plan.test.ts) |
| `P0-C` | 두 독립 세션, 순번 17 두 번째 시도 중 종료 | 정지한 쪽 불변. 늦은 확정 거절, 대조 세션 1건 확정 | [plan](../../../tests/cinematic/plan.test.ts) |
| `P0-D` | 원본·포트·수락 연결 | 2592 → loop → return → rigs/7 → 6480틱. 편집기 게임 쓰기 거절. 두 API 모두 실기 제출 2624, 뷰 순번 2593 | [renderer](../../../tests/cinematic/renderer.test.ts) |
| `P1-A` | 1080 초기화, 2592 유지, 2880 인계 | 두 API 2,881표본에서 0·240·1080·1800만 컷. 1080~1082 새 이력 대비 선형 차 0. [24 fps 구간 재생](evidence/03-integrated/playback.txt)에서 가림 해제 528픽셀의 3프레임 p95 ≤0.002025. [이동 레일](../../../tests/cinematic/continuity.test.ts) 복귀 시 실기 속도 차 0.001293 m/s, 각속도 차 상한 0.006422°/s. 재시도 시 마커 키 유지 | [presentation](../../../tests/cinematic/presentation.test.ts) |
| `P1-B` | 주 뷰 대기 중 다른 뷰 네 번 왕복 | 재전송 불명·다른 장치 세대·지난 제출 번호 차단. 탐색 12회마다 delta 0. 이력 분리 뒤 두 API 모두 단독과 동시의 위치·화면 16/16 일치 | [presentation](../../../tests/cinematic/presentation.test.ts) |
| `P1-C` | 300 ms 대체, 5초 필수 누락 | [WebGPU](evidence/03-integrated/webgpu-visibility.json)·[WebGL 2](evidence/03-integrated/webgl2-visibility.json)에서 실제 바이트를 316.78~358.52 ms 지연. 늦은 응답 폐기와 안전·표시 대체 후 정확한 복귀. 5초 누락 시 제출·결과 파일 0, 작업 지문만 남음. 동쪽 활성 유지, 저장 0 | [observe](../../../tests/cinematic/observe.test.ts) |
| `P1-D` | [2568,2616) 렌즈 최대 +4° | CPU 1392×600 48장, 노출 192개, 40,089,600픽셀. [WebGPU](evidence/03-integrated/webgpu-retake.json)와 [WebGL 2](evidence/03-integrated/webgl2-retake.json) 각각 24장 재사용, 24장 추가. 48장과 PCM 모두 무중단본 일치. [호스트와 glTF 변환](../../../tests/cinematic/retake-effects.test.ts)에서 6481·6482 접촉 기록과 행동 일치. 최초 1회, 렌즈 편집 0회, 정점 수정 1회 변환 | [reference](../../../tests/cinematic/production-reference.ts) |
| `P2-A` | 독립 리그와 원근·직교 | 단독 설치에서 이동 표적 기준 [2.625,1,8] m. 두 API의 1080 px 표적 다섯 쌍 일치, 직교 270/270. 직교 전환에서 한 번만 초기화 | [camera](../../../tests/cinematic/camera.test.ts) |
| `P2-B` | 벽과 진동 안전성 | 끝점 사이 관통 거절, 미관측과 가림 구별, 표시 변위 재검사. 두 API 벽 앞 진동 배율 0.5 | [calibration](../../../tests/cinematic/calibration.ts) |
| `P2-C` | 중첩·반복·역방향·분할 | 별도 설치에서 카메라 없이 24에 광량 0.5와 자막 next. 중첩 실행 18에서 0.375·0.125, 발생 12·24. 순환·중복 거절, 페이지 경계 보존 | [sequence](../../../tests/cinematic/sequence.test.ts) |
| `P2-D` | 24,001경계와 120 Hz 복원 | 양자화 ≤0.5 µs, 2593에서 6482틱. 손상 복원점·미래 틱 거절. 되감기 시 지연 입력 초기화 | [sequence](../../../tests/cinematic/sequence.test.ts) |
| `P3-A` | 0·1·4명으로 게임 대조 | 7,800틱의 상태·승인과 저장 13건 일치. 기록 장치에서 주 뷰 자세·제출 2,881개 일치 | [host](../../../tests/cinematic/host.test.ts) |
| `P3-B` | 경계 셀과 목적지 수요 분리 | −1·0·0·1, 선행 23 m, 목적지 −640 m. 활성화 0. [교정](evidence/03-integrated/calibration.txt)에서 두 API 각각 7회 모두 중앙 [128,128]의 64² 표적 일치. 식별자는 G버퍼의 색상 태그로 인코딩 | [observe](../../../tests/cinematic/observe.test.ts) |
| `P3-C` | 완료 뒤에만 48 B 반환 | 두 API 장치에 32·48·32·64 B 업로드와 판독, 144 → 96 B. [WebGPU](evidence/03-integrated/webgpu-coverage.json)·[WebGL 2](evidence/03-integrated/webgl2-coverage.json) 각각 정상 10장에 면당 256픽셀 1회. 비공개 오류 3장을 검출, 나중 세대에서 이전 응답 거절 | [observe](../../../tests/cinematic/observe.test.ts) |
| `P3-D` | 선택 언어, 영향 범위 확대 | [WebGPU](evidence/03-integrated/webgpu-affected.json)·[WebGL 2](evidence/03-integrated/webgl2-affected.json) 모두 직접 48장 [240,288), 이력 전파 72장 [288,360). 부분 갱신한 120장과 기존 2,760장을 합친 전체의 이미지 지문이 독립 2,880장 출력과 일치 | [assets](../../../tests/cinematic/observe-assets.test.ts) |
| `P4-A` | 비공개 위치와 무관한 선택 | 실제 공개 수신으로 선택·점수·확대·수요 일치. 비공개 접근자 호출과 중복 제출 0. [WebGPU](evidence/03-integrated/webgpu-visibility.json)·[WebGL 2](evidence/03-integrated/webgl2-visibility.json) 각각 x=±200에서 46틱 결정·HTTP 요청과 두 화면(각 69,600 B) 일치 | [host](../../../tests/cinematic/host.test.ts) |
| `P4-B` | 두 화면과 대사 한 번 | **부분**. 두 뷰 선형 혼합 [0.3,0.5,0.5], 청취자당 전달 1회. [무음 브라우저 계측](evidence/03-integrated/avsync.json)에서 시작·입·접촉·끝의 픽셀과 PCM 추정 시각 차 15.15~16.37 ms. 실제 스피커·모니터 출력 시차는 미측정 | [director](../../../tests/cinematic/director.test.ts) |
| `P4-C` | 자기 입력만 반환 | [WebGPU](evidence/03-integrated/webgpu-play.json)·[WebGL 2](evidence/03-integrated/webgl2-play.json) 실제 키 81은 연출만 수신. 82 해제 후 83 이동. 7201·7320·7500에 게임 수락과 장치 화면 변경. 7800에 보상 1건, 최종 확정 3건 | [host](../../../tests/cinematic/host.test.ts) |
| `P4-D` | 과반 승인과 응답 유실 | 실제 호스트에서 3명 중 2표로 작동 1건. 이력 소실 후 확인 불가 시 자동 재송신 0건 | [host](../../../tests/cinematic/host.test.ts) |
| `P5-A` | 편집기 → CLI → 재개 | [Chrome 159.0.8154.113](evidence/03-integrated/editor-browser.txt)에서 녹화·분할 24·롤 +2·CLI 슬립 +3으로 B 원본 [29,51). 배우 교체 후 실행 취소로 12판, 10판과 같은 배치. 오래된 판 거절. 별도 CLI의 25·26·27번 RGB·보조 채널·PCM은 원본 25·29·30번과 일치. [다른 역할과 셔터 구간](../../../tests/cinematic/production-binding.test.ts)의 변경은 쓰기 전에 거절 | [browser](../../../tests/cinematic/production-browser.ts) |
| `P5-B` | 테이크와 세트, 1·4표본 | [WebGPU](evidence/03-integrated/webgpu-sources.json)·[WebGL 2](evidence/03-integrated/webgl2-sources.json) 각각 별도 프로세스로 만든 테이크와 세트의 2591~2593을 1·4표본으로 재평가. 선형광 30회, PCM 12회. 권한 철회 뒤 추가 호출 0 | [production](../../../tests/cinematic/production-files.test.ts) |
| `P5-C` | 2592 쓰기 중 강제 종료와 복구 | [WebGPU](evidence/03-integrated/webgpu-retake-full.json)·[WebGL 2](evidence/03-integrated/webgl2-retake-full.json) 각각 1392×600에서 2,592장 재사용 후 288장 추가. 2,880장 전부 무중단본 일치, RGB8·시간차 오차 0. 채널당 5,760,000샘플 일치. 별도 프로세스 강제 종료·FFmpeg 전수 대조는 24×12 | [files](../../../tests/cinematic/production-files.test.ts) |
| `P5-D` | 독립 소비, 교환 손실 보고 | 엔진 단독 8개 경로 실행 후 제작 패키지 2개 경로 추가, 리그와 편집 명령 교체, 카메라·자막 왕복. 지원 밖 입력은 손실 경로 반환 | [consumer](../../../tests/cinematic/consumer.mjs) |

### 확인 범위와 재개

[독립 판독기](../../../scripts/cinematic/review03.mjs)가 저장한 [두 API 요약](evidence/03-integrated/review.json)은 원본 장면을 다시 렌더하지 않고 장치·게임·재개·PCM·피복 입력에 기록된 수, 순서와 지문을 재검사한다. 편집기에서 저장한 배치로부터 25·26·27번의 원본 시각을 다시 계산하고 디코딩한 적색 채널·선형 값·객체 번호·왼쪽 음향 표본과 비교했다. 임시 사본에서 편집본 26번 객체 번호를 27로, WebGL 2 재사용 수를 2,591로, WebGPU 재촬영 일치 수를 47로, 첫 음향 시차를 42 ms로 각각 바꿨다. 검산기가 네 경우를 모두 거절했고 원상 복구 뒤에는 통과했다. 비교용 임시 영상과 음향 파일은 검사 뒤 제거한다. [실기 재실행 순서](implementation.ko.md#device)로 다시 만들 수 있다. 실제 출력 파일을 재생성해 모두 다시 읽는 05와 구분한다.

**첫 잔여 항목은 P4-B 실기 출력이다.** 브라우저에서 같은 시계로 측정한 영상 스트림과 음향 처리기의 차이는 1프레임 이내다. 화면의 실제 발광과 스피커의 실제 출력은 관측하지 않았다. [실물 교정 절차](implementation.ko.md#조작-인계와-음향)에 따라 두 출력을 동시 기록하고 시작·입·접촉·끝을 다시 읽는다. [실행 범위](implementation.ko.md#build)의 전체 API 색인도 예제를 제한한 현재 작업에서 미검증이다. 예제를 포함한 루트 전체 타입 검사도 이 희소 체크아웃에서 완료하지 못했다. 위 항목은 통과로 집계하지 않는다. 월드 계약에서 참조하는 대규모 월드 제안과 형상 측정 규칙 두 문서는 현재 메인 작업 폴더에서 확인할 수 있다. 이 구현 워크트리에는 포함되지 않았다. 04 기준 측정과 05 최종 검증은 수행하지 않았다. 다음 02와 01 절은 당시의 기록이다.


<a id="design"></a>

## 02 Max · 2026-12-27

**예제 결정.** [MISSION — AMAZE US](mission.ko.md)를 사용자가 첨부한 텍스트 그대로 보존했다. 10,623바이트, SHA-256 `f8d9b2c4e992a9b7b05aa21632bf6251296f90e7b41e593cfee4ae2aa1366403`이다. [결정 이후](../../records/history.ko.md#카메라와-시네마틱) Passage는 열람·실행·복제·수정·비교에서 제외한다. 아래 01 근거와 그때의 실행 절차는 보관용이다. 기존 예제를 여는 분석·브라우저·일괄 시험도 재실행하지 않는다. [S U B L I M E](demo.ko.md)의 표기는 사용자 최종안대로 분리했다. 엔진 구현과 공개 포트 검증을 먼저 마친 뒤 이를 토대로 새 데모를 제작한다.

**01 이후 대조.** 시작 기준 `main` `ac54a56c7d11bf34754336000d21e4b633b5105b`. 기존 변경 47개, 미추적 143개, 스테이징 0개였다. 02 진행 중 다른 작업으로 HEAD가 이동했다. `a8c5c8fb2464cc4f5b8b782b87c970cefe299448`까지의 커밋 사이에서 실행·투영·구역·월드·호스팅, 렌더 이력·호스트·장면·표시 연결 및 모션의 점검 경로에는 차이가 없었다. 작업 중인 소스는 커밋 비교만으로 고정되지 않는다.

- **예제 변경 요청 전** 01의 마지막 보관 시점에서 달라진 입력 7개를 발견했다. 당시 타입 검사, 작품 시험 44/44와 분석 검산 27/27을 확인했고 실행 전후 비교한 TS·WGSL 내용은 같았다. C2 단위, C5 대기 중 입력 변경, C6 연속 구간 초기화, T4 중복, W2 저장 충돌과 H1 접수·승인 차이는 계속 설계 근거로 남는다. 이 결과를 새 작품의 회귀·화질·속도 기준으로 사용하지 않는다.
- **공개 경로**는 CLI 가이드 검색·API 목록·상세 조회 뒤 실제 함수와 내보내기를 대조했다. `compileExecution, compileStreaming, compileWorlds`와 `compileProjection, spectatorView, historyStep`의 쓰임을 분리했다. 기록 장치의 표시 수락, 실제 화면 표시, 저장의 최종 승인을 구별한다. 제품 수준의 패키지 소비·실기 증거는 03에 필요하다.
- **현재 검증.** [경로를 지정한 두 명령](contract-validation.ko.md#regression)을 Node.js 24.18.0에서 실행했다. [기존 모듈 9개 파일](evidence/02/regression.txt)은 104/104, [설계 검산](evidence/02/contract.txt)은 15/15 통과했다. 실패와 건너뜀은 각각 0건이다. 첨부 원문과 보관 파일은 `cmp`와 SHA-256으로 대조했다. 새 API·장치 성능·데모에 대한 판정은 포함하지 않는다.
- **검산기 대조.** 임시 사본에서 한 번에 한 항목만 바꿨다. 부제의 마침표 제거, 마지막 구간 시작 2592→2593, 재개 위치 5,184,000→5,184,001, 반복 5→4, P4-C를 P4-B로 중복한 다섯 입력을 모두 거절했다. 사본을 원래 값으로 되돌린 뒤 다시 통과했다.
- **문서 확인.** 피처 목록에서 이 폴더의 한국어 문서 23개에 도달했다. 02의 현행 문서와 목록 행에서 상대 링크·앵커를 확인했다. 보관 중인 01의 이전 작품 관련 경로와 해당 예제를 찾아가는 일괄 검사는 제외했다.

| 인계 | 확정한 내용 | 03에서 필요한 증거 |
| --- | --- | --- |
| P0 → P1 | [원본·계획·세션](contract.ko.md#document)과 [기술 시험의 8개 구간](fixtures/02/scene.json) | 실제 세 작성 경로, 공개 리그 교체, 독립 세션과 두 뷰의 실기 비교 |
| P2와 P3 | [리그·시계·2592번 세 경로](contract-runtime.ko.md#frame) · [관측·의존성·회수](contract-world.ko.md) | WebGPU와 WebGL 2의 제출·표시·피복, 지연·취소와 게임 단독 대조 |
| P4와 P5 | [제어권·접수와 최종 승인](contract-world.ko.md#authority) · [테이크 편집·출력](contract-production.ko.md#edit) | 호스트 재접속, 양방향 편집, 외부 소비, 실파일 전체·재개 비교와 화면 검수 |
| 04와 05 | [시간·오차·채택식](contract-validation.ko.md#budget)과 [예산 원본](fixtures/02/budget.json) | 03 통합본의 입력·도구 판 고정, 표시 추적과 GPU 타이머 교정, 개별 로그와 독립 검산 |

**남은 검증과 영향.** 03의 첫 구현을 막는 미결 설계는 없다. 새 패키지와 시험 장면, 권한 원장, 편집 도구, 코덱·장치별 지원, 정확한 파일 재개는 아직 구현·검증하지 않았다. 실제 표시 시각 대응이나 양쪽 타이머가 확보되지 않으면 04는 미완료다. 실물 추적기와 후보 교환 형식은 [지원표](contract-production.ko.md)에 따라 거절과 손실을 먼저 확인한다. 04 예산을 소진하지 않았다.

**02 종료 시점의 재개 지점.** `node docs/features/cinematic-engine/contract.check.mjs`로 원문과 설계 입력을 확인하고 [P0-A](contract.ko.md#acceptance)의 TypeScript·JSON·YAML 조립과 재파생부터 진행한다. P1에서 패키지 시험 장면으로 실제 제출을 확인한다. P2·P3 및 P4·P5까지 같은 03에서 이어간다. 각 행에 명령·판정·원자료를 추가하고 01 관찰과 구분한다. 새 데모 제작은 03~05의 인수 조건에서 분리한다.

<a id="baseline"></a>

## 01 당시 기준과 변경 전 자료 · 보관 전용

2026-12-27, 저장소 루트의 로컬 `main`. 시작 커밋 `9a284e23a7816003c3258ef3bf5bc9c550dd4d6c`. `git status --porcelain --untracked-files=all`에서 기존 수정 47개, 미추적 61개, 스테이징 0개였다. 이 중 Passage는 30개였다. 이 피처의 제안·계획·프롬프트도 미추적 상태였다. 작업 도중 다른 문서 커밋과 작품 수정이 이어졌다. `git diff --name-only 9a284e23 ae3583aa -- examples/passage packages`의 출력은 비어 있었다. 커밋 사이의 비교에는 작업 중이던 파일 내용이 포함되지 않는다.

| 작업과 기준 | 명령과 입력 | 실제 결과와 근거 |
| --- | --- | --- |
| 최초 재현 · [기존 검산](verification.ko.md) | 같은 네 명령. Node.js 24.18.0, 로컬 빌드와 소스, 기존 예제 | [C1·W1·S1·S2·D1·E1](evidence/01/proposal.txt) 6/6, [관련 회귀](evidence/01/regression.txt) 81/81, [실행 시계](evidence/01/clocks.txt) 26/26, 문서 3/3. 기존 79건에서 자세 전환 전 정지와 다리·차체 간격 시험이 추가됐다. |
| 최초 작품 검사 | `npm --prefix examples/passage run check`, `npm --prefix examples/passage test` | 타입 검사 성공. [작품 시험](evidence/01/passage.txt) 37/37. 관련 회귀와 일부 겹친다. |
| 실기 기준 · `9d146ca7` | [브라우저 명령과 판정](analysis.ko.md#screen), Chrome 159.0.8154.113, 696×300. 시각 고정·실제 플레이를 API별로 분리 | [입력 해시 900개](evidence/01/inputs.json), [장치·요청·제출·시각·조작 기록](evidence/01/observations.json), [화면 16장](evidence/01/). 4개 실행 오류 0건. 변동 파일 0개. 108초의 연속 제출만 기대와 어긋나는 세 경계 결과를 재현했다. |
| 분석 검산 | [추가 명령](analysis.ko.md)의 `analysis-*.probe.mjs` 네 파일과 기존 `proposal.probe.mjs` | [27/27](evidence/01/probes.txt). 기존 6건 포함. [월드](analysis-world.ko.md) 별도 회귀 56건, [시간](analysis-time.ko.md) 13건, [연출](analysis-direction.ko.md) 31건도 각각 통과했다. O2는 FFmpeg와 ffprobe 8.0.1을 실제로 실행했다. |
| 작품 재확인 · `ae3583aa3897530867252babeff62bdfd56ed37a` | 17:51 KST의 [변경 목록](evidence/01/recheck/worktree.txt)과 [TS·WGSL 해시](evidence/01/recheck/passage.sha256). 작품과 검산을 임시 폴더에 복사하고 같은 저장소의 의존성·엔진·회귀 자료를 연결했다. 실행 전후 해시 일치 | [타입](evidence/01/recheck/check.txt) 성공, [작품](evidence/01/recheck/passage.txt) 41/41, [관련 회귀](evidence/01/recheck/regression.txt) 85/85, [분석 검산](evidence/01/recheck/probes.txt) 27/27. 측면 접근, 반회전, 후진과 회전 중 취소 네 시험이 늘었다. |

**제외한 실행**. 작품을 동시에 수정하던 중 접근 자세가 `mount`에 머문 실패, `turnYaw` 내보내기 불일치, 보행·무릎·차체 간격과 렌더 시험 실패가 있었다. 브라우저 입력도 `approach.ts` 또는 `traveller.ts`·`walk.ts`가 실행 중 바뀐 경우를 제외했다. GPU 잠금이 다른 브라우저를 감지한 시도에서는 장치를 열지 않았다. 임시 복사본의 첫 회귀는 `works/expedition.scenario.yaml`이 없어 실패했다. 원본 `works`와 `docs/schemas`를 연결해 동일 명령으로 재검사했다. 위 표는 서로 다른 판의 성공을 하나의 실행으로 합치지 않는다.

기존 판을 비교한 명령과 해시 목록은 01 당시의 보관 자료다. 입력이 바뀌면 그 판의 결과를 재현한다고 가정할 수 없다. 02 이후에는 이전 작품을 대상으로 하는 재검사와 복사를 수행하지 않는다.

### 문서와 코드의 재검사

`node --import tsx --test --test-reporter=spec tests/docs.test.ts`는 초기 3/3에서 작성 뒤 2/3으로 바뀌었다. 상대 링크 검사는 통과했다. 목록 도달성 검사는 동시에 작성 중인 `procedural-material`, `procedural-modeling`, `graphics/v2`의 문서를 보고했다. 시네마틱 폴더는 피처 목록에서 15개 문서 모두에 도달했고, [개발 계획](development.ko.md#phases)과 아래 표의 시험 ID 24개가 순서까지 일치했다.

17:55 KST에는 실제 작업 폴더에서도 타입 검사와 85·41·27건을 다시 통과했다. 이 실행과 브라우저 재검사 도중 `traveller.ts`가 바뀌었다. 비교 기준은 위 표의 전후 해시가 일치한 실행으로 유지한다.

<a id="matrix"></a>

## 24개 인수 시험에 연결한 01 근거

시험 ID는 [개발 계획](development.ko.md#phases)의 기대값을 따른다. 각 행의 기호는 위 표의 공통 환경·명령·실행 기록과 다음 상세 문서를 참조한다. C는 [카메라](analysis-camera.ko.md), W는 [월드](analysis-world.ko.md), T는 [시간](analysis-time.ko.md), H·E·O는 [호스트와 제작](analysis-direction.ko.md), D1·S1·S2는 [기존 검산](verification.ko.md)이다. 실기는 [화면과 제출](analysis.ko.md#screen)을 가리킨다.

| 시험 | 01에서 확인한 값·차이·거절 뒤 상태 | 02에서 확정한 03 검증 범위 |
| --- | --- | --- |
| P0-A | W1 구역은 JSON·YAML 계획이 같다. E1은 8구간의 편집표를 왕복했다. | 리그·역할·편집표의 세 작성 경로와 기본 요소 교체 후 원본 보존 |
| P0-B | C2의 1°가 1 rad로 통과한다. T3은 변환이 없는 시계 연결을 실행 전 거절한다. | 단위·소켓 세대·순환·전용 쓰기 충돌의 양쪽 위치, 확정 효과 0건 |
| P0-C | T3 재시도는 같은 틱을 두 번 준비하고 한 번 확정했다. C5의 두 뷰는 입력을 공유했다. | 한 세션의 정지·실패·폐기·늦은 응답이 상대 세션에 주는 영향 0건 |
| P0-D | 실기에서 월드 판 1과 요청·제출을 묶었다. W2는 미리보기 저장을 사전 차단하지 못했다. | 원본 호출부터 관측과 채택까지의 추적, 미리보기 쓰기 연결 거절 |
| P1-A | D1과 실기 모두 45·108·120초의 컷이 참·참·거짓이다. 의도는 참·거짓·거짓이다. | 탐색·월드 교체와 연속 진행을 구별하고 배율 변경 후 이력 재검사 |
| P1-B | C5의 대기 중인 45초 제출이 108초 위치를 읽는다. 제작 인스턴스 분리 시 정상이다. | 실기 두 뷰, 108초 왕복 네 번과 재시도 중 반대쪽 리그·게임 효과 유지 |
| P1-C | W2의 로더 거절 뒤 동쪽 구역은 유지됐다. W7은 다른 장면 버퍼 누락에도 실패했다. | 지연 자원에 대한 플레이·편집·출력별 대체와 게시 보류 |
| P1-D | O2로 2568~2615번 합성 영상 48장을 읽었다. | 같은 배우·접촉 기록으로 실제 테이크의 카메라만 바꾸고 메시 재변환 0건 검증 |
| P2-A | C1·C2 투영 수치 일치. 실기 도보·탑승 성공. 직교는 별도 장면 어댑터에서 확인했다. | 리그 공통 입력을 기록·재생하고 시간표 없이 구도와 조작 대조 |
| P2-B | C3에서 틱 없이 높이가 바뀐다. C4에서 5 cm 폭의 능선을 놓쳤다. | 혼합·흔들림 적용 뒤 근평면과 가시성, 미관측 공간과 조준 불변 |
| P2-C | T4의 18번 값 0.375·0.125, 마커 12·24. 같은 이름이 대기 중이면 59틱에서 멈춘다. | S2의 역행·분할에 배치와 회차를 더해 전수 대조하고 조명·자막만 연결 |
| P2-D | S1·T2의 24,001개 경계 오차 ≤0.5 µs. T3에서 상한을 잘못 주면 8,333 µs 미래를 읽는다. | 호스트 상한 계산과 사건 배제, 상태가 있는 리그의 복원과 순차 진행 비교 |
| P3-A | W2의 저장 충돌 뒤 좌석 1 유지. W3의 분기 전달 0건, 뷰 거절. W4는 저장 전 거절한다. | 관전 두 화면·편집기 추가 전후 전체 틱의 게임 상태·명령·저장·보상 대조 |
| P3-B | W1에서 음수 경계 조회의 로드·저장 0·0, 활성 전환 1·1이다. | 1024 m 원점 변경, 23 m 선행 수요와 순간 컷 목적지, 대상 ID 유지 |
| P3-C | W5의 같은 이름은 마지막 해제 전까지 판 1이다. W6은 예산 1 B에 4 B를 썼다. | 128 B 한도에서 144 B 보류·96 B 승인, 피복·세대·장치 완료 뒤 회수 |
| P3-D | W7의 빈 장면이 다른 장면의 36 B 버퍼를 요구했다. | 필수·조건부 참조와 순환, 재질 변경의 간접 영향과 전체 재출력 대조 |
| P4-A | H1의 공개 재고는 6, 현금은 미전달이다. W5의 일반 뷰에는 시험용 비공개 값도 보였다. | 편집·중계에서 비공개 위치를 바꿔도 선택·확대·수요가 같아야 한다. |
| P4-B | 45초 컷과 120초 구도 연속을 관찰했다. 두 장면을 동시에 합성하지 않았다. | 리그 혼합·디졸브·페이드의 선형광 참조와 독립 이력, 대사·자막·시선 동기 |
| P4-C | 자연 종료와 `jump(120)` 모두 조작을 시작한다. 실기에서 E로 탑승했다. | 메뉴 중첩·선택·취소·넘기기 시 채널 소유권 반환, 버튼 재소비와 미선택 보상 0건 |
| P4-D | H1의 원 요청 조회는 추가 효과 0건, 새 순번은 두 번째 구매를 확정한다. | 업무 키와 승인 기록의 수명, 실제 단절·중도 참가·공동 넘기기의 단일 확정 |
| P5-A | E2 실행 취소는 판 0으로 복귀했다. E3 분수 시각 충돌은 판 8을 지키지만 오류가 가려진다. | 공통 원본과 편집 명령을 CLI·편집기에서 재개하고 독립 배치와 진단을 대조 |
| P5-B | O1에서 제안 원본을 거절하고 쓰기는 0건이다. | 독립 프로세스의 테이크·세트, 판 고정과 예열·셔터 1→4표본의 효과 불변 |
| P5-C | E1은 2,880장·채널당 5,760,000샘플의 산술이다. O1은 종료 자세까지 읽는다. O2 파일은 무음 48장이다. | 2592번 직전 재개, 중복·손상 주입, 완성 영상과 오디오 채널 수·표본 직접 대조 |
| P5-D | 로컬 빌드·경로 별칭·소스 직호출이 섞여 있다. 일부 패키지 이름의 루트 직접 로드는 실패했다. | 새 소비 환경의 공개 설치·확장 교체, 형식별 왕복과 손실 진단 |

## 01에서 제안한 다음 작업 · 보관용

[03 구현 요청](prompt.ko.md#implementation) 한 번으로 [인수 계약](contract.ko.md#acceptance) 전체를 진행한다. 01 종료 시점의 첫 미실행은 P0-A였다. [02 인계와 범위](#design)를 우선 적용한다.
