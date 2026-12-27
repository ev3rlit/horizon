# 에디터 예제 월드 03 Ultra 구현과 검증

[기획서](demo-world.ko.md) · [열기와 조작](../../../examples/motion-deformation/README.md) · [매니페스트](../../../examples/motion-deformation/everlight.project.json) · [검증 코드](../../../examples/motion-deformation/tests/device.mjs)

저장소 루트에서 `npm --prefix examples/motion-deformation run dev`를 실행한다. **플레이 시작 → 01 → 한 번 밀기**를 시도하고 다시 시도에서 보조판을 제거해 비교한다. 07부터 만져도 된다. 소리는 넣지 않았다.

## 어디서 무엇을 실행하는가

[월드 문서](../../../examples/motion-deformation/worlds/hall.world.yaml)는 각 배치의 초기값, 카메라와 환경을 가진다. [게임 선언](../../../examples/motion-deformation/game/hall.runtime.json)은 씬 원형과 배치 위치, 시작점, 추가 부품을 놓을 자리를 가진다. 프로젝트에는 임의의 코드를 실행할 권한이 없다. [프로젝트 호스트](../../../packages/editor/src/host/projects.ts)가 검증한 두 파일을 읽고 [등록된 표시 코드](../../../packages/editor/src/host/presentation.ts)가 시작 월드와 대조한다. 프로젝트 폴더를 다른 기기로 옮기려면 이 어댑터를 포함한 에디터가 필요하다.

[Hall](../../../examples/motion-deformation/src/hall.ts)은 `scene.define`, `scene.place`, `world.define`, `world.instance`, `runtime.define`을 합성한다. 에디터 실행 시각에 맞춰 60 Hz에서 각 배치의 입력을 처리한다. 편집 데이터와 실행 기준을 분리하고 기존 편집 명령으로 적용·취소·저장한다. 에디터의 타임라인은 실행 수명과 시간을 관리하고 장치 계산은 게임 월드 하나에서만 한다. [뷰포트](../../../examples/motion-deformation/src/viewport.ts)는 Everlight 3D 씬의 배치를 읽고 Three.js WebGPURenderer의 WebGPU 또는 WebGL 2 백엔드로 생성 표면을 그린다. 이 결과로 엔진의 별도 GPU 정점 스키닝 경로나 성능 실험의 판정을 바꾸지 않는다.

## 페이즈별 재현

| 단계 | 구현과 독립적인 확인 |
| --- | --- |
| P0 | [폴더와 편집 수명](../../../examples/motion-deformation/tests/project.test.mjs)에서 명시한 폴더의 우선순위, 실행 기준과 최신 적용, 정지·저장·재개방을 확인한다. [월드 검사](../../../examples/motion-deformation/tests/hall.test.ts)에서 누락 파일, 잘못된 초깃값과 중복 배치를 거절한다. |
| P1 | [발판 검사](../../../examples/motion-deformation/tests/creature.test.ts)에서 20 cm 이동의 판 기준 오차, 체중 이동과 해제·재지지·후퇴, 보조판 제거와 거리 초과를 분리한다. 앞판을 0.7 m 옮긴 뒤 41틱 기록을 원래 조건에서 재현한다. |
| P2 | [집게·소매·압력 검사](../../../examples/motion-deformation/tests/arm.test.ts)에서 벽 +30 cm와 두 팔 길이, 반대쪽 패드 접촉, IK/FK, 같은 삼각형의 원본점과 90° 반경비 √0.5와 1, 0° 복원, 패드와 근육·연조직의 독립성을 확인한다. |
| P3 | [힘 검사](../../../examples/motion-deformation/tests/force.test.ts)에서 2 m 자유낙하의 해석값, 무중력, 반동·고정핀·풍압을 비교한다. 06은 2·4·6·8발 보행과 비율 변경, 삭제된 역할, 원형 보존을 검사한다. |
| P4 | [조립 검사](../../../examples/motion-deformation/tests/assembly.test.ts)와 월드 검사에서 운반대·반동 뒤 잡기·소매, 꼬리 없는 몸의 잘못된 연결, 공의 단일 소유와 속도 보존을 확인한다. 같은 조립품을 두 번째 월드에 단독 배치하고 같은 입력의 출력과 비교한다. 새 배치를 실제 파일에 저장한 뒤 다시 읽는다. |
| P5 | [에디터 검사](../../../examples/motion-deformation/tests/device.mjs)는 격리한 프로필과 임시 프로젝트를 사용한다. 양방향 통로 이동, 모든 장치, 한 틱, 입력 재생, 복제·원본 수정과 재개방을 같은 창에서 검사한다. [측정 검사](../../../examples/motion-deformation/tests/measure.test.ts)는 버퍼 부분 쓰기와 관찰 해제를 확인한다. |

## 실행 결과

Node.js 24.18.0에서 예제 CPU 시험 51건, 에디터 기본 시험 133건과 프로젝트 시험 66건, 기획서가 지정한 기존 월드·모션 시험 98건이 통과했다. 프로젝트 시험은 동시 실행 중 CLI 시간 초과 1건이 있어 단독 재현 후 전체를 한 파일씩 다시 실행했다. CLI 프로젝트 검증, 예제와 에디터 타입 검사, 에디터 배포 빌드를 통과했다.

```sh
npm --prefix examples/motion-deformation test
npm --prefix examples/motion-deformation run check
npm --prefix packages/editor test
node --import tsx --test --test-concurrency=1 packages/editor/tests/project/*.test.mjs
node --import tsx packages/cli/src/main.ts validate project -f everlight.project.json --project examples/motion-deformation --read-only
node_modules/.bin/tsc --noEmit -p packages/editor/tsconfig.json
node_modules/.bin/vite build --config packages/editor/vite.config.ts
```

### 실기

2026-12-27 Apple M1 Max, AC 전원에서 공용 잠금을 사용했다. 각 API에서 Chrome 159.0.8154.113으로 Field·하늘·셀 수치와 낮 장면 5개 조건을 먼저 실행했다. 이후 별도 프로필의 Electron에서 실제 에디터를 열었다. 프로젝트를 복사한 임시 폴더에서만 저장을 시험했다. 두 실행 모두 자동 소프트웨어 대체가 없었고 콘솔 오류와 경고는 0건이었다.

| 최종 에디터 실행 | WebGPU | WebGL 2 |
| --- | ---: | ---: |
| 플레이 상태에서 표시한 프레임 | 4,772 | 4,670 |
| CPU 틱 수 | 2,916 | 2,873 |
| CPU 한 틱 p95 | 4.1 ms | 4.1 ms |
| 렌더 호출 p95 | 3.9 ms | 3.9 ms |
| 표시 간격 p95 | 17.6 ms | 17.6 ms |
| 기록한 버퍼 쓰기 합계 | 604,972,912 B | 596,942,852 B |
| 에디터 질의 관측 수 | 279 | 310 |
| 에디터 질의 관측값 p95 | 3.539 ms | 2.389 ms |
| 질의에서 제외한 표본 | 직전 값과 일치 39개 | 뷰 교체 시 미완료 1개 |
| 정지 후 플레이 구독 / 실행 해제 누계 | 0 / 3 | 0 / 3 |

- **양쪽에서 재현한 결과**는 양방향 보행으로 여덟 위치 도달, 보조판 제거 후 후퇴, 목표 거리 68.0 cm에서 65 cm 팔의 실패와 75 cm 팔의 잡기, 90° 중앙 반경비 0.707 / 1.000 / 0.854, 선택한 원본점 643, 2 m 낙하의 첫 접촉 0.639초와 중심 처짐 22.1 cm다. 07의 여덟 발 몸체를 복제하고 05A에서 공을 넘긴 뒤 회수했다. 앞판 0.01 m와 복제본이 재개방 시 틱 0에서 유지됐다.
- **수정한 실패**가 있었다. 첫 화면에서 꼬리가 잘리고 천과 표지가 가려져 시야·부착면·간판 높이를 조정했다. 이어서 한 틱 안에 키를 연타할 때 컨트롤이 이전 값으로 돌아가 30 cm 명령이 40 cm로 실행됐다. 틱 경계까지 요청값을 별도로 유지하고, 두 API에서 실제 높이와 잡기 성공 여부를 다시 읽었다. 최초와 수정 중 실행은 위 표와 합산하지 않았다.
- **별도 선행 장면**의 장치 시간은 WebGPU 71개 중 71개, WebGL 2 71개 중 1개만 유효했다. 기기 확인, 수치 비교, 픽셀 읽기와 해제 검사는 각각 통과했다. 선행 장면의 종료 통계에서 두 API의 버퍼와 텍스처는 0개였다. 에디터에서는 실행 구독과 세션 해제를 확인했다. 에디터 GPU 전체 자원 수는 별도로 계수하지 않았다.

- **시간값 결측을 추적한 별도 진단**에서 WebGL 2 선행 장면의 71건 중 70건이 [타이머의 범위 검사](../../../packages/rendering/src/device/webgl2/timer.ts#L168)에서 제외됐다. 예를 들어 210.011 ms라는 응답은 수집까지 걸린 159.850 ms보다 길었다. 70건 모두 질의 단계의 `range`이며 [진단 표본](demo-world/webgl2-timing.json)에 각각의 응답·수집·완료 시각 차를 남겼다. 최초 선행 실행은 결측 건수만 남아 원인이 모두 같다고 단정할 수 없다. 이후 선행 검사에는 개별 응답을 보존한다. 드라이버 내부 원인은 확인하지 못했다.
- 에디터의 WebGL 2 관측값은 직접 연 렌더 질의에서 얻었다. 불연속과 중복을 확인했지만 위 선행 검사의 수집 시간 상한과 같은 독립 검산은 하지 않았다. 두 백엔드의 질의 범위도 다르다. 관측값을 GPU 성능 순위나 기존 시간값 문제의 해결 근거로 쓰지 않는다.

[두 실행의 결과와 화면 해시](demo-world/device.json) · [재검산 코드](../../../examples/motion-deformation/tests/report.mjs)

| WebGPU | WebGL 2 |
| --- | --- |
| [편집 상태로 열기](demo-world/webgpu-edit.png) | [07 · 운반대 제동](demo-world/webgl2-bench.png) |
| [01 · 한 틱 전진과 골격](demo-world/webgpu-paused.png) | [05A · 탄성막](demo-world/webgl2-drop.png) |
| [03 · 같은 원본점 선택](demo-world/webgpu-sample.png) | [05B · 바람길](demo-world/webgl2-wind.png) |

각 실행의 원자료는 로컬 `artifacts/motion-world/`에 있다. 아래 명령은 양방향 경로, 동작의 판정값, 저장 후 정지 상태, 양쪽의 조작 순서와 17장씩의 화면, 전송 바이트와 p95를 다시 검사한다. 새로 측정할 때는 각 명령이 출력한 디렉터리를 넘긴다.

```sh
node examples/motion-deformation/tests/report.mjs artifacts/motion-world/editor-HEmX5Q artifacts/motion-world/editor-XQPNN9
```

[계측](../../../examples/motion-deformation/src/measure.ts)은 `--measure`로 연 세션에서만 활성화한다. CPU는 장치 한 틱, 제출은 렌더 호출의 호스트 경과, 표시 간격은 연속 animation frame 시각 차이다. 전송은 GPUQueue.writeBuffer 또는 WebGL 2의 bufferData·bufferSubData에 전달한 유효 데이터량이다. 텍스처, GPU 내 복사와 빈 할당은 제외한다. 장치 시간은 15프레임 간격으로 렌더 패스 질의 또는 EXT_disjoint_timer_query_webgl2를 사용한다. 미지원, 이전 질의, 중복과 불연속은 유효 시간에서 제외한다. 조작·화면 캡처가 섞인 이 검사는 04의 고정 입력 성능 비교와 구분한다.

## 관찰과 제작 범위

- 발 순서와 몸통 앞에 놓인 머리, 뒷발목 굽힘은 [Royal Academy의 Muybridge 보행 연속 사진](https://www.royalacademy.org.uk/art-artists/work-of-art/dog-walking-interrupted-mastiff-dread)의 첫 줄 측면을 대조했다. 집게는 [Yale OpenHand Model T](https://www.eng.yale.edu/grablab/openhand/model_t.html)의 [사선 사진](https://www.eng.yale.edu/grablab/openhand/images/t/t2.jpg)에서 마주 보는 패드와 관절 배치를 참고했다. 두 자료는 관찰에만 사용했고 복제·배포하지 않는다. 동물의 외형과 다족 보행, 집게의 궤적은 이 예제를 위해 만든 것이다.
- 몸·관절·발·고리·패드·천·작업장은 코드로 생성한다. 지지 후보와 실패 동작, 손가락이 닫히는 순서, 천을 달 수 있는 부위는 예제 규칙이다. 입력 후 자세와 접촉, 가중치에 따른 변형과 운동을 실행 중 계산한다. 01의 목표 이동은 발판 안으로 제한하며 02는 기구를 세 배로 확대해 표시한다.
- 막은 가장자리를 고정하고 대표 변위 하나로 복원력을 푼다. 압력대는 감쇠 스프링 격자다. 실제 재료와 생체 조직의 물성 측정은 하지 않았다. 05A와 07 사이의 공은 다음 틱에 상태를 넘긴다. 통로를 따라 굴러가는 구간은 표현하지 않았다.
- 07은 지정된 부품 조합 세 가지와 추가 배치 한 자리를 제공한다. 선택 경로는 장치마다 구현한 부위, 측정점, 초기값까지다. 입력 비교는 같은 세션의 배치별 조작과 최근 6초의 선택 기록을 사용한다. 임의의 함수나 모든 표면점의 이력을 저장하지 않는다.
- 제작에 참여하지 않은 사람의 정속·무음 첫인상, 같은 체형의 다각도 실사와의 대조, 실제 원단·패드·공·천의 계측 영상 대조는 미실행이다. 자동 시험과 실기 캡처로 이 판정을 대신할 수 없다.
