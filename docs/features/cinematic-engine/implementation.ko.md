# 03 Ultra · 게임과 시네마틱 엔진 통합 구현

[진척과 24개 대조](progress.ko.md#implementation) · [02 인수 계약](contract.ko.md#acceptance) · [개발 계획](development.ko.md) · [04 측정 인계](measurement-03.ko.md) · [공개 패키지](../../../packages/engine/src/cinematic/README.md)

## 03 재통합과 회귀 시험

2026-12-27 리뷰에서 확인한 반례를 먼저 고정하고 기존 워크트리에서 다시 구현했다. [공개 경계 결정](../../records/history.ko.md#카메라와-시네마틱)에 따라 실행 도메인은 기본 엔진에서 사용한다. 게임이 `everlight-engine/camera`를 가져오면 편집기나 파일 출력기가 열리지 않는다. [제작 패키지](../../../packages/cinematic-production/README.md)는 공개된 엔진 데이터와 결과 규격만 가져온다. 기존 월드의 `cameraAt` 결과는 [fromWorldPose](../../../packages/engine/src/camera/space.ts)로 연결한다. 기존 키의 보간과 각도 단위를 [투영 대조](../../../tests/cinematic/core-camera.test.ts)로 확인했다.

| 깨졌던 동작 | 변경한 규칙과 검사 위치 |
| --- | --- |
| 48번 직접 탐색에서 감쇠 위치가 32.11 mm 달라졌다. | [리그 이력](../../../packages/engine/src/cinematic/trajectory.ts)을 장치의 시간 이력과 분리했다. 동일한 리그와 좌표계의 승인된 복원점부터 120 Hz로 다시 계산한다. 다른 리그의 회전을 물려받지 않는다. 입력은 `readFrame`으로 받으며 빠지면 `cine.missing`이다. [시험](../../../tests/cinematic/presentation.test.ts)은 흔들림·재시도·제출 수·세대 교체까지 대조한다. |
| 24 fps와 8 Hz 사이에서 마커가 한 장 늦었고 인계 시 렌즈가 기본값으로 바뀌었다. | [시퀀서](../../../packages/engine/src/sequence/events.ts)의 값과 발생이 같은 유리수 경계를 비교한다. 1번에서 값과 마커가 함께 도착하고 2880번의 최종 화각은 1.2 rad다. [중첩 시험](../../../tests/cinematic/sequence.test.ts)에서 분수 경계와 역방향도 대조한다. |
| 관측 시계를 빼면 미래 표본을 읽었고, 늦은 자원의 거절 선언이 무시됐다. | [세션](../../../packages/engine/src/cinematic/session.ts)에서 생산자 시계를 요구한다. [준비 판정](../../../packages/engine/src/observation/index.ts)이 선언된 `failFrame`을 지키고 5초 뒤 필수 표본을 거절한다. 좌표계·원점·생산자 시계·기록 판이 달라지면 이력을 초기화한다. |
| 변경 구간 중간의 초기화로 부분 갱신이 112장 부족했다. | [영향 계산](../../../packages/engine/src/observation/assets.ts)에서 셔터와 시간 변환을 포함한 마지막 변경 뒤의 초기화만 인정한다. [240,288) 안에서 260에 초기화하면 400까지 다시 계산한다. [회귀 시험](../../../tests/cinematic/observe-assets.test.ts) |
| 불확실한 대사 예약과 손상된 원장 복구에서 중복 효과가 생겼다. | [수신기](../../../packages/engine/src/cinematic/director.ts)는 미제출이 확인된 경우에만 키를 해제한다. [호스트](../../../packages/engine/src/cinematic/host.ts)는 요청 순번·접속·임기·업무 키를 포함한 순서 있는 기록을 대조한다. 체크섬 없는 과거 원장은 거절한다. 복구 실패 뒤에는 유효한 원장을 받기 전까지 새 송신을 막는다. 분기 입력과 유효 정족수도 [감독 시험](../../../tests/cinematic/director.test.ts)에 고정했다. |
| 연속 실행 취소가 두 상태를 반복하고 중복 명령은 최신 판을 반환했다. | [편집 원장](../../../packages/cinematic-production/src/edit.ts)에서 이미 취소한 명령을 건너뛴다. 같은 ID와 내용이면 처음 확정한 결과를 돌려준다. |
| CLI가 편집 파일을 읽지 않고 원본 시각으로 출력했다. | [같은 편집 파일](../../../tests/cinematic/production-browser.ts)을 브라우저와 CLI에서 열었다. 분할·롤·슬립 뒤 25·26·27번의 영상·보조 채널·PCM이 각각 원본 25·29·30번과 일치해야 한다. [독립 디코더](../../../tests/cinematic/production-edited.ts)가 확인한다. 미리 렌더링한 단일 트랙에서 다른 테이크가 필요한 교체는 거절한다. |
| 배우를 유지한 채 소품만 교체하면 교체 전 영상을 그대로 썼다. | [편집 대조 시험](../../../tests/cinematic/production-binding.test.ts)에서 분할된 배치와 셔터가 읽는 직전 구간의 모든 역할을 원래 배치와 대조한다. 수정 전 두 반례에서 출력되던 작업이 이제 파일 쓰기나 재사용 전에 `cine.binding`으로 거절된다. 실행 취소와 다른 트랙의 출력은 가능하다. `inspect`는 기본적으로 모든 트랙을 나열하며 `--track`으로 출력할 트랙을 지정할 수 있다. |
| 다른 렌더러로 재개해도 이전 파일이 섞였다. | [파일 출력](../../../packages/cinematic-production/src/node.ts)은 원본·편집·계획·에셋·렌더러 지문을 모두 요구한다. 작업과 개별 영수증을 이 입력에 묶는다. [변경 주입 시험](../../../tests/cinematic/production-files.test.ts)은 재개 전에 각 지문을 바꿔 거절을 확인한다. 사용자 정의 포트는 실제 입력과 렌더러를 고정하고 올바른 지문을 제공해야 한다. |

초기 판의 [기록](evidence/03/)과 [재통합 판의 기록](evidence/03-integrated/)은 구분한다. 아래 초판 반례와 변경 전 화면은 처음 측정한 상태를 보존한다.

## 게임 한 번, 독립된 여러 표시

[시험 원본](fixtures/02/scene.json)에서 `read`로 정규화한 선언을 `compile(scene, library, resources)`에 넘긴다. [실제 조립](../../../tests/cinematic/fixture.ts)과 [독립 소비자](../../../tests/cinematic/consumer.mjs)에 두 경로가 있다. 계획은 동결한 원본·리그 호출·편집 구간·배선·선택한 의존성을 가진다. 장치, 플레이어, 편집기, 파일 경로는 열 때 각각 연결한다. 다음 그림에서 화살표는 값이 전달되는 방향이다.

```text
선언 + 라이브러리 + 에셋 색인 → 계획
                                ├── 플레이 세션 ← 공개가 허용된 게임 상태
                                ├── 관전 세션   ← 공개 수신본
                                ├── 편집 세션   ← 기록된 테이크
                                └── 출력 세션   ← 테이크 또는 독립 세트
관측 고정 → 시퀀스 값과 발생 후보 → 카메라 평가 → 표시 포트 → 수락 영수증 → 세션 확정
게임의 승인 원장 ← 권한 있는 호스트가 선택한 행동
출력 목록       ← 검증을 마친 장별 파일과 채널
```

| 호출 위치 | 이 단계가 책임지는 일 | 다음 소비자가 확인할 점 |
| --- | --- | --- |
| [작성과 연결](../../../packages/engine/src/cinematic/author.ts) → [계획](../../../packages/engine/src/cinematic/plan.ts) | `rig`, `library`, `derive`, `compose`는 다시 조립할 수 있는 데이터를 만든다. 같은 단자의 단위·세대·공간·시계를 전체 연결에서 대조한다. | `read`가 반환한 원문과 위치를 도구가 보존한다. 수정한 파일은 다시 직렬화하므로 주석의 완전 보존은 무수정 왕복에 한정한다. |
| [세션](../../../packages/engine/src/cinematic/session.ts) | 기존 `compileExecution`의 요청 시계와 티켓을 사용한다. 순번, 고정 관측, 시퀀스 커서, 지연 연결, 역할 판과 승인 지문을 뷰별로 보관한다. | 제출 전에 실패한 표본만 동일한 입력으로 재시도한다. 탐색은 지연 연결의 선언 초기값으로 시작한다. 이전 상태를 원하는 편집은 복원점과 기록 입력을 재생한다. |
| [카메라](../../../packages/engine/src/camera/index.ts) · [시퀀서](../../../packages/engine/src/sequence/index.ts) | 위치는 m, 각은 rad, 시간은 정수비다. 투영과 충돌 검사, 키·곡선·배치·사건 조회를 독립적으로 사용할 수 있다. | `presentation`은 마지막 수락 자세부터 평가한다. 120 Hz 이력이 필요한 재촬영은 `restoreRig`에 입력과 복원점을 전달한다. |
| [관측](../../../packages/engine/src/observation/index.ts) · [의존성](../../../packages/engine/src/observation/assets.ts) | 관측 가능한 역할과 닫힌 틱 범위를 검사한다. 에셋 참조는 소유 파일 기준으로 해석한다. 시야 수요, 구역 활성화, 장치 잔여 수명을 구별한다. | 애플리케이션이 권한을 발급하고 실제 바이트 로더와 사용 완료 통지를 연결한다. 세션은 선택한 지문과 영향 범위를 알린다. |
| [감독](../../../packages/engine/src/cinematic/director.ts) · [호스트](../../../packages/engine/src/cinematic/host.ts) | 공개 신호로 숏을 고르고 채널 소유권을 인계한다. 대사와 입·소품·시선은 같은 표본 위치를 쓴다. 투표와 응답 재조회는 행동의 최종 승인과 구분한다. | 실제 게임 효과는 호스트가 확정한다. 연결을 잃어 승인을 확인할 수 없으면 `uncertain`을 유지한다. |
| [표시](../../../packages/engine/src/cinematic/render.ts) → [렌더링 연결](../../../packages/rendering/src/integration/cinematic.ts) | 렌더러의 `historyStep`과 `openPresentation`을 재사용한다. 장면 갱신 대기 뒤 권한을 다시 검사하고 뷰별 실제 제출 번호를 돌려준다. | 원근 전용 효과는 직교 입력에서 `render.projection`으로 거절한다. 화면 혼합과 출력 파일에 들어갈 색은 선형광에서 합성한다. |
| [제작](../../../packages/cinematic-production/src/index.ts) · [파일](../../../packages/cinematic-production/src/node.ts) | 편집 명령의 기준 판과 승인 키를 검사한다. 한 프레임의 셔터 표본은 빛에만 합산하고 PCM과 보조 채널은 한 번 읽는다. 재개 시 완성된 영수증과 파일을 대조한다. | [편집기](../../../packages/editor/README.md#시네마틱-편집)와 [CLI](../../../packages/cli/README.md#시네마틱-편집과-파일-출력)는 같은 명령을 쓴다. CLI 출력의 입력은 24 fps `baked-linear`이다. 일반 3D 장면은 호스트가 출력 포트에 연결한다. |

### 원칙과 한계

헌법 5.1·15.1의 검토 단위는 시간표 없이 평가하는 리그, 카메라 없이 조회하는 구간과 발생, 게임 없이 읽는 관측, 확정 이전에 취소 가능한 요청이다. 한 리그를 바꾸기 위해 시간표 전체를 다시 쓰거나, 한 재생기에서 모든 관측 시계를 전진시켜야 하는 결합을 피했다. 상태를 바꾸는 지점은 세션 확정, 호스트 승인, 장치 제출·완료, 파일 발행이다. [7,800틱 게임 대조](../../../tests/cinematic/host.test.ts), [카메라 단독](../../../tests/cinematic/camera.test.ts), [조명·자막과 중첩](../../../tests/cinematic/sequence.test.ts), [깨진 파일과 복구](../../../tests/cinematic/production-files.test.ts)로 각각 확인한다.

시퀀스 값은 포트로 넘긴다. 표시 어댑터가 자동 적용하는 채널은 렌즈 각과 직교 높이다. 다른 조명·음향·애니메이션 트랙은 호스트가 연결한다. 분기는 이식 가능한 상태를 제공하는 월드에 한정한다. glTF는 평면 카메라 노드, WebVTT는 일반 텍스트 큐만 교환한다. 추적기 입력은 합성한 두 시계 기록으로 시험했으며 물리 장비 보정은 미확인이다. 에셋의 영향 계산과 상주 장부는 저장소 전체의 형상 변환기나 GPU 할당기를 교체하지 않는다.

### 독립 재생과 물체의 이전 위치

장치의 카메라 값만 같아도, 다른 시간의 물체 변환이 남으면 움직임 벡터가 잘못된다. 주 뷰의 1080번 제출을 보류하고 편집기에서 2591과 2592를 네 번 오가며 재현했다. 초판에서 두 API 모두 1081의 RGB8 성분 206개, 1344의 성분 21개가 달랐다. [WebGPU 초판](evidence/03/device-pair.txt) · [WebGL 2 초판](evidence/03/device-pair-gl.txt).

기존 렌더러는 같은 월드 ID의 물체 변환과 GPU 버퍼를 공유한다. [기록 장치 반례](../../../tests/cinematic/renderer.test.ts)에서 주 뷰의 이전 위치 2.700 대신 편집기 위치 6.482가 남았다. 표시 어댑터가 세션·세대·뷰·원래 월드 ID를 묶어 독립 재생의 월드 ID를 고정하도록 수정했다. 틱마다 바꾸지 않고 재시도할 때는 같은 객체를 사용한다. 동시에 재생해도 이전 위치가 2.700으로 유지됐다. 대가로 독립 시계 사이에 같은 메시의 월드 단위 GPU 버퍼 사본이 추가될 수 있다. 이 비용은 04의 상주·전송 측정에 포함한다.

초기 구현의 수정 후 [WebGPU](evidence/03/webgpu-baseline.json)와 [WebGL 2](evidence/03/webgl2-baseline.json), 재통합 뒤 [WebGPU](evidence/03-integrated/webgpu-play.json)와 [WebGL 2](evidence/03-integrated/webgl2-play.json)에서 각각 16개 경계의 위치·RGB8 지문이 모두 일치했다. 이 검사는 2,881개 표본의 제출을 확인하며 매 표본의 픽셀을 읽지는 않는다. 제출 응답에서 장치 세대가 바뀌거나 번호가 재사용되면 세션이 전진하지 않는다. 장치 교체 후에는 표시 세션도 다시 연다.

### 움직이는 표적에서 복귀하기

[기존 고정 레일](../../../tests/cinematic/fixture.ts)에서 2592번의 끝 위치만 맞추면 120 Hz 양쪽 표본의 속도 차가 0.204302 m/s, 각속도 차가 1.257188°/s였다. [파생 리그](../../../tests/cinematic/tracking.ts)는 `flight` 호출 하나만 바꾼다. `pathSpace: 'target'`은 각 점에 관측한 소켓 위치를 더한다. 좌표축은 월드 방향을 유지한다. `pathEase: 'smoothstep'`은 진행률을 `t²(3−2t)`로 매핑하므로 양 끝에서 레일 자체의 속도만 0이 된다. 기본값인 월드 좌표와 선형 진행률은 그대로 쓸 수 있다.

[회귀 시험](../../../tests/cinematic/continuity.test.ts)은 2112·2592·2880의 같은 시각을 양쪽 리그로 평가한다. 경계 양쪽의 간격을 각각 1/24, 1/60, 1/120초로 두고 이동과 회전 속도를 비교한다. [측정 기록](evidence/03-integrated/cinematic.txt)에서 파생 리그의 세 경계 모두 위치·회전 차가 0이었다. 2592에서 120 Hz 속도 차는 0.000130 m/s, 각속도 차는 0.000648°/s였다. 60 Hz 관측을 내림하는 실제 재생에서는 양쪽 모두 5틱이 되는 2590·2592·2594를 읽는다. 파일 중단·재개 시험의 입력은 고정 레일로 유지했다. 두 입력의 화면 지문을 서로 비교하지 않는다.

### 렌즈 변경과 파일 재개

[기록된 게임과 변환기](../../../tests/cinematic/retake-effects-fixture.ts)에서 소품 큐는 6481틱, 패널 접촉은 6482틱이다. 기록에서 누락된 배우 표본은 누락으로 유지했다. 기록된 접촉과 이동·탑승·작동 사건의 보존을 확인한 시험이며 물리 접촉을 새로 판정하지 않는다. [편집 시험](../../../tests/cinematic/retake-effects.test.ts)에서 렌즈 편집은 기존 glTF 형상을 재사용했다. 같은 경로, 같은 길이의 실제 정점 데이터를 바꾼 대조군은 `loadGltfResult`를 다시 호출했다.

- [CPU 기준](evidence/03-integrated/reference.txt)은 1392×600의 48장과 2784×1200의 2592번 한 장을 별도로 검사한다. 선형색·깊이·객체 ID와 PCM을 읽고 FFmpeg로 PNG를 푼다.
- [WebGPU 48장](evidence/03-integrated/webgpu-retake.json)과 [WebGL 2 48장](evidence/03-integrated/webgl2-retake.json)은 각 노출에서 네 번 장면을 평가했다. 24장을 보존하고 24장을 이어 썼다. 같은 편집을 처음부터 출력한 결과와 RGB 및 PCM이 일치했다. 공용 장치가 사용 중이면 페이지를 열기 전에 대기한다. `--api=webgpu` 또는 `--api=webgl2`로 해당 장치만 다시 검사할 수 있다.
- [실기 판독기](../../../tests/cinematic/retake.ts)는 새 브라우저 페이지에서 장치와 장면을 다시 열고 미완성 출력부터 재개한다. 자체 PNG 청크 판독과 zlib 해제로 모든 장의 RGB를 그때 장치가 전달한 바이트와 비교한다. 재개와 대조의 PNG·WAV를 비교하고 장별 두 채널의 PCM을 시각에서 계산한 교정 신호와 대조한다. 별도 OS 프로세스를 쓰기 도중 강제 종료하고 FFmpeg로 전 장을 여는 [시험](../../../tests/cinematic/production-files.test.ts)은 24×12에서 실행한다.

두 API 모두 1392×600 단일 표본으로 2592번 직전에 중단한 뒤 처음 2,592장을 재사용하고 288장을 추가했다. [WebGPU](evidence/03-integrated/webgpu-retake-full.json)와 [WebGL 2](evidence/03-integrated/webgl2-retake-full.json) 각각 무중단본의 PNG 2,880장과 바이트가 일치했다. RGB 성분 7,216,128,000개와 인접 장의 변화량 7,213,622,400개에서 차이가 없었다. 각 채널의 5,760,000개 표본도 일치했다. 각 API는 자기 무중단본과 비교했다. 서로 다른 API의 전체 영상이 같다는 결론은 내리지 않았다.

### 관측·피복과 부분 출력

[표시를 지연한 시험](../../../tests/cinematic/visibility.ts)은 목적지 메시 파일을 만들고 브라우저의 실제 요청에 응답한다. [WebGPU](evidence/03-integrated/webgpu-visibility.json)·[WebGL 2](evidence/03-integrated/webgl2-visibility.json)에서 폐기한 요청의 늦은 결과는 `cine.stale`이었다. 새 요청을 받은 뒤 두 뷰 모두 정밀 화면으로 돌아왔다. `meshFine`이 없는 5초 동안 게임 활성 구역은 동쪽 한 곳이었고 저장 호출은 없었다. 출력 위치에는 재개용 `job.sha256`만 남았다. 비공개 좌표가 −200과 +200인 두 경우의 공개 선택과 자원 요청은 46틱 동안 일치했다. 장치에서 읽은 두 숏도 각각 69,600바이트가 같았다.

[부분 출력 도구](../../../tests/cinematic/affected.ts)는 교정용 그림자·반사 입력에 G버퍼의 재질과 이력 텍스처를 연결한다. 직접 영향 48장과 이력 영향 72장만 다시 렌더했다. 나머지 2,760장을 이전 판에서 재사용한 결과는 [WebGPU](evidence/03-integrated/webgpu-affected.json)와 [WebGL 2](evidence/03-integrated/webgl2-affected.json)에서 독립 전체 출력의 지문과 일치했다. 116×50 RGB8 전 장의 해시와 영역별 표본을 파일에서 다시 열었다. 실제 장치에서 의존성의 전파·초기화 범위를 검사한 것으로, 물리 그림자나 간접광의 정확도는 이 결과로 판정할 수 없다.

[피복 장치 검사](../../../tests/cinematic/coverage.entry.ts)에서는 네 면을 가산 혼합으로 그려 픽셀별 그리기 횟수를 셌다. 양쪽 API 각각 10개 정상 상태에서 모든 면을 256픽셀씩 한 번만 그렸다. 별도 판독한 누락·중복·동시 오류 3건은 잘못된 면을 각각 256픽셀 단위로 찾았다. 두 독자의 완료를 모두 받기 전 768 B가 유지됐고, 완료 후 384 B가 남았다. [WebGPU 원자료](evidence/03-integrated/webgpu-coverage.raw.json) · [WebGL 2 원자료](evidence/03-integrated/webgl2-coverage.raw.json). 별도 128 B 상한 시험은 부모 32 B와 기존 48 B가 남은 상태에서 다음 64 B 요청을 거절하고, 마지막 사용이 끝난 후 96 B로 게시했다.

### 조작 인계와 음향

- [이동 레일 WebGPU](evidence/03-integrated/webgpu-play.json) · [WebGL 2](evidence/03-integrated/webgl2-play.json)에서 컷 1080은 `delta=0`, 복귀 2592와 인계 2880은 `cut=false`와 1/24초를 받았다. 1080~1082의 연속 재생과 그 구간에서 처음 연 뷰의 선형 채널 최대 차이는 0이었다. [양쪽 API 실기 기록](evidence/03-integrated/device-tracking.txt)에서 2592 양쪽의 속도 차는 0.001293 m/s 이내, 각속도 차 상한은 0.006422°/s였다. [WebGPU 경계 화면](evidence/03-integrated/webgpu-play.png)과 [WebGL 2 경계 화면](evidence/03-integrated/webgl2-play.png)은 행 우선 순서로 0·239·240·575, 576·1079·1080·1081, 1344·1800·2112·2591, 2592·2593·2879·2880을 배치했다.
- 브라우저가 수신한 W 키 81은 연출이 소유한다. 82 해제 뒤 새 입력 83으로 이동하고 B와 E로 탑승·작동했다. [게임 호스트](../../../tests/cinematic/device-host.ts)는 7201·7320·7500에 각각 확정했고 7800에는 이동·탑승·작동·보상이 각각 1이었다. 키를 받기 전까지의 게임 대조는 [별도 7,800틱 시험](../../../tests/cinematic/host.test.ts)이다. 장치 시험은 7200틱까지 진행한 호스트에 실제 입력을 보내 세 번의 수신 뒤 같은 뷰에서 화면이 바뀌는지 확인한다.
- [브라우저 내부 음향](evidence/03-integrated/avsync.json)은 48 kHz 스테레오 교정 펄스를 최종 무음 게인 앞에서 읽었다. `getOutputTimestamp` 추정과 캔버스 스트림 영상 수신 사이의 차이는 시작 15.15 ms, 입 16.37 ms, 접촉 15.68 ms, 끝 15.40 ms였다. 같은 음성은 두 화면과 재시도에서 한 번만 예약했다. [첫 검사](evidence/03/avsync-edge.txt)는 검은 배경과 맞닿은 경계의 RGB가 [88,126,126]으로 벗어났다. 시각은 계속 경계에서 읽고 색상은 패치 중앙 [78,128,128]에서 확인했다. 두 선형 화면의 합성 수식은 이 캡처와 별도로 장치 입력으로 대조했다. 물리 스피커와 실제 모니터는 측정하지 않았다.

**P4-B 실물 판정.** 기본 실행은 무음이다. 동시 기록 장비가 있는 환경에서만 `node --import tsx tests/cinematic/avsync.ts --emit-calibration`으로 화면과 교정용 클릭 네 개를 출력한다. 캔버스 왼쪽 아래 패치 중앙 (64,48)의 DC 광센서를 왼쪽, 마이크를 오른쪽에 연결해 같은 변환기의 48 kHz 스테레오 16비트 리틀엔디안 PCM으로 기록한다. 앞뒤로 각각 50 ms 이상 여백을 둔다. `node --import tsx scripts/cinematic/verify-avsync.ts capture.s16le <광센서임계값> <마이크임계값>`은 두 채널의 실제 검출 위치와 시차, 원본 지문을 반환한다. [판독기 시험](../../../tests/cinematic/avsync-physical.test.ts)은 합성 입력으로 ±2,000샘플을 포함하고 ±2,001샘플과 손상된 기록을 거절한다. 이 시험으로 물리 출력의 시차를 판정하지 않는다.

### 24 fps 구간 재생

[재생 도구](../../../tests/cinematic/playback.entry.ts)는 컷·가림 해제·복귀·인계 부근에서 각각 25개 표본을 1초 간격의 양 끝을 포함해 보낸다. [WebGPU](evidence/03-integrated/webgpu-playback.json)와 [WebGL 2](evidence/03-integrated/webgl2-playback.json)의 각 구간은 누락 없이 제출됐다. 가림 해제 교정에서는 1967에 붉은 판이 덮던 위치 중 1968~1970에 푸른 면이 드러나는 528픽셀을 이력이 없는 같은 시각의 참조와 대조했다. 두 API 모두 노출 적용 뒤 선형 휘도 절대차 p95는 0.001380·0.001617·0.002025 이내였다. 세 프레임의 개별 최댓값은 0.07358·0.08551·0.09725 이내였다. 허용치 0.02는 p95에 적용한다. [시간 기록](evidence/03-integrated/playback.txt)은 브라우저의 요청 시각이며 실제 패널 표시 시각은 아니다.

### 편집과 독립 파일 소비

[편집기에서 저장한 배치](evidence/03-integrated/editor-browser.txt)는 24 분할 뒤 +2 롤로 원본 구간 [26,48)을 만든다. CLI에서 +3 슬립을 적용한 [29,51)을 편집기로 열고 B의 배우만 교체했다. 12판에서 실행 취소 뒤 10판과 같은 배치가 남았다.

[파일 입력기](../../../tests/cinematic/sources.ts)는 별도 프로세스에서 `take7`과 `stage1`을 쓰고 다시 열어 지문을 검사한다. [WebGPU](evidence/03-integrated/webgpu-sources.json)·[WebGL 2](evidence/03-integrated/webgl2-sources.json) 각각 두 입력으로 2591~2593을 1·4표본 처리했다. 고정 표적과 세트, PCM은 유지되고 6480틱부터 바꾼 배우만 다르다. 장치의 `scene.resolved`를 30회 읽었고 음향은 12회 호출했다. 권한을 철회한 뒤 열기·읽기·출력은 모두 거절했고 호출 횟수는 그대로였다.

<a id="build"></a>

## 빌드와 검증

루트 잠금 파일에 엔진의 지문 계산 의존성을 포함했다. 에디터는 공통 TypeScript 경로를 사용한다. 제작 패키지 하위 설치나 이전 코어 산출물 없이 루트 의존성에서 시작한다.

```sh
npm ci --ignore-scripts
node_modules/.bin/tsc -p tsconfig.core.json
npm run build --prefix packages/cinematic-production
node_modules/.bin/tsc --noEmit -p tests/cinematic
node_modules/.bin/tsc --noEmit -p tests/cinematic/production.tsconfig.json
node_modules/.bin/tsc --noEmit -p packages/rendering
node_modules/.bin/tsc --noEmit -p packages/editor
node_modules/.bin/tsc --noEmit -p packages/cli
node_modules/.bin/vite build --config packages/editor/vite.config.ts
node packages/cli/build.mjs
node --import tsx tests/cinematic/discovery.ts
```

- [타입 검사](evidence/03-integrated/types.txt), [편집기 빌드](evidence/03-integrated/editor-build.txt), [CLI 묶음](evidence/03-integrated/cli-build.txt)을 검사했다. CLI의 제작 어댑터는 로컬 명령에서만 동적으로 읽힌다.
- [배포본](evidence/03-integrated/core-package.txt)은 `scripts/core-package.mjs`로 만들었다. 희소 체크아웃에 빠진 배포용 파일 5개는 같은 커밋에서 `examples/{check-world,cloud-light,compile,headless}.mjs`와 `examples/metrics/headless.mjs`만 임시 빌드 폴더에 준비했다. 다른 앱이나 예제를 실행하지 않았다. 일반 배포 환경에서는 코어를 빌드한 뒤 `npm_execpath="$(command -v npm)" node scripts/core-package.mjs`로 같은 파일을 만든다.
- [독립 소비자](evidence/03-integrated/consumer.txt)는 엔진 배포본만 먼저 설치해 TypeScript와 Node에서 실행하고 브라우저용으로 묶는다. 두 패키지 사용 설명서의 TypeScript 예시 세 개도 각 설치 단계에서 컴파일한다. 이어서 제작 패키지를 설치하고 [CLI 사용 시나리오](evidence/03-integrated/cli-consumer.txt)에서 선택 의존성이 없는 경우와 있는 경우를 대조한다. 외부 레지스트리에 게시하지 않았다.
- [공개 API 검사](evidence/03-integrated/discovery.txt)는 엔진 8개, 제작 2개, 에디터 1개, 렌더링 2개 경로를 추출해 [분류 목록](../declaration-api/public-api.json)과 대조한다. [기존 전체 색인](evidence/03/core.txt)은 희소 체크아웃에 가이드 예제가 없어 중단됐다. 루트 전체 타입 검사에도 생략한 예제의 누락 오류가 있다. 카메라 오류 주입 검사는 투영 종류에 따라 화각 또는 높이를 바꾸도록 수정했다. 전체 색인과 루트 검사를 통과로 집계하지 않는다.
- 시험 장면에서 영 길이 레일은 `cine.path`로 거절됐다. 양 끝점과 중간점이 다른 경로로 수정하고 컴파일에서 퇴화 레일을 거절한다. 되감기 때 이전 방문의 값을 읽은 문제와 중간 포트의 판 불일치도 [반례](../../../tests/cinematic/plan.test.ts)로 고정했다.

<a id="device"></a>

## 실기 재개 순서

렌더링의 전용 장치 잠금을 사용한다. 아래 명령은 하나씩 실행한다. 첫 실행에서 중복 톤 매핑 쓰기를 발견해 시험 장면의 추가 패스를 제거했다. [교정](evidence/03-integrated/calibration.txt)에서는 두 API 모두 [270,135], [540,180], [540,270], [270,90], [270,270] px가 나왔다. 벽 앞의 진동 배율은 양쪽 모두 0.5였다. 85 mm, 센서 높이 24 mm, f/2.8에서 초점 거리를 2·3·6 m로 바꿨다. 두 표적의 흐림 반경이 얇은 렌즈 식과 0.05 px 이내였고, 각 초점에서 해당 표적의 경계 선명도가 더 높았다. 원점을 옮긴 7개 관측에서 64×64 표적의 중심과 색상 태그를 확인했다. 장치에서 표적을 구별하는 이 시험은 G버퍼의 색상 채널을 사용한다. 전용 객체 번호 출력은 CPU 파일 시험에서만 확인했다.

```sh
node --import tsx --test tests/cinematic/calibration.gpu.ts
node --import tsx tests/cinematic/device.ts --full
node --import tsx tests/cinematic/playback.ts
node --import tsx tests/cinematic/retake.ts
node --import tsx tests/cinematic/retake.ts --full
node --import tsx tests/cinematic/sources.ts
node --import tsx tests/cinematic/visibility.ts
node --import tsx tests/cinematic/coverage.ts
node --import tsx tests/cinematic/affected.ts
node --import tsx tests/cinematic/avsync.ts --out=docs/features/cinematic-engine/evidence/03-integrated/avsync.json
```

[표시 도구](../../../tests/cinematic/device.entry.ts)는 232×100의 기능 시험에서 주 뷰와 탐색 뷰, 인계 채널, 지연 복구와 선형광 전환을 확인한다. [재촬영 도구](../../../tests/cinematic/retake.ts)는 1392×600에서 48장 4표본 또는 2,880장 1표본을 별도 실행한다. 로컬 장치 시험은 RGB 읽기와 교정용 PCM을 사용한다. 깊이·객체 번호와 PCM의 독립 수치 대조는 [CPU 기준 도구](../../../tests/cinematic/production-reference.ts)가 담당한다. 별도 프로세스를 강제 종료하는 시험과 브라우저 페이지를 다시 여는 시험은 복구 경계가 다르다.

[화면과 시간 허용치](contract-validation.ko.md#quality) 중 계측이 끝나지 않은 항목을 [진척표](progress.ko.md#implementation)에 남겼다. 구간 수, 시계, 길이, 등장물은 이 시험을 재현하는 데만 쓴다.
