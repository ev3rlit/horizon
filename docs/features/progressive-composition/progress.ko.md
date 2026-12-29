# Progressive Composition · 진행 기록

[기획](proposal.ko.md) · [전체 분석](analysis.ko.md) · [인수 시험](development.ko.md#cases) · [설계 피드백](feedback.ko.md) · [사용법](usage.ko.md) · [03 인수 기록](#implementation)

<a id="castella-limbs"></a>

## 2026-12-30 · 카스테라의 다리와 몸통

네 다리가 몸통 안으로 겹치던 부분을 걷어내고 [어깨와 엉덩이의 둘레](../../../examples/procedural-modeling/castella/limbs.ts)를 다리와 연결했다. `legs`부터 하나의 닫힌 피부가 되며 `neck`이 들어오면 목까지 이어진다. [기존 발걸음](../../../examples/procedural-modeling/castella/stride.ts)을 몸통 기준으로 옮겨 피부에 적용하고 배 가운데로 갈수록 다리의 영향을 줄인다. 목·몸통과 네 다리의 잔털 22,400가닥은 같은 피부에서 자란다.

**보행과 표면 검증.** `npm run test:progressive`의 [연결 시험](../../../tests/progressive-castella-limbs.test.ts)은 다리·목·마감 단계 각각의 미리보기와 완성 메시에서 닫힌 표면, 면 방향, 무늬 좌표를 검사한다. 보행 다섯 시점에서 정강이와 발굽을 기존 좌표와 대조해 오차가 0.01mm 이내임을 확인했다. [잔털 시험](../../../tests/progressive-castella-groom.test.ts)은 네 다리의 잔털 밀도와 발목 움직임을 따른 뿌리의 위치를 검사한다.

**관람 확인.** WebGPU에서 측면과 앞쪽 사선으로 각 여덟 시점을 확대해 확인했다. 사용자가 Live Canvas에서 보고 이 정도면 충분하다고 답해 해당 모양과 보행을 유지했다.

<a id="castella-coat"></a>

## 2026-12-29 · 카스테라의 잔털과 어깨

사용자가 첨부한 확대 화면에서 목 아래쪽의 둥근 경계가 가슴의 얼룩을 가로질렀다. 걸을 때 두 표면이 따로 움직여 목을 끼워 넣은 것처럼 보였다. 몸통과 목을 차례대로 조립할 수 있도록 원본 선언은 유지했다. 목까지 도착하면 [어깨 단면을 보간](../../../examples/procedural-modeling/castella/mantle.ts)해 엉덩이부터 목 끝까지 닫힌 표면 하나를 만든다. 어깨에서 목으로 올라갈수록 목 회전의 영향을 키운다. [얼룩](../../../examples/procedural-modeling/castella/coat.ts)은 움직이기 전 위치를 따르고 갈기는 목과 함께 휜다.

[몸과 얼굴, 다리](../../../examples/procedural-modeling/castella/down.ts)에 짧은 잔털 27,000가닥을 심었다. [두 귀에 3,200가닥, 두 뿔 끝에 2,400가닥](../../../examples/procedural-modeling/castella/fringe.ts)을 두 구간으로 휘어지게 만들었다. 귓바퀴 가장자리는 크림색, 귀 안쪽은 살구색, 뿔 끝은 밤색이다. 각 가닥은 피부의 움직임을 따르며 별도의 털 물리 계산은 없다.

기본 목 길이 565mm의 완성 메시에서 몸통과 목의 잔털 16,000가닥을 분류했다. 몸통에 고정된 10,125가닥과 목 위쪽의 2,643가닥은 같은 메시를 재사용하고, 어깨 주변 3,232가닥만 보행 자세에 맞춰 다시 휜다. 이는 변형하는 가닥 수의 비교다.

`npm run test:progressive`에서 [연결 시험](../../../tests/progressive-castella-mantle.test.ts)은 목 길이 345·565·765mm의 미리보기와 완성 메시가 하나로 닫히는지, 걸을 때 표면과 무늬가 유지되는지 확인한다. [귀와 뿔 시험](../../../tests/progressive-castella-fringe.test.ts)과 [잔털 시험](../../../tests/progressive-castella-groom.test.ts)은 털의 뿌리가 실제 피부에 닿는지 표본을 검사하고, 다리와 귀의 움직임을 따라가는지 확인한다.

**작동과 화면 검증 통과.** 머리와 다리까지 완성한 상태에서 [보행·대기 동작](../../../tests/live-runtime/castella-motion.mjs)과 [카메라·얼룩 편집·되돌리기](../../../tests/live-runtime/castella-camera.mjs)를 Apple M1 Max의 Chrome에서 WebGPU와 WebGL 2로 각각 확인했다. 여섯 조립 구간마다 미리보기의 표시 데이터를 검사했다. WebGPU에서 시각을 지정해 촬영한 8초 영상에서 걸을 때 목 아래의 둥근 경계가 사라지고 귓바퀴와 뿔의 외곽에 가는 털이 보였다. 사용자 관람 의견은 아직 기록하지 않았다.

<a id="castella-walk"></a>

## 2026-12-29 · 카스테라의 걸음

[기린 보행 연구](https://doi.org/10.1242/jeb.159277)에서 한 주기 중 발이 땅에 닿는 비율 70%, 같은 쪽 뒷발과 앞발의 착지 간격 14%, 한 주기에 두 번 움직이는 목을 참고했다. 카스테라의 한 주기 1.3초와 이동 거리 56cm는 캐릭터에 맞춘 연출값이다.

[네 다리](../../../examples/procedural-modeling/castella/stride.ts)는 `gait`로 발굽의 경로를 정하고 `solveRigidChain`으로 관절을 굽힌다. [관람 창의 보행](../../../examples/procedural-modeling/castella/walk.ts)은 바닥과 디딘 발을 같은 거리만큼 움직여 카스테라를 따라가는 시점을 만든다. 스페이스바로 걸음을 멈춰도 눈·귀·꼬리의 시간은 흐른다. 이 동작은 게임 월드의 위치를 바꾸지 않는다.

`npm run test:progressive`의 [보행 시험](../../../tests/progressive-castella-stride.test.ts)은 한 주기의 400개 시점에서 두 발 이상이 닿는지, 관절 사이 길이가 일정한지 확인한다. 미리보기와 완성 메시에서 디딘 발의 위치 오차는 1µm 이내였다. 100개 시점에서 각각 정지를 요청해 네 발이 닿은 뒤 정지하고 같은 자세에서 출발하는지 검사한다. [무늬 시험](../../../tests/progressive-castella-walk-coat.test.ts)은 다리가 굽혀질 때도 털 무늬가 원래 표면 좌표를 따르는지 확인한다.

**사용자 관찰과 원자료.** 사용자는 앞다리와 뒷다리가 함께 움직이는지 물었다. [슬로모션 22~31초](https://www.youtube.com/watch?v=Li0HaHnH7Mg&t=22s)와 [샌디에이고 동물원 새끼 기린 22~24초](https://www.youtube.com/watch?v=fxRckWZDla4&t=22s)에서 같은 쪽 뒷발이 앞발보다 먼저 움직이고, 두 발이 함께 떠 있다가 뒷발이 먼저 닿는 모습을 확인했다. 보행 순서 비교는 통과했다. 별도 첫 관람자 평가는 미실행이다.

**실사와 비교한 뒤 바꾼 점.** [연구의 그림 2와 4](https://rvc-repository.worktribe.com/preview/1384470/11864.pdf#page=10)에서는 앞발이 조금 더 오래 닿고 앞발을 디딘 직후 목이 가장 곧게 선다. 카스테라의 앞발과 뒷발은 처음에 모두 한 주기의 70%를 디뎠다. 지금은 앞발 72%, 뒷발 68%로 나눴다. 같은 쪽 두 발이 함께 떠 있는 시간은 0.208초에서 0.182초로 줄었고 착지 간격은 0.182초를 유지한다. 이 수치는 카스테라의 설정으로 계산했다.

**표현 검토 통과.** 같은 시각의 측면 영상을 절반 속도로 나란히 비교했다. 앞발은 공중에 있는 시간의 40% 지점에서 발목 높이가 최대가 되고 발끝을 펴며 착지한다. 뒷발은 54% 지점에서 가장 높다. 한 주기 2,000개 시점에서 어깨·앞다리 중간 관절·발굽이 이루는 각도는 접지 중 좌우 평균 약 149°에서 167°로 늘었다. 골반에 이어 어깨로 체중을 옮기고, 앞발이 닿은 뒤 목을 세우며 머리는 약 0.06초 늦게 작게 움직인다. 각도와 지연은 이 캐릭터의 연출값이다. 생후 2주 개체의 관절각과 접지 시간을 정량적으로 재현하는 시험은 미실행이다.

**수정 후 사용자 관람 통과.** 같은 Live Canvas 창에 세 가지 변경을 반영하고 이전 걸음과 비교한 영상을 제공했다. 사용자는 새 걸음에 “괜찮넹”이라고 답했다. 그대로 유지했다.

**합성과 작동 검증 통과.** [합성 시험](../../../tests/progressive-castella-motion.test.ts)에서 목 길이 345mm와 765mm를 비교했다. 같은 시각에 눈의 높이가 410mm 넘게 달라져도 발굽 위치와 눈 깜빡임이 유지됐다. Apple M1 Max의 Chrome에서 WebGPU와 WebGL 2 각각 [보행·정지·재개와 대기 동작](../../../tests/live-runtime/castella-motion.mjs), [카메라·모델 편집·복원](../../../tests/live-runtime/castella-camera.mjs)을 통과했다. WebGPU 측면 영상은 1280×720, 24fps로 시각을 지정해 촬영했다. 실시간 프레임 성능 비교는 미실행이다.

## 2026-12-29 · 카스테라의 대기 동작

사용자는 눈을 깜빡이고 귀와 꼬리를 움직이는 모습을 요청했다. [제스처 선언](../../../examples/procedural-modeling/castella/idle.ts)에서 `curve.hermite`와 `time.loop`로 동작별 리듬을 정한다. [눈꺼풀](../../../examples/procedural-modeling/castella/eyelids.ts)은 눈 주변의 곡면을 따라 닫히며 속눈썹이 내려온다. 귀는 두 축으로 움직이고 꼬리는 몸통 쪽에서 끝털까지 세 관절이 0초, 0.12초, 0.25초의 지연을 두고 반응한다. 동작의 길이와 각도는 이 캐릭터를 위한 연출값이다.

[관람 창](../../../packages/editor/src/live/canvas.ts)은 브라우저 시각을 [스튜디오](../../../examples/procedural-modeling/studio.ts)에 넘긴다. 자세는 기본 형상에서 매번 계산한다. 모델을 수정하면 새 형상에 연결하고 같은 시계를 이어 쓴다. 움직이는 부위만 새 메시를 받는다. 가만히 있는 동안 화면 누적이 끝나면 GPU 제출을 쉰다. 외부 편집 없이 눈을 깜빡이거나 귀를 움직여도 모델 원본과 되돌리기 이력은 유지된다.

첫 전신 촬영본에서 꼬리가 휠 때 밝은 줄이 표면을 지나가는 문제가 보였다. [꼬리 재질](../../../examples/procedural-modeling/castella/coat.ts)이 기본 자세의 좌표로 무늬를 계산하도록 바꿨다. [CPU 시험](../../../tests/progressive-castella-motion.test.ts)은 조절 범위 양 끝의 눈, 미리보기 단계의 귀, 꼬리 연결과 좌표 보존, 원본 메시 재사용을 검사한다.

`node --import tsx tests/live-runtime/castella-motion.mjs`는 [같은 시각의 렌더링](../../../tests/live-runtime/castella-motion.mjs)을 Chrome의 WebGPU와 WebGL 2에서 각각 검사한다. 1280×720 얼굴 근접 화면에서 0초, 0.563초, 1.24초, 1.58초의 귀와 눈 영역을 비교한다. 전신에서는 꼬리의 양방향 움직임을 확인하고 카메라 회전 후 목·눈·귀를 함께 편집하고 취소한다. 실제 첫 관람자의 동작 평가는 아직 없다.

**실행 결과.** Apple M1 Max에서 두 API 모두 동작 시험을 통과했다. 시작 화면과 비교해 녹색 채널이 32단계 넘게 바뀐 픽셀은 눈을 감았을 때 WebGPU 7,643개, WebGL 2 7,586개였고 다시 뜬 후에는 261개와 298개였다. 한쪽 귀의 측정 영역은 두 API 모두 1,827개가 바뀌었다. 10초 전신 영상은 WebGPU로 각 시각을 1/24초 간격으로 지정해 240장으로 만들었다. 이 영상의 재생률은 실시간 처리 속도를 측정한 값이 아니다.

## 2026-12-29 · 카스테라와 관람 카메라

**실제 관람과 수정.** 사용자는 아기 기린을 보면서 카메라를 직접 돌리고 싶다고 했고, 얼굴과 몸의 얼룩이 서로 다르며 귀만 따로 붙인 듯하다고 지적했다. 같은 Live Canvas 세션에서 [여섯 구간](usage.ko.md#castella)을 조립하는 중에 두 차례 함수를 교체했다. 마지막 갈기와 꼬리까지 받은 7판은 12그룹, 27배치로 다음 입력을 기다린다. [아기 기린 사진](https://www.jutarnji.hr/vaumijau/aktualno/novo-mladunce-zirafe-zooloski-vrt-rodenje-15632343)은 비례와 귀의 방향을 관찰하는 데 썼다. 기하와 재질은 Everlight 선언으로 작성했다.

**수정한 결과.** [몸과 머리](../../../examples/procedural-modeling/castella/coat.ts)가 같은 공간에서 얼룩 함수를 평가하고 귀 뿌리에도 같은 색을 쓴다. [귀](../../../examples/procedural-modeling/castella/design.ts)는 머리 안쪽에서 시작해 바깥으로 벌어지는 단면을 접었다. 안쪽의 분홍빛은 이 표면의 좌표를 따른다. 털은 고정 자세에서 짧은 결을 표현한 재질이다. 움직이는 털과 동물의 골격 애니메이션은 검증하지 않았다.

**재현.** `npm run test:progressive`의 [카스테라 시험](../../../tests/progressive-castella.test.ts)은 발굽 접지, 목과 머리의 관계, 귀와 눈의 독립적인 조절, 무늬 수정, 조립 이력과 패키지 복원을 검사한다. 실제 7판의 패키지도 `--open`으로 다른 서버에서 열었다. 원본 다이제스트와 조절값을 대조했고 새로 합성한 완성본과 메시·배치를 비교했다.

`node --import tsx tests/live-runtime/castella-camera.mjs`로 Chrome에서 WebGPU와 WebGL 2를 각각 검사한다. [카메라 시험](../../../tests/live-runtime/castella-camera.mjs)은 회전, 휠, Shift 드래그, 두 손가락 입력, 편집과 시점 유지, 기본 구도 복귀, 편집 취소를 확인한다. 같은 측면에서 얼룩 크기를 166에서 230 mm로 바꿔 볼과 몸통의 픽셀 변화와 발목의 유지를 비교했다. 매 프레임 휠 입력을 보내는 중에도 새 판이 표시됐다. 터치는 Chrome의 모의 입력을 사용했다. 제작에 참여하지 않은 별도 관람자의 첫인상과 수정 후 사용자의 만족도는 확인하지 않았다.

<a id="implementation"></a>

## 2026-12-29 · 03 Ultra 통합 구현

**P0~P5를 연결했다.** [설치 예제](../../../tests/fixtures/progressive-consumer.mts)에서 하나의 선언을 다시 읽어 실행하고, [두 CLI](../../../examples/procedural-modeling/motorcycle/commands.mts)와 독립 실행은 같은 EMBER 부품을 사용한다. 자동 시험과 실제 대화 기록은 아래에 구분했다. 기술 데모의 제작 비참여자 첫 관람과 저장소 전체 공개 API 대조에는 남은 항목이 있다.

**기준판**　로컬 `main`, HEAD `6518917731b632ec4e29db64cd9634a078f5e3ab` 위의 작업본. macOS, Node 24.18.0, Chrome 159.0.8154.113, Apple M1 Max. 기존 다른 피처의 변경은 유지했다. 소스 변경 전에 [분석](analysis.probe.mjs)과 [설계](design.probe.mjs) 대조 시험 14건을 재현했다. 기준 파일은 [23개 명령](../live-authoring/ember/commands.ko.md)과 [163,471바이트의 보관본](../live-authoring/ember/ember.model.package)이다. 04에서는 위 HEAD의 원래 작성기를 별도 작업본에서 사용한다.

### 구현과 인수 결과

| 구간 | 확인한 동작과 독립적인 대조 기준 |
| --- | --- |
| [PC01~03](../../../tests/progressive.test.ts) | `assembly → progressive → compileProgressive`로 기존 Operation 문서를 저장한다. 1·5·18·9·11묶음을 펼치면 같은 18키다. 필수 경계가 있으면 14→15→17→18이다. 중첩·누락·중복·순서 변경·시계 의존·도메인 충돌을 검사한다. |
| PC04~05 | 기존 `collection.reduce`를 매번 누적값에서 시작해 20, 역순 대조군 36을 얻었다. [이벤트 어댑터](../../../examples/procedural-modeling/motorcycle/events.ts)에서 한 턴의 두 이벤트도 두 번의 진행으로 구분했다. 열린 입력은 AB와 C를 각각 한 번만 처리한다. 미도착 함수는 기다리고, 잘못된 입력은 직전 후보를 보존한다. |
| PC06~07 | 서로 다른 실행·정지·재개·이미 수락한 키·동시에 들어온 직접 호출·준비 중 권한 상실·불확실한 쓰기를 대조했다. 발급자와 다른 바인딩이나 폐기한 준비 토큰은 쓸 수 없다. |
| [PC08·09](../../../tests/progressive-ember.test.ts) | 독립 실행에서 다섯 분할식 모두 18그룹·19위치·112배치다. 기본 경로의 배치는 30→52→75→90→112다. 5단계와 18그룹에서 시트 840, 전조등 865→815→865를 거친 저장본은 보관본과 바이트가 같았다. 전조등 높이만 바꾸면 전조등만 다시 만들며 탱크 메시를 유지한다. 함수 본문 교체는 구조 재검증을 거치며 안장 교체에서 18그룹을 재계산했다. |
| [PC08a~c](../../../tests/progressive-model.test.ts) | 시트와 마감은 별개다. 전조등, 핸들바 후보는 99·108배치이고 원본은 90개다. 모양 수정 한 건의 경우 판 1→2, 공개 한 번, 이력 두 건이다. 3~6에서 원형·차체·원형·수정본을 대조했다. 같은 ID의 정점 변화, 중간본 거절, 무변경·복수 수정, 첫 열기와 기존 문서의 이력 한도를 확인했다. |
| [PC10](../../../tests/live-runtime/progressive-transports.mjs) | HTTP·WebSocket·Unix socket·stdio의 실제 응답을 버리고 16개 조합에서 같은 요청을 대조했다. [세션 시험](../../../tests/live-runtime/progressive.test.ts)은 accepted, 상세 생략, 만료, 권한 회수, unknown, 중복 요청의 효과 횟수를 검사한다. |
| PC11 | 일반 위젯의 입력·정의 편집·원본 재열기를 비교했다. 10→40→60→10→60, 재열기 40이다. 한 번에 두 제안을 요구하면 제출 전에 거절한다. |
| [PC12](../../../tests/live-runtime/progressive-author.mjs) | 촬영 명령 23개를 각각 새 프로세스로 실행했다. 미리보기 중 내보낸 원본은 새 호스트에서 판 0, 90배치, 이력·진행 없음으로 열렸다. 별도 npm 소비자에서 배포용 tarball을 설치하고 타입 검사 뒤 일곱 주문의 누적값 16→31→38을 얻었다. |

### 화면과 외부 대화

- [실기 시험](../../../tests/live-runtime/progressive-view.mjs)에서 WebGPU·WebGL 2 모두 에디터의 시트 790→840→790, Canvas 90→99→108→112→90, 늦은 표시 응답·재접속·장치 교체·중단을 확인했다. [기존 모터사이클](../../../tests/live-runtime/motorcycle.mjs)의 WebGPU 계속 조립과 WebGL 2 기본 조립도 확인했다. 미리보기는 설계대로 저해상도 메시를 쓰며, 확정할 때 시트 홈과 모서리가 더 세밀해진다.
- [관람 모드](../../../tests/live-runtime/progressive-view-watch.mjs)에서 실제 WebGPU 창으로 29~42초 구간을 재생했다. 입력 시작은 29.710·31.972·34.286·36.581·38.882·41.181초였다. 최종 마감 뒤 사용자가 외부 대화에서 **“안장의 디테일”**을 요청했다. 같은 실행 1의 9번째 요청으로 안장 함수를 교체했다. 원본 판 5→6, 높이 840 mm 유지, 18그룹·113배치, 프레임 225의 표시 확인을 받았다. 판 5 화면은 15:45:23, 판 6 원본 저장은 15:48:16 KST다. 사용자가 메시지를 입력하기 시작한 시각은 측정하지 않았다.
- 다음 피드백은 가죽의 텍스처와 머티리얼이었다. [실밥과 테두리](../../../examples/procedural-modeling/motorcycle/upholstery.ts)를 쿠션과 같은 곡선에서 만들고 [절차적 재질](../../../examples/procedural-modeling/motorcycle/materials.ts)에서 색·거칠기·표면 기울기를 합성했다. [CPU 45 mm 패치 시험](../../../tests/progressive-material.test.ts)과 [실기 확대 시험](../../../tests/live-runtime/progressive-saddle.mjs)을 나눴다. 이 추가 실기는 별도 세션이다. 두 API의 최종 편집 가능 패키지는 234,812바이트로 서로 같았다. `artifacts/live-runtime/ember-saddle-{webgpu,webgl2}/`에 `original.png`, `saddle.png`, `bike.png`, `ember-saddle.model.package`를 남긴다.
- 사용자가 다른 부품에도 같은 작업을 요청했다. [13개 재질 선언](../../../examples/procedural-modeling/motorcycle/finishes.ts)을 추가하고 [부품 배정·표면 시험](../../../tests/progressive-finishes.test.ts)을 포함해 피처 집중 시험 47개를 통과했다. 공용 역할을 쓰는 전조등 반사판과 브레이크, 발판과 타이어를 따로 검사했다. CPU에서 확인한 항목은 타이어 홈, 주조와 연마 표면의 거칠기와 법선 차이, 전조등의 발광 차이, 디스크의 대칭성과 원경 필터링이다. 투명 코팅의 최종 외관은 렌더 화면에서 확인한다.
- [실기 부품 시험](../../../tests/live-runtime/progressive-finishes.mjs)에서 WebGPU와 WebGL 2 각각 별도 세션을 열었다. 같은 840 mm 안장·18그룹·113배치에서 [여덟 구도](usage.ko.md#finishes)를 1920×1080으로 캡처했다. 원본 해시가 유지됐고 마지막 화면 해제 시 남은 장치 핸들은 0개였다. Apple M1 Max와 Chrome 159.0.8154.113에서 [두 API의 같은 구도끼리 RGB 절대 차이](../../../tests/pixels.mjs)를 대조했다. 이번 측정에서 8비트 채널별 평균 차이가 가장 큰 화면은 측면(0.483)이었고 나머지 일곱 화면은 각각 0.020 미만이었다. 이를 다른 장치의 합격 기준으로 사용하지 않는다.
- **관람 한계**　사용자는 앞선 설계에 참여했다. 대화에서 확인된 개입을 제작에 참여하지 않은 사람의 첫 반응으로 세지 않았다. 별도 첫 관람자의 자유 응답은 미실행이다.

### EMBER 조명과 반사 재검사

사용자가 일부 부품의 광택과 색감 차이를 지적했다. [스튜디오](../../../examples/procedural-modeling/motorcycle/studio.ts)에 그림자가 있는 보조광 한 개를 추가하고 차폐 반경과 접촉 그림자 길이를 각각 75 mm, 72 mm로 조정했다. [도장과 줄무늬](../../../examples/procedural-modeling/motorcycle/finishes.ts)가 같은 투명 코팅을 쓰면서 부품별 재질은 14개가 됐다. 조명 설정은 EMBER에 한정했다.

앞서 저장한 `ember-finishes-webgpu/bike.png`와 `ember-studio-webgpu/bike.png`에서 같은 영역을 대조했다. 좌표는 1920×1080 화면 왼쪽 위를 원점으로 한 x, y, 폭, 높이다. 표시 밝기는 8비트 채널값에 0.2126R + 0.7152G + 0.0722B를 적용했다. 여러 설정을 함께 바꾼 결과이며 물리 광량을 측정한 값은 아니다.

| 측면 영역 | 관찰값 | 변경 전 | 변경 후 |
| --- | --- | ---: | ---: |
| 엔진 커버 (976, 684, 16, 40) | 평균 표시 밝기 | 25.87 | 38.35 |
| 배기관 굴곡 (1186, 581, 26, 43) | 평균 B − R | 22.31 | 5.36 |
| 냉각핀 (1004, 530, 100, 90) | 표시 밝기 평균 / 표준편차 | 42.20 / 30.85 | 53.77 / 31.17 |

- 같은 장치에서 WebGPU와 WebGL 2로 여덟 구도를 다시 촬영했다. 두 API의 RGB 평균 절대 차이는 측면 0.479, 나머지 구도는 각각 0.035 미만이었다. 마지막 화면을 해제한 뒤 두 API 모두 장치 핸들 0개였다.
- [전조등 시험](../../../tests/live-runtime/progressive-finishes.mjs)은 815→865 mm 편집 시 발광 링과 중앙 렌즈의 경계 여덟 곳이 함께 올라가는지 검사한다. 되돌린 뒤 원본 해시가 복원되고 경계는 모두 1픽셀 이내로 돌아왔다. 편집 전과 되돌린 후의 전체 화면은 양쪽 모두 RGB 평균 절대 차이 0.601, 99백분위 3으로, 같은 조건의 반복 렌더 기준 0.5를 넘었다. 처음 열었을 때와 같은 조건으로 다시 연 화면은 원본과 모든 RGB 값이 같았다. 편집 직후의 픽셀 일치는 보장하지 않는다.
- [반사 프로브](../../../packages/rendering/src/features/lighting/probes.ts)가 표면을 찾을 때 변환에 쓰는 인스턴스 버퍼를 재사용한다. [여섯 면의 바인딩 검사](../../../packages/rendering/tests/lighting.test.ts)를 추가했다. 기본 한도에서 WGSL·GLSL 기록 장치로 확인한 결과, 정지 중에는 보조광의 그림자를 재사용하고 높이 변경 시 다시 그렸다. 피처 시험 48개와 조명·그림자·반사 관련 시험 14개가 통과했다.

### 작성량과 적용 범위

[같은 Prettier 기준](cost.mjs)으로 촬영용 추가 파일은 68행에서 3행으로 줄었다. 공통 작성기의 그룹·분할 제어 22행과 모터사이클 연결부 3행도 모두 포함하면 **28행·1,548바이트**다. 전체 명령·조립 코드는 공통 작성기 216행, 선언 49행, 두 진입부 2+3행, 공유 설정 21행으로 합계 **291행**이다. 기존 두 경로의 합계는 282행이다. 열린 입력, 조회·제어, 대화 편집이 추가됐다. 변형 비용이 줄어도 전체 작성량이 줄었다고 해석할 수 없다. 시각 자산과 머티리얼, 독립 실행·이벤트 예제, 엔진 코드는 별도다. 성능 비교와 개선 후보 실험은 04에서 진행한다.

모델 구조 삽입과 함수 교체는 JSON 모듈만 지원한다. 위젯은 한 번에 제안 하나를 확정한다. 임의의 사용자 Operation은 직접 호출에서만 받고 Live는 등록된 다섯 분할식만 받는다. 장부가 있는 Live의 재요청 보장을 직접 호출이나 재시작 이후로 확장하지 않는다.

### 재현 명령과 남은 검증

```sh
npm run check
node_modules/.bin/tsc --noEmit -p packages/editor
npm run test:progressive:consumer
npm --prefix packages/cli run build
node --import tsx packages/cli/src/main.ts describe api assembly,progressive,compileProgressive,bindFold --module progressive
npm run test:progressive
npm run test:live:integration
npm run test:progressive:integration
npm run test:progressive:browser
npm run test:progressive:saddle
npm run test:progressive:finishes
node --import tsx --test packages/rendering/tests/lighting.test.ts packages/rendering/tests/far-surface-consumers.test.ts packages/rendering/tests/shadow-host.test.ts
node docs/features/progressive-composition/cost.mjs
LIVE_HEADED=1 node --import tsx tests/live-runtime/progressive-view.mjs webgpu --watch
```

```sh
node --import tsx --test --test-concurrency=3 tests/progressive*.test.ts tests/live-runtime/*.test.ts tests/model-project*.test.ts tests/operation*.test.ts tests/execution*.test.ts tests/composition-functional.test.ts docs/features/progressive-composition/{analysis,design}.probe.mjs
```

관련 회귀는 재질 시험 추가 전 353/353, 이후 피처 집중 시험은 42/42, 기존 Live 통합 16/16, 신규 전송·CLI 통합 4/4다. 범위가 겹쳐 합산하지 않는다. 최초 기존 Live 시험에서 오래된 빌드 CLI가 `live`를 인식하지 못해 CLI를 다시 빌드한 뒤 전부 통과했다. CLI API 인덱스는 네 함수와 실제 예제를 찾았다. 루트·에디터·작성기·설치 소비자 타입 검사를 통과했다.

`npm run check:public-api`는 저장소 전역에서 새 범위 밖의 미분류 413건으로 실패했다. 예를 들어 `everlight-engine/spatial`과 `@everlight/rendering/device`의 `DisplayTrace`가 있다. Progressive와 UI 작성기, 새 모델 공개 이름은 [목록](../declaration-api/public-api.json)에 분류했다. 다른 피처의 항목을 일괄 등록하지 않았다. 두 그래픽 경로에서 재질 적용 후에도 에디터와 Canvas 검사를 다시 통과했다. 새 관람자의 응답과 전역 검사 통과는 미확보다. 04의 개선 후보와 측정 시간은 사용하지 않았다.

<a id="design"></a>

## 2026-12-29 · 02 Max 전체 통합 설계 완료

[설계 계약](contract.ko.md) · [회차별 피드백](feedback.ko.md) · [인수 기준](development.ko.md#cases)

**02 완료**　[네 차례의 사용자 결정](feedback.ko.md)을 반영해 P0~P5의 계약, 실패 동작, PC01~PC12와 PC08a~c의 기대값, 04의 목표와 중단 조건을 정했다. 마지막 결정은 [A안](contract.ko.md#draft)이다. 미리보기 중 대화로 요청한 수정도 따로 되돌린다. 전조등을 한 번 고친 마감은 원본 한 번 공개, 이력 두 건이다.

**다음 작업**　[03 Ultra](prompt.ko.md#implementation)에서 P0의 기존 명령·원본·비교기와 비용 기준부터 고정하고 P5까지 통합한다. P3에서는 기존 문서의 이력 준비를 확장하고 P4에서는 한 번의 공개와 미리보기 확인을 따로 관찰한다. 03 구현, 04 측정과 05 최종 검증은 시작하지 않았다.

**재현 환경**　2026-12-29, 로컬 `main`, HEAD `6518917731b632ec4e29db64cd9634a078f5e3ab`, Node.js 24.18.0. 선행 작업이 있는 작업본에서 기존 엔진과 예제를 사용했다. 아래 검사는 설계 대조용이며 제품 코드 변경은 없다. 검사 파일도 작업본에 함께 있어야 한다.

```sh
node --import tsx --test docs/features/progressive-composition/analysis.probe.mjs docs/features/progressive-composition/design.probe.mjs
```

**결과**　01의 [기존 검사](analysis.probe.mjs) 9개와 02의 [새 비교](design.probe.mjs) 5개, 총 14개 성공. 실패·건너뜀 0개. 아래 다섯 항목은 기존 기능의 관찰값이다. 03에서 새 실행기와 도메인을 연결한 뒤 같은 입력을 새 API로 재검사한다.

<a id="author-types"></a>

### 작성 예시 타입 검사

TypeScript 7.0.2로 [작성 예시 두 블록](contract.ko.md#author)을 기존 Operation과 EMBER의 실제 `group`·부품 배열에 연결해 검사했다. 새 공개 모듈은 아직 없으므로 검사 파일의 `Recipe/Section/Part`는 설계의 저장형이고, 새 작성 함수는 아래 두 시그니처만 가정했다. `sections`와 `ids`는 기존 `inputs`·`flatMap`으로 작성했다.

```ts
declare function assembly<T extends Part>(
  sections: Record<string, readonly T[] | Recipe<T>>
): readonly Section<T>[]
declare function progressive<T extends Part>(
  source: readonly Section<T>[], expr: Declaration<string[][]>
): Recipe<T>
```

`partial(progressive, ember)`는 남은 매개변수 추론에서 `TS2345`가 났다. `partial(progressive<ModelPart>, ember)`로 다섯 결과를 `Recipe<ModelPart>[]`에 넣으면 통과했다. 예시 전용 임시 프로젝트에서 저장소의 `tsconfig.json`을 상속하고 `noEmit`, Node 타입과 `skipLibCheck`를 사용했다. 03의 실제 공개 모듈·배포물 검사와 별개다.

<a id="undo-run"></a>

### PC08a · 기존 문서에서 두 편집을 되돌리고 다시 하기

[검사](design.probe.mjs#L32)에서 차체를 열고 시트와 마감을 따로 확정했다. 두 번의 되돌리기와 다시 하기를 포함해 판 0~6의 그룹·배치·높이·이력 가능 여부를 비교했다. 한 번 되돌린 뒤 시트는 840 mm, 두 번째는 790 mm다. [설계의 표](contract.ko.md#undo)와 같다.

<a id="preview-run"></a>

### PC05와 PC08b · 모델 평가기로 미리보기 후보 비교

[검사](design.probe.mjs#L72)에서 시트가 840 mm인 같은 판 1을 바탕으로 네 독립 원본을 구성했다. 시작 시 없던 짐받이 한 개를 더한 결과는 91배치다. 별도로 전조등만, 핸들바까지, 마감 전체까지 넣었을 때 `preview=true`에서 각각 99·108·112배치였다. 각 평가 뒤 확정 원본은 90배치였고 패키지 바이트·판·이력은 그대로였다. 마지막에 기존 마감 경로를 한 번 확정한 뒤 되돌리면 시트 수정 직후의 패키지와 일치했다.

재직렬화한 임시 원본은 계산 비교에만 사용했다. 이 검사로 새 입력 수락·명시적 종료나 뷰포트의 표시를 검증할 수 없다.

### PC01과 PC02 · 네 가지 식의 저장 후 재사용

[검사](design.probe.mjs#L128)에서 길이 1~8의 순서 있는 키를 연속 단계로 나누는 255가지 경우를 만들었다. 단계 그대로, 전체에서 두 개씩, 각 단계에서 두 개씩, 한 번에 전체를 묶는 네 식에 대해 Operation 문서를 JSON으로 저장한 뒤 다시 컴파일했다. 총 1,020건에서 원래 계산과 묶음이 같고 펼친 키가 원본과 일치했다. 예를 들어 `[[A],[B,C]]`의 전역 두 개 묶음은 `[[A,B],[C]]`다. 이 결과는 닫힌 입력 비교다. 새 실행기의 열린 입력 처리는 별도로 시험한다.

<a id="bytes-run"></a>

### PC09 · 중간 완성본을 잘라내지 않고 기존 촬영본 재현

[검사](design.probe.mjs#L159)에서 18개 원래 그룹의 정의와 위치를 한 번에 하나씩 넣었다. 첫 다섯 그룹까지는 기존 들여쓰기를 유지하고 이후에는 압축한 항목을 추가했다. 5개 시점의 루트 원문이 기존 작성기와 같았다. 15번째 직후 시트 840, 마감 후 전조등 865, 되돌리기 815와 다시 하기를 거치면 112배치이고 [촬영 패키지](../live-authoring/ember/ember.model.package) 163,471바이트와 일치했다. 검증용 삽입 코드는 이 입력의 경로와 순서를 안다. 임의의 사용자 편집, 빈 배열·사전, 충돌과 상한은 03의 도메인 검사에서 다룬다.

<a id="draft-run"></a>

### PC08c · 전조등 함수의 원래 모양과 바뀐 모양

[검사](design.probe.mjs#L231)에서 [전조등](../../../examples/procedural-modeling/motorcycle/fixtures.ts#L17) 회전 단면의 한 점을 `[103,6] → [110,6]`으로 바꿨다. 기존 문서에서 마감 다음에 모양을 바꾸는 경우와 바뀐 마감을 한 번에 넣는 경우의 완성 패키지가 같았다. 두 방식 모두 112배치이고 변경된 전조등의 정점 좌표가 같았다. 한 번 되돌리면 각각 18그룹과 15그룹이었다. 시트는 양쪽 모두 840 mm였다.

기존 방식의 최종 판은 각각 3과 2다. **기존 두 번의 쓰기는 이력 기준이고 한 번의 쓰기는 최종 원본 기준이다.** [A안의 인수 조건](contract.ko.md#draft)은 판 1에서 판 2로 한 번만 올리면서, 첫 되돌리기에서 원래 전조등이 있는 18그룹, 두 번째에서 15그룹을 복원하는 것이다. 이후 다시 하기는 원래 모양 → 수정한 모양 순서다.

네 번째 결정 후 같은 검사를 확장했다. 기존 문서에서 원형 → 변경 → 원형이 되도록 두 편집을 따로 확정했다. 같은 원본을 한 번 더 제출하면 `unchanged`이고 판이 그대로였다. 되돌리기 세 번은 변경 → 원형 → 차체, 다시 하기 세 번은 차체에서 원형 → 변경 → 원형이었다. 매번 원본 바이트, 판 증가, 그룹·배치와 시트 840 mm를 확인했다. 실제로 여러 번 쓰는 이 비교는 03에서 한 번의 공개로 이력 전체를 설치했다는 근거가 아니다.

전조등 높이를 바꾼 기존 사례와 달리 함수 본문을 교체하면 [이전 함수 유지 조건](../../../packages/engine/src/modeling/project-plan.ts#L87)을 충족하지 않아 18그룹이 모두 다시 계산됐다. `lamp_grille` 메시 ID도 그대로여서 정점 배열을 직접 비교했다. 변경 비용과 결과의 정확성을 구분한다.

**미실행**　신규 API와 실제 진행 제어, Live 네 전송의 신규 요청, 에디터·독립 실행의 새 미리보기, WebGPU·WebGL 2 표시, 외부 채팅의 실시간 개입·첫 관람과 04 측정은 이후 단계다. 아래의 01 회귀 결과를 이번 설계에서 다시 수행한 것으로 세지 않는다.

## 2026-12-29 · 01 Ultra 완료

로컬 `main`, HEAD `6518917731b632ec4e29db64cd9634a078f5e3ab`. macOS arm64, Node.js 24.18.0. 기존 기획 파일은 추적 전 상태였고, 피처 목록·결정 이력·헌법과 다른 작업 영역에도 선행 변경이 있었다. 분석 대상 엔진 소스, Live 문서 소유자, 전송 클라이언트, 기존 예제와 시험은 변경하지 않았다. 새 자료는 분석 문서와 검증 전용 스크립트다. 이 기록을 HEAD만으로 재현하려면 추적 전 문서와 검사 파일도 함께 보존해야 한다.

| 범위 | 현재 판정과 근거 |
| --- | --- |
| 01 분석 | P0~P5의 구현 위치, 작성량, 실패 사례, PC01~PC12의 현재 지원과 공백을 [대조](analysis.ko.md#cases)했다. 공통 분할 계산과 원본별 확정을 분리해 검토할 근거를 확보했다. |
| 02 통합 설계 | 01 종료 당시 미착수. 현재 상태는 [02 진행 기록](#design)에 남긴다. |
| 03 통합 구현 | 미실행. 새 공개 API와 공통 진행 세션은 없다. 01의 검사와 03의 인수 시험을 구별한다. |
| 04 측정·개선 | 미실행. 후보 0개, 사용 시간 0분. 이번 순회 횟수와 작성량 조사는 성능 목표 통과 근거가 아니다. |
| 05 최종 교차 검증 | 미실행. 신규 패키지 독립 설치, 에디터·독립 실행, WebGPU·WebGL 2, 첫 관람과 실제 대화 개입은 검증하지 않았다. |

<a id="tests"></a>

## 실행한 검사

저장소 루트에서 기존 의존성을 사용했다. [기준 실험](baseline.ko.md) 안의 네 셸 블록을 모두 실행했다. 첫 세 블록은 분할, 모델 비교, 순수 계산이고 마지막 블록은 작성량과 기존 시험 73개다. 실험 세 건은 시험 수에 더하지 않았다.

| 묶음 | 통과 | 검증한 내용 |
| --- | ---: | --- |
| [기준 문서의 두 시험 명령](baseline.ko.md#cost) | 42 + 31 | 함수·문서·편집·세션, 목록 위치와 Execution 시계 |
| 아래 첫째 명령 | 92 | 레코드 계산·세션·시퀀스·모델 원본·월드 스케줄과 복원 |
| 둘째 명령 | 19 | 런타임 연산과 Live 함수 변경·내보내기 |
| 셋째 명령 | 9 | 네 전송 어댑터, 16가지 전송 쌍, 영수증 재조회와 중복 억제 |
| [넷째 명령](analysis.probe.mjs) | 9 | 이번 분석에서 확인한 동치와 반례. 현재 동작을 고정한 관찰용 검사 |

합계는 기존 193개와 분석용 9개로 **202개**다. 동일 파일의 재실행은 합산하지 않았다. 최종 실행에서 실패·건너뜀은 0개다. 최초 전송 실행은 샌드박스의 `listen EPERM 127.0.0.1`로 실패했다. 로컬 수신이 허용된 환경에서 같은 두 전송 파일을 재실행해 9개 모두 통과했다.

```sh
node --import tsx --test --test-concurrency=2 tests/composition-sequence.test.ts tests/composition-parts-language.test.ts tests/operation.test.ts tests/operation-sequences.test.ts tests/operation-execution.test.ts tests/operation-opening.test.ts tests/model-project-source.test.ts tests/model-project-document.test.ts tests/multi-world-execution-inputs.test.ts tests/multi-world-execution-scheduler.test.ts tests/multi-world-execution-restore.test.ts
node --import tsx --test --test-concurrency=2 tests/multi-world-declaration-operations.test.ts tests/live-runtime/functions.test.ts tests/live-runtime/export.test.ts
node --import tsx --test --test-concurrency=1 tests/live-runtime/game-transports.mjs tests/live-runtime/transports.mjs
node --import tsx --test docs/features/progressive-composition/analysis.probe.mjs
```

검사 02가 출력한 `scanned`는 계획별 순회 통계다. 검사 07의 배치 중 읽기 값은 관찰용으로만 출력한다. 배치 안의 읽기 시점을 동기화 계약으로 고정하지 않는다. 검사 09는 각각 새로 연 18개의 원본을 비교한다. 실행 중인 하나의 문서에 18번 추가하는 시험과 다르다.

<a id="cli"></a>

## CLI와 공개 경로의 재현

로컬 발행 색인 형식은 3, 해시 앞부분은 `41b482a2e49a`였다. 마지막 명령은 당시 `api.module`로 종료됐다. 현재 발행본이 바뀌면 `index.origin`, `index.path`, `index.hash`를 다시 확인한다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'Progressive Composition' --limit 3 --json
node --import tsx packages/cli/src/main.ts describe api compose,partial,curry,lambda,invoke --module composition --json
node --import tsx packages/cli/src/main.ts describe api collection.chunk,collection.flatMap,collection.reduce,compile,pipe --module operation --json
node --import tsx packages/cli/src/main.ts describe api compileExecution --module execution --json
node --import tsx packages/cli/src/main.ts describe api readModelProjectSync --module everlight-engine/authoring --json
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/operation#collection.chunk' --json
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/live --json
```

아래는 기존 `dist`에 쓰지 않고 동일한 코어와 색인을 임시 경로에서 확인하는 절차다. 새 색인 해시 앞부분은 `4a6c7953ee7b`였고 모듈 149개, 함수 3,441개가 등록됐다. `everlight-engine/live#openSession` 조회에 성공했다. 일반 Node에서 아래 다섯 진입점의 내보내기 수는 순서대로 8·14·23·1·95였다. 기존 의존성을 연결했으므로 독립 패키지 설치를 검증한 것은 아니다.

```sh
set -e
D=$(mktemp -d)
cp package.json "$D/"
ln -s "$PWD/node_modules" "$D/node_modules"
node_modules/.bin/tsc -p tsconfig.core.json --outDir "$D/dist/core"
node --import tsx packages/capability/src/main.ts --output "$D/dist/core/api.json"
node --import tsx packages/cli/src/main.ts describe api openSession --module everlight-engine/live --project "$D" --json
(
  cd "$D"
  node --input-type=module -e 'for (const name of ["live","authoring","operation","execution","modeling"]) {const v=await import("everlight-engine/"+name);console.log(name,Object.keys(v).length)}'
)
```

<a id="cost"></a>

## 보조 코드까지 포함한 작성량

[이전 비교 표](analysis.ko.md#model)와 같은 방식으로 현재 파일별 작성량을 확인한다. 공통 작성 함수는 엔진으로 옮겼으므로 현재 수치는 이전 측정값과 다를 수 있다. 같은 파일을 여러 변형이 참조해도 한 번만 센다. 새 작성 도구를 도입할 경우 작성자 전용 코드를 별도 공용 경로로 옮겨도 비교에 포함한다.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import { format, resolveConfig } from 'prettier'
for (const file of ['examples/procedural-modeling/author.mts',
 'examples/procedural-modeling/motorcycle/design.ts',
 'examples/procedural-modeling/motorcycle/wheels.ts',
 'examples/procedural-modeling/motorcycle/frame.ts',
 'examples/procedural-modeling/motorcycle/power.ts',
 'examples/procedural-modeling/motorcycle/body.ts',
 'examples/procedural-modeling/motorcycle/fixtures.ts',
 'packages/engine/src/modeling/parts.ts',
 'examples/procedural-modeling/motorcycle/author.mts',
                    'docs/features/live-authoring/ember/parts.mts']) {
  const code = await format(readFileSync(file, 'utf8'), { ...await resolveConfig(file), filepath: file })
  const lines = code.split('\n').filter(x => x.trim() && !x.trimStart().startsWith('//'))
  console.log(file, lines.length, Buffer.byteLength(lines.join('\n')))
}
JS
```
