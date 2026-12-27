# 01 Ultra · 게임과 시네마틱 엔진 전체 시스템 분석

2026-12-27 · [개발 계획](development.ko.md) · [시험별 진척과 재개](progress.ko.md) · [기존 검산](verification.ko.md) · [02 통합 계약](contract.ko.md)

> **01 당시의 기록.** 예제 변경 결정 이후 이 문서와 하위 분석의 명령·작품 링크는 보관용이다. 이전 작품을 열거나 실행하지 않는다. 재검증에는 [기술 시험 장면](test-scene.ko.md)과 [현재 검사 목록](contract-validation.ko.md#regression)을 쓴다.

**현재 Passage는 한 화면의 조작과 연출을 연결한다. 두 번째 화면을 붙이면 같은 시각·같은 월드 번호만으로는 같은 장면을 보장할 수 없다.** 45초 제출이 대기하는 동안 108초를 읽자 차체 위치가 바뀌었다. 월드 시험에서는 미리보기를 종료하자 본 게임의 저장이 충돌했다. 두 문제 모두 화면을 계산하는 쪽이 어떤 상태를 읽고 쓸 수 있는지 묻는다.

02에서 먼저 정할 것은 **한 요청의 관측 시각과 판, 뷰별 상태, 게임이 승인하는 효과의 경계**다. 이 경계에서 카메라 워킹, 에셋 준비, 숏 선택, 마커 처리와 출력 재개를 함께 설계할 수 있다. 01의 판정은 현행 동작과 한계의 재현까지다. [24개 인수 시험](progress.ko.md#matrix)은 통합 구현 뒤 판정한다.

| 근거 | 확인한 질문 | 다시 실행할 검사 |
| --- | --- | --- |
| [카메라와 가림](analysis-camera.ko.md) | 추적할 때 배우가 바뀌는가. 같은 순간의 컷과 탐색을 구별하는가. | [C2~C6](analysis-camera.probe.mjs) |
| [월드와 에셋](analysis-world.ko.md) | 관측이 저장을 일으키는가. 어떤 장면·판·사용권을 실제로 읽는가. | [W2~W7](analysis-world.probe.mjs) |
| [시퀀서와 승인](analysis-time.ko.md) | 어느 틱까지 읽을 수 있는가. 배치와 회차가 바뀌면 어떤 사건을 다시 내는가. | [T1~T5](analysis-time.probe.mjs) |
| [감독·편집·출력](analysis-direction.ko.md) | 응답을 잃은 선택, 분수 시각의 편집, 48장 인코딩이 어디까지 이어지는가. | [H1·E2·E3·O1·O2](analysis-direction.probe.mjs) |
| [실기 기록](#screen) | 실제 뷰가 무엇을 받아 제출했는가. 같은 자세가 같은 화면이 되는가. | [브라우저](analysis-browser.mjs) · [기록 재검사](analysis-readback.mjs) |

## 한 프레임이 만들어지는 순서

1. **입력과 원본**. [플레이어](../../../examples/passage/main.ts)가 장치를 열고 96초 미리보기를 그린다. `capture('relief') → fromRelief → film.survey`로 지면을 받아 주행 경로와 주차 위치를 정한다. [월드](../../../examples/passage/scene.ts)는 `passage` 판 1이며 일반 메시·텍스처·인스턴스 배열이 비어 있다. 실제 연기와 지형은 작품의 렌더 단계와 동적 입력까지 읽어야 나온다.
2. **시각과 의미**. 인트로 시각은 오디오 재생 위치에서, 플레이 시각은 입력과 경과 시간으로 진행한 배우에서 온다. [구간표](../../../examples/passage/sequence.ts)의 시작점은 0·25·40·45·55·65·85·108초다. 40~55초에는 차량 장착점을 사용한다. 85초 숏의 끝과 108초 숏의 시작은 눈·목표·화각이 이어진다. 120초 목표는 `follow(arrive(), …)`로 만든다.
3. **상태와 제약**. `production().lens`가 차체·의상·관절과 이동량을 준비하고 시간표·도보·주행 중 한 경로에서 렌즈를 얻는다. [C3~C5](analysis-camera.ko.md)는 이 읽기가 바꾸는 배우의 높이, 가림을 놓치는 위치, 비동기 갱신 중 공유되는 차체를 분리한다. 월드 판 1을 고정해도 이 값은 변한다.
4. **제출**. `drawAt → view.update({camera}) → view.render({time,delta,cut})`가 [호스트](../../../packages/rendering/src/host/view.ts)로 이어진다. 호스트는 현재 월드와 표면, 제출의 컷으로 이력 유효성을 판단한다. [실기](#screen)에서 다음 여섯 단계가 실행됐다. `sky → castShadow → traveller → expose → shutter → screen`.
5. **인계와 효과**. 자연 종료는 제출 뒤 `audio.ended`와 120초를 확인해 `explore`로 이동한다. 반면 `jump(120)`는 즉시 도보를 시작한다. 역할별 입력 반환 기록은 없다. 배우의 이동·탑승은 작품 상태에서 처리한다. 아래 가게 호스트의 구매나 구역 저장은 별도 시험에서 확인한 실제 효과다.
6. **출력**. 현행 플레이어의 끝은 화면이다. [작성기의 테이크·편집기 월드·CLI 녹화](analysis-direction.ko.md)는 서로 다른 입력을 받는다. CLI에서 제안 문서를 열어 2592번을 요구하면 `schema.invalid`로 쓰기 전에 멈춘다. 같은 관측을 고정해 인트로를 다른 카메라로 다시 촬영하는 연결은 아직 없다.

### 사용 경로마다 처음 모자라는 입력

| 요청 | 보존할 원본과 승인 주체 | 처음 드러난 경계 |
| --- | --- | --- |
| 직접 플레이 | 게임이 소유한 이동·좌석·구역과 실제 입력. 플레이어가 허용한 채널만 연출에 빌려 준다. | 한 화면은 작동한다. 짧은 탐색과 같은 길이의 재생을 구별할 의도가 `drawAt`에 없다. 도보 시점을 하나 더 읽는 것만으로 높이도 달라진다. |
| 두 명의 관전 | 호스트가 공개한 열과 시각만 읽고 카메라·이력은 각 화면이 소유한다. | `spectatorView`는 공개 필드를 전달한다. 일반 월드 뷰를 열면 같은 필드 제한을 자동으로 이어받지 않는다. 차체·숏 판단·에셋 수요에도 동일한 관측 제한이 필요하다. |
| 직접 탐색 | 편집 커서가 지정한 확정 기록을 읽는다. 게임 입력, 구역 저장과 마커 확정은 추가 0건이어야 한다. | 실행기의 진행 요청은 역행을 거절한다. 게임의 `jump`는 조작 모드를 바꾼다. 예측 분기는 외부 전달을 막지만 `openView`도 막는다. |
| 독립 재촬영 | 동결한 테이크·에셋과 세트, 렌즈 수정만 읽는다. 출력기가 검증한 파일만 게시한다. | 역할별 관측·소켓·재질 판을 함께 담아 편집기와 녹화기에 넘길 원본이 없다. 원래 월드를 읽는 녹화기는 종료 자세까지 포함할 수 있다. |

<a id="screen"></a>

## 두 그래픽 API에서 관찰한 화면과 제출

[관측 JSON](evidence/01/observations.json) · [실행 전 SHA-256 목록](evidence/01/inputs.json) · [원본 플레이어](../../../examples/passage/main.ts) · [측정 코드](analysis-browser.mjs)

2026-12-27 17:41 KST, 로컬 `main` `9d146ca712036434fd3c20b70cbc53c40b1c9403`. macOS 26.2 arm64, Node.js 24.18.0, Chrome 159.0.8154.113, 696×300. WAV, 셰이더, 소스, 경로 설정과 잠금 파일 등 900개 경로의 전후 해시 차이는 0개였다. 이 목록은 실행에 영향을 줄 수 있는 파일을 넓게 잡은 것으로, 실제 의존성 그래프나 소스 사본은 아니다.

**시각을 고정한 뷰**는 작품의 Vite 설정에 검사 전용 진입점을 하나 더 열고 실제 `production`·`RenderView`·장치를 사용했다. 각 요청에서 렌즈와 `render` 인수를 읽고, `device.idle()` 뒤 `inspect()`로 직전 대비 제출과 채택을 확인했다. API당 11회 모두 제출 +1, 채택 +1, 실행된 여섯 단계와 월드 판은 동일했다. 아래 번호는 96초 준비 뒤의 뷰 번호다. 24 fps의 납품 프레임 번호와 구별한다. 경계 직전은 1/60초 앞을 지정했다. 경계 사이에 건너뛴 구간까지 연속 재생했다고 볼 수 없다.

| 뷰 번호와 두 요청 | 의도와 자세 | 두 장치에 들어간 실제 신호 | 판정 |
| --- | --- | --- | --- |
| 1→2 · 44.983333…→45초 | 장착점 교체. 위치 차 4.421237 m, 화각 39°→53° | `cut=true, delta=0` | 컷과 일치 |
| 3→4 · 107.983333…→108초 | 이어지는 구도. 위치 차 0.000024 m, 화각 45° 유지 | `cut=true, delta=0` | 연속 의도와 불일치. P1-A의 첫 차이 |
| 5→6 · 107→108초 | 직접 탐색으로 같은 자세 도착 | `cut=true, delta=0` | 결과는 초기화다. 구간 변경과 큰 간격만으로도 같은 결과가 난다. |
| 6→7→8 · 108→108→108.1초 | 같은 시각 재제출 뒤 짧은 탐색 | `cut=false` 두 번, Δt 0·0.1초 | 마지막 호출은 의도 전달 불가 |
| 9→10→11 · 119.983333…→120초→첫 도보 120초 | 종료와 도보 화각 46°, 위치·회전 등 성분 차 최대 8.89×10⁻¹⁶ 미만 | 끝과 인계 모두 `cut=false` | 자세 유지. 입력 토큰 반환까지 입증하지는 않는다. |

| 45초 직전 | 45초 컷 |
| --- | --- |
| ![앞쪽 장착 구도](evidence/01/webgpu-before45.png) | ![뒤쪽 장착 구도](evidence/01/webgpu-cut45.png) |
| [WebGL 2 직전](evidence/01/webgl2-before45.png) | [WebGL 2 컷](evidence/01/webgl2-cut45.png) |

**컷 신호와 실제 픽셀을 따로 판정했다.** 각 API 안에서 108초 [연속 진입](evidence/01/webgpu-through108.png)·[탐색](evidence/01/webgpu-seek108.png)·[재제출](evidence/01/webgpu-repeat108.png)의 RGBA가 같았다. [인계 전](evidence/01/webgpu-end.png)·[후](evidence/01/webgpu-handoff.png)도 같았다. Passage의 [셔터](../../../examples/passage/shutter.wgsl)는 `cast.travel`을 읽는다. 차량 구간은 경로의 ±0.006초 위치 차, 그 밖에서는 차체 속도와 방향으로 계산한다. 현재 경로에는 일반 `temporalResolve` 호출이 없다. 이 결과만으로 잔상 결함이나 다른 누적 기법의 안전성을 판정할 수 없다.

[재검사](analysis-readback.mjs)는 PNG를 풀어 같은 시각의 **두 API 사이** 차이를 센다. 총 208,800픽셀, 채널 0~255, RGB 중 한 채널이라도 다르면 한 픽셀로 센다. 카메라 입력은 모두 같았다.

| 시각 | 다른 픽셀 수 | 최대 채널 차 | RGB 평균 절댓값 차 |
| --- | ---: | ---: | ---: |
| 45초 직전 | 2 | 1 | 0.000003 |
| 45초 | 9,339 | 83 | 0.384393 |
| 108초 | 10 | 1 | 0.000016 |
| 120초 도보 | 9 | 1 | 0.000016 |

45초의 차이가 가장 크다. 원인과 허용치는 미확정이다. 02에서는 차체 실루엣·그림자·노출·셔터의 중간 결과를 차례로 비교할 방법을 정해야 한다. 한 기기에서 서로 다른 API로 만든 화면이다.

**실제 조작**은 별도 탭에서 원본 플레이어를 `?width=696&time=119&api=webgpu` 또는 `webgl2`로 열었다. 재생 버튼 → 자연 종료 → W로 두 걸음 → R로 위치 초기화 → E → `foot → approach → mount → ride` → W로 가속했다. 첫 도보를 읽은 시각은 각각 120.0333초와 120.0500초, 위치는 둘 다 `[0,8,0]`이었다. 두 장치 경로에서 읽은 속도는 약 4.034 m/s였다. [WebGPU 주행](evidence/01/webgpu-ride.png)과 [WebGL 2 주행](evidence/01/webgl2-ride.png)은 조작 시각이 달라 픽셀 비교에서 뺐다.

### 장치 계측

| API | 실제 장치와 계측 기능 | [GPU 시간](../../../packages/rendering/src/device/shared/timing.ts) |
| --- | --- | --- |
| WebGPU | Apple Metal 3, `isFallbackAdapter=false`, `timestamp-query` | 12건, 3.408~9.699 ms |
| WebGL 2 | ANGLE Metal Apple M1 Max, `EXT_disjoint_timer_query_webgl2` | 12건, 1.786~14.586 ms |

각 `onTiming`에서 읽은 장치 프레임은 1과 3~13이다. 준비 화면과 별도 지면 읽기를 거치므로 뷰 번호를 장치 번호로 쓰지 않는다. 요청마다 완료를 기다리고 일부 화면을 저장했다. 준비 화면을 포함한 단일 기기의 표본 범위이며 처리량·연속 재생 성능·입력 지연·장치별 예산은 여기서 산출하지 않는다.

## 2592번을 세 가지 방식으로 요청하면

24 fps의 2592번은 108초, 60 Hz에서 6480틱, 48 kHz에서 5,184,000번 경계다. [T1~T3](analysis-time.ko.md)의 60 Hz는 비교 입력이다. 실제 작품의 오디오 시간이나 [H1](analysis-direction.ko.md)의 120 Hz 시험을 이 시계로 바꿔 해석하지 않는다.

| 2592번의 용도 | 읽어야 할 상태 | 일어나도 되는 효과 | 현재 확인한 범위 |
| --- | --- | --- | --- |
| 재생 중 통과 | 확정된 관측, 85초부터 이어 온 뷰 이력, 다음 숏의 준비 상태 | 진행 방향과 구간에 맞는 사건 **후보**를 낸다. 게임은 승인한 행동만 확정한다. | 실기에서 구간 6→7, 자세 연속, 신호 초기화. 같은 요청의 재시도와 새 명령의 차이는 별도 호스트에서 재현했다. |
| 커서로 지정 | 허용된 기록의 같은 시각과 판, 복원된 리그, 새 미리보기 이력 | 화면만 바꾼다. 승인·저장·원래 카메라 이동은 0건이어야 한다. | 직접 지정한 자세는 같았다. 분기에는 뷰 제약, 쓰기 세션에는 저장 충돌이 있다. 짧은 탐색은 일반 재생과 구별되지 않는다. |
| 2591번을 쓴 뒤 재시작 | 저장된 원본·테이크·에셋 판과 마지막 완전한 영상·오디오 경계, 셔터와 누적 예열 | 아직 쓰지 않은 표본만 확정한다. 같은 파일 조각의 재요청과 게임 행동을 구별한다. | 합성 영상 48장까지 확인했다. 작업 일지 복구, 실제 장면의 예열과 음성 이어 쓰기는 미검증이다. |

**2593번이 시간 경계의 반례다.** 108,041,667 µs에 6482틱까지만 확정됐다면 현재 값을 유지하거나 부족을 알려야 한다. 기록에 6483틱까지 있으면 연속량은 보간할 수 있다. 호스트가 실제보다 늦은 상한을 보내자 실행기는 요청보다 8,333 µs 뒤의 관측을 읽었다. 연속값 보간과 사건의 확정 범위를 독립적으로 검사할 이유다.

## P0~P5에서 이어 쓸 기능과 02의 선택

공개 이름은 패키지가 선언한 진입점을 뜻한다. 실제 경로가 소스·로컬 빌드·작품 내부 중 무엇인지는 각 분석에 따로 표시했다. 아래 대안은 02에서 비교할 대상이다.

| 페이즈 | 이미 동작하는 구성과 최소 반례 | 비교할 대안과 결정 근거 |
| --- | --- | --- |
| [P0 공통 원본](development.ko.md#p0) | `everlight-engine/execution`의 `compileExecution → open → advance → prepare → commit`이 요청 판과 재시도를 검사한다. W1은 구역만 JSON·YAML로 왕복한다. C2의 1°는 1 rad로 통과하고 W2의 미리보기는 저장 권한을 받는다. | 작품별 호출, 하나의 재생기, 역할과 단위를 검사한 계획에 실행별 포트를 연결하는 안을 비교한다. 같은 원본의 두 세션에서 한쪽의 폐기·거절이 다른 쪽의 상태나 외부 효과를 바꾸는지로 판단한다. |
| [P1 첫 통합](development.ko.md#p1) | `@everlight/rendering/host`의 `createRenderer → view → update → render → inspect`가 작동한다. `production`과 `drawAt`은 작품 함수다. 45초 입력 오염(C5), 108초 초기화(D1), 짧은 탐색 누락(C6)이 서로 다른 문제다. | 작품이 모든 요청을 직렬화하는 안, 뷰마다 제작 상태를 복제하는 안, 요청마다 관측과 입력만 고정하고 장치 자원을 공유하는 안을 비교한다. 108초 네 번 왕복과 48장 재촬영에서 상대 화면과 배우의 상태를 지켜야 한다. |
| [P2 리그·시간](development.ko.md#p2) | `compileProjection`·`cameraAt`, `everlight-engine/time`의 `time.resample`, `@everlight/motion`의 `clip.sample/event`, `openMotion`을 재사용할 수 있다. C4는 가는 능선을 놓치고 T4의 두 배치에서 대기 중인 `grip` 이름이 충돌한다. | 점 표본과 근평면을 포함한 공간 검사를 비교한다. 절대 시간 조회와 상태 복원, 원본 마커 이름과 배치·회차·방향별 발생 식별을 별개로 정한다. 시간표 없는 조작과 카메라 없는 조명·자막에도 같은 조합이 성립해야 한다. |
| [P3 월드·에셋](development.ko.md#p3) | `everlight-engine/streaming`의 `compileStreaming → select/focus`, `everlight-engine/worlds`의 `compileWorlds → snapshot/fork`, 렌더 호스트의 `loadGltfResult`가 있다. W3의 분기는 뷰를 거부한다. W7은 빈 장면에도 다른 장면의 36 B 버퍼를 요구한다. | 현재 월드의 허용 관측, 확정 기록, 분기와 독립 세트에 어떤 읽기를 허용할지 정한다. 파일 단위 로드와 장면별 의존성, 이름 공유와 판·장치별 사용권을 비교한다. 선택과 활성화, 화면 교체와 안전한 회수를 각각 따로 측정한다. |
| [P4 감독·호스트](development.ko.md#p4) | `everlight-engine/hosting`의 `compileHosting → watch/poll → spectatorView.accept`와 `reconnect → lookup`이 있다. H1에서 원 순번 조회는 추가 효과 0건, 새 순번 재전송은 재고 8→6→4다. 모션의 수신 확인도 게임 승인과 독립이다. | 편집표가 입력을 직접 소유하는 안과 채널별 소유자를 기록하는 안을 비교한다. 감독의 후보 선택과 자원 요청 전에 공개 관측을 제한할 지점, 재접속·이력 만료 때 승인 결과를 조회할 주체를 정한다. |
| [P5 제작·출력](development.ko.md#p5) | `@everlight/motion-authoring`의 `take.revision → trim → undo`와 `animation.preview/capture`, `@everlight/cli/capture`의 `withCapture`를 시험했다. 편집기 내부 `planWorld`에서 108+1/60초는 108초로 합쳐지고 이전 판의 충돌도 `schema.invalid`로 가려진다. | 월드 키에 즉시 맞추는 안과 원본 시각·배치를 보존하고 출력에서 투영하는 안을 비교한다. 통파일 재실행과 검증된 조각 단위 재개, 필수 채널 누락과 변환 손실의 처리 기준을 정한다. |

**기본 연산을 추가하기 전의 근거**. [설계 헌법](../../../rules/constitution/README.md) 5.1·15.1에 따라 우선 기존 합성을 시도할 수 있다. W5~W7의 수요 합산은 판과 장치를 먼저 분리하면 기존 `collection.groupBy`로 중복을 묶을 수 있다. 24000/1001 fps도 `frequency(24000, seconds(1001))`로 나타낼 수 있다. 별도 범용 재생기나 시계 연산을 추가할 근거는 아직 없다. 반면 C6에서는 두 요청의 수치 입력 자체가 같고 T4에서는 두 배치의 사건이 같아진다. 02에서는 기존 입력에 전환 의도와 배치 식별을 보존해 각각 카메라·누적 이력, 자막·행동 후보에서 재사용할 수 있는지 먼저 시험한다.

## 재현과 판정 범위

[기준 판과 실행별 결과](progress.ko.md#baseline)를 먼저 확인한다. 저장소 루트, 의존성과 로컬 빌드가 있는 환경에서 실행한다. CLI로 가이드·API·예제를 찾고 [루트 내보내기](../../../package.json)와 각 패키지·소스를 대조했다.

```sh
node --import tsx packages/cli/src/main.ts find guide 카메라 --limit 4
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get example
node --import tsx packages/cli/src/main.ts describe api compileProjection,historyStep,splitPosition,cameraValues
node --import tsx packages/cli/src/main.ts describe api cameraAt,surveyCamera,FlyCamera,validateCamera
node --import tsx packages/cli/src/main.ts describe example passage --json --read-only | node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/features#temporalResolve'
```

CLI의 Passage 진입점은 `scene.ts`였다. 두 변형 `wgsl-compute`·`glsl-raster`의 계획 검사 표시는 `unverified`였다. 예제 색인과 브라우저 실행 기록을 별도로 보관한다. 이 체크아웃의 일반 Node에서 `@everlight/scene`·`@everlight/rendering/host`를 직접 가져오면 `ERR_MODULE_NOT_FOUND`였다. [작품 별칭](../../../examples/rendering/tsconfig.joint.json)과 로컬 빌드가 있는 환경의 결과를 외부 설치로 확대하지 않는다.

[기존 네 명령](verification.ko.md)으로 검산·회귀·실행 시계·문서 검사를 먼저 실행했다. 추가 검산과 실제 화면은 아래와 같다. 월드·시간·연출별 회귀 명령은 위 상세 문서에 있다.

```sh
npm --prefix examples/passage run check
npm --prefix examples/passage test
node --import tsx --test --test-reporter=spec --test-concurrency=2 docs/features/cinematic-engine/analysis-*.probe.mjs docs/features/cinematic-engine/proposal.probe.mjs
node docs/features/cinematic-engine/analysis-readback.mjs
node --import tsx docs/features/cinematic-engine/analysis-browser.mjs
```

마지막 명령은 Chrome, Playwright, 로컬 Vite와 GPU 잠금이 필요하다. `artifacts/cinematic-engine-01/` 아래 새 실행 폴더를 만들고 경로를 출력한다. `node docs/features/cinematic-engine/analysis-readback.mjs <새 실행 폴더> --check-inputs`로 해당 기록과 현재 파일 해시를 대조한다. 인수 없이 실행하면 보관한 01 기록만 검사한다. 스크립트는 108초의 **현행 차이**도 확인하므로 03에서 의도대로 고친 결과는 별도 인수 조건으로 판정한다.

- **명시적 미지원 또는 거절**. 직교 입력을 그대로 받는 현행 호스트 카메라, 외부 처리기를 포함한 이식 불가 월드의 복원, 격리 분기에서 뷰 열기, 제안서 원본의 직접 녹화가 해당한다.
- **실행 실패 또는 무효**. 루트에서 일부 패키지 이름을 직접 불러오지 못했다. 작업 중 입력이 바뀐 실행은 [진척 기록](progress.ko.md#baseline)에 분리했다. 장치의 미지원으로 집계하지 않았다.
- **관측 불가·미실행**. 호스트 내부 이력의 모든 픽셀, 실제 모니터 표시 시점, 장치 메모리 회수 완료와 오디오 장치의 동기는 읽지 않았다. 두 뷰 동시 실기, 전체 120초 연속 재생, 네트워크 단절·장치 손실, 독립 프로세스의 실제 작품 출력과 재개, 외부 형식 왕복도 남아 있다.
