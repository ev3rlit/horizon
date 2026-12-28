# 01 Ultra · 월드 관측에서 장치 사용권까지

[개발 계획](development.ko.md#phases)의 P0-C·D와 P3-A~D를 위한 현행 대조군이다. **다른 화면에 게임 저장 권한을 넘기는 순간부터 격리가 깨질 수 있다.** 같은 계획에서 실행을 둘로 나눠도 저장 키는 그대로다. 반대로 안전하게 분기한 월드에는 현행 뷰를 바로 열 수 없다. [W2~W7](analysis-world.probe.mjs)은 이 두 경계와 그 뒤의 자산 교체를 따로 관찰한다. 시험 통과는 현행 동작의 재현을 뜻한다.

## 같은 시각에 무엇을 읽는가

[Passage](../../../examples/passage/scene.ts)의 `production().drawAt`은 자세·차체·배우를 계산하고 뷰의 카메라를 갱신한다. `RenderWorld`는 `passage` 판 1로 메시·텍스처·인스턴스 목록이 비어 있다. 작품의 움직임은 별도 렌더 단계에도 들어간다. 45·108·120초를 그려도 이 판 하나로 탑승 상태·승인된 관측·장치 상주를 복원할 수 없다. 아래 표는 **24 fps에서 108초에 해당하는 2592번을 요청한다고 가정한 연결 시험**이다. 실제 게임 이벤트나 페이지 제출을 관측한 값은 아니다.

| 요청자 | 유지할 상태와 승인 효과 | 현행 경로에서 먼저 막히는 입력 |
| --- | --- | --- |
| 도보·탑승 중인 플레이어 | 권한 있는 게임만 탑승 명령과 실제 구역 이동을 확정한다. 다음 숏의 수요는 별개다. | `select`는 후보 ID를 준다. 저장 권한 없이 다음 숏의 지연 자산만 준비할 실행이 필요하다(W2). |
| 관전 두 화면 | 허용한 시점과 열에서만 구도·수요를 계산한다. 게임 저장과 보상은 추가 0건이다. | 월드 뷰에 전달되는 `values`에는 관전자별 필드 선택이 없다(W5). 먼저 공개 투영을 고정해야 한다. |
| 편집기에서 직접 탐색 | 기록 시점과 입력 판을 고정한다. 누락·거절 시 사유를 반환하고 현재 게임은 유지한다. | 분기의 사건은 읽히지만 뷰를 열 수 없다(W3). 일부 원본은 저장부터 거절된다(W4). |
| 독립 재촬영·중단 후 재개 | 원래 테이크의 허용된 관측·자산 판과 숏의 필수 피복을 다시 요구한다. 제출 재시도에 게임 효과는 없다. | 같은 이름으로 두 판을 동시에 지정할 수 없고(W5), 다른 장면의 버퍼가 필수 읽기로 남는다(W7). 장치 사용 종료도 별도 증거가 필요하다(W6). |

## P0-C·D / P3-A·B · 실제로 저장하거나 효과를 내는 호출

**W2.** [구역 계획](../../../packages/engine/src/streaming/index.ts)에서 64 m 격자의 동쪽에는 게임, 서쪽에는 `garage` 참조를 둔다. [세션](../../../packages/engine/src/streaming/session.ts)의 동쪽에서 `board`를 보내 좌석 값이 1이고 [저장소](../../../packages/engine/src/persistence/index.ts)는 비어 있다. 같은 게임의 미리보기가 읽기만 한다면 저장 판과 본 게임의 다음 저장 가능성이 모두 유지돼야 한다.

1. `inspect`는 서쪽을 지연 참조로 보고하고 `select(−0.25, 0)`은 서쪽을 고른다. 로더 없이 `focus`하면 `stream.loader`로 거절됐다. 동쪽 스냅숏은 같고 저장 0건이다. 준비가 먼저 실패한 이 경우만 확인했다. 여러 구역의 후속 저장 실패는 이미 완료된 저장 목록도 확인해야 한다.
2. 같은 `memoryStore`를 넘긴 두 번째 `open`에서 동쪽을 열면 값은 0이다. 입력을 보내지 않아도 `suspend()`가 `stream.Road/east`에 판 1을 쓰고 이전 구역 핸들은 `stream.stale`이 된다.
3. 본 게임의 `suspend()`는 `save.conflict`로 거절됐다. 동쪽은 활성, 좌석은 1, 저장 판은 1 그대로다. 충돌 검출은 작동했다. **미리보기에 쓰기 세션을 연결하는 오류**는 실행 전에 잡지 못했다. `get` 결과에도 `send`가 있다. 시험 종료 때는 `discard`로 폐기했다.

**W3·W4.** [월드 런타임](../../../packages/engine/src/worlds/runtime.ts)과 [저장 검증](../../../packages/engine/src/worlds/snapshot.ts)을 같은 탑승 입력과 비교했다.

| 출발 상태와 시도 | 기대한 보호 | 실측과 판정 |
| --- | --- | --- |
| 좌석 0에서 `snapshot → fork → post(board) → step(1)` | 본 게임과 구독자 유지 | 분기 1, 원본 0, 분기의 `requests`에 `accepted` 1건, 구독 전달 0건. `openView`는 `world.isolated`로 마운트 전 거절됐다. |
| 본 게임에 직접 입력 후 `advance(1/60)`, 최초 저장의 `clock.steps`만 1로 바꿔 교체 시도 | 승인된 효과만 1건, 실패한 복원은 교체 0건 | `accepted` 1건. 손상본은 `world.snapshot`, `committed=false`, 진행한 상태 그대로다. 정상본으로 교체하면 최초 상태와 같고 구 핸들은 `world.stale`이다. 이미 전달한 효과는 1건으로 남았다. |
| `save` 훅을 가진 외부 처리기 `Tracker`를 연결 | 이식이 불가능하면 원인을 남기고 현 상태 보존 | `requirePortable`이 `world.unsupported`, `system=Tracker`, `committed=false`를 반환했다. 훅 호출 0회, 검사 결과 동일. 사용자 대수도 이 검사 대상이다(소스 확인). |

[입력 재생](../../../packages/engine/src/worlds/replay.ts)을 쓰려면 해당 판을 먼저 복원할 수 있어야 한다. 이식이 불가능한 게임은 미리 기록한 허용 관측이 없으면 그 시점의 재촬영을 거절하는 선택지가 남는다. 게임 상태를 복원해도 이미 확정한 외부 효과는 별도로 추적해야 한다.

## P3-C·D · 읽기, 장치 준비, 사용 종료

**W5.** [뷰](../../../packages/engine/src/worlds/views.ts)가 [자원 풀](../../../packages/engine/src/context/resources.ts)에 주는 키는 `world.asset`과 이름이다. 미등록 이름은 `world.asset`으로 거절되고 로더 호출은 0회였다. 플레이어가 `paint`를 연 뒤 호스트 판을 1에서 2로 바꾸고 편집기에서 같은 이름을 열었다.

- 뷰 2개, 참조 2개, 자원 1개다. 플레이어를 닫아도 해제는 0건이다. 두 화면이 본 판은 각각 1과 1이다. 마지막 뷰를 닫고 다시 열면 판 2를 본다. 이전 뷰는 `world.stale`, 최종 해제 순서는 1, 2다. 이름이 불변인 경우 공유에 유용하다. 판을 고르는 계약은 호출자가 따로 마련해야 한다.
- 세 번의 `render → inspect → draw`에서 `Bike.privateRoute` 값 29가 모두 보였다. 이는 시험용 일반 필드다. 네트워크 누출을 시험한 결과로 해석할 수 없다. [관전](../../../packages/engine/src/hosting/spectator.ts)과 [공개 열 투영](../../../packages/engine/src/network/projection.ts)을 숏 선택·페이지 요청 전에 적용할 지점이 P4-A에도 필요하다.
- `drop`은 화면을 폐기하고 사용권을 반환한다. 이 호출에는 진행 중인 장치 제출의 완료 증표가 없다. [표시 요청](../../../packages/rendering/src/integration/presentation.ts)은 `pin`으로 생산자 시각(µs), 범위, 틱, `committedThrough`를 대조하고 추출 판을 보관할 수 있다. [표시 그룹](../../../packages/rendering/src/integration/group.ts)의 재시도에서 같은 입력을 유지하는 경로와 페이지별 마지막 장치 독자를 연결해야 한다.

**W6.** [기록 장치](../../../packages/rendering/src/device/recording.ts)에서 48 B [저장 공간](../../../packages/rendering/src/host/storage.ts)을 두 소유자가 공유했다. [업로드](../../../packages/rendering/src/host/uploads.ts) `advance(1)`은 진행을 위해 정렬된 4 B를 썼다. 첫 소유자를 해제해도 공간은 유효했다. 64 B로 교체해 세대가 1에서 2가 된 뒤 `advance(128)`의 추가 전송은 0 B, 대기 0건, 낡은 완료 콜백 0건, 마지막 해제 뒤 생존 자원 0개였다. **전송 진도와 상주 승인에는 다른 검사가 필요하다.** P3-C의 32+48+64=144 B는 한도보다 16 B 많고 옛 사본의 사용이 끝나면 96 B다. 이 산술은 기대값이다. 이번 시험은 최고 상주량, 실제 GPU 완료 전 회수 여부를 측정하지 않았다.

**W7.** [glTF 읽기](../../../packages/rendering/src/scene/gltf.ts)는 장면 선택에 앞서 버퍼 목록을 읽는다. 빈 장면 0과 장면 1의 삼각형 하나를 담은 문서에서 1 전용 `garage.bin` 36 B를 제공하지 않으면 0도 `render.gltfExternal`, 경로 `buffers[0].uri`로 실패한다. 로더를 붙이면 두 장면을 각각 열 때 읽기 1회씩, 인스턴스는 0개와 1개다. 선택 장면에 필요한 전이 의존성만 읽는다는 가정이 깨진다. 이미지에는 별도의 지연 조회가 있어 이 결과를 모든 자료에 일반화할 수 없다.

Graphics 대조 실험 (`../graphics/v1/analysis.probe.mjs`)도 다시 실행했다. 두 시점에서 일반 형상은 삼각형 [16, 16]과 초기 인덱스 192 B, 통짜 LOD는 [16, 16]과 336 B, 분할 LOD는 [14, 14]와 336 B였다. [묶기](../../../packages/rendering/src/scene/pack.ts)에서 단계별 인덱스를 넣은 뒤 [호스트](../../../packages/rendering/src/scene/cull.ts)와 [계산 경로](../../../packages/rendering/src/features/geometry/lod.ts)가 인스턴스별로 선택한다. 그릴 양이 줄어도 초기 인덱스 바이트가 줄지 않았다. 기록 장치의 계산 지원 유무를 바꿔 본 결과다. WebGL2·WebGPU 실기에서 전송량이나 처리 시간을 비교한 근거는 없다.

같은 실험에서 월드 판과 장치 하나로 한정한 뒤 [합성 연산](../../../packages/engine/src/operation/index.ts) `collection.groupBy`로 자산·판·페이지를 묶었다. `rock` 판 2의 3번 페이지 요청 두 건은 최고 우선순위 9로 합쳐지고 판 1은 따로 남았다. 입력 순서를 뒤집어도 같고 판 누락은 거절됐다. 부모 1·2가 필요한 페이지 3의 [기존 Three 구현](../../../src/three/virtual/stream.ts) `rankRequests`는 여유 2칸이면 [1, 2], 3칸이면 [1, 2, 3], 부모 1이 실패하면 빈 목록을 반환했다. 이 마지막 함수는 별도 구현의 대조군이다. 요청 집계와 슬롯 순서만으로는 부분 피복을 막거나 장치 바이트 한도를 강제할 수 없다.

## 02에서 비교할 선택과 남은 판정

| 시험 | 비교할 연결 | 판정을 위해 남은 일 |
| --- | --- | --- |
| P0-C·D, P3-A, P4-A | 별도 쓰기 저장소를 둔 분기와 읽기 전용 관측·기록을 비교한다. W2 때문에 미리보기에는 쓰기 연결 자체를 거절하는 쪽이 유리하다. | 게임 단독과 관전 둘·편집기를 더한 실행의 틱별 상태·저장·명령·보상 대조, 비공개 열 변경 시 수요 불변, 폐기 뒤 지연 결과 차단 |
| P1-C, P3-B | 게임의 `focus`와 별도로 `select` 기반 수요를 만든다. 46 m/s × 0.5초의 23 m 예측과 컷 목적지를 각각 요청한다. | [좌표 원점](../../../packages/rendering/src/scene/math.ts)의 1024 m 경계 전후 투영·ID, 늦은 자산에서 플레이 안전 구도·편집 대체 표시·최종 게시 보류 |
| P3-C, P5-B·C | 불변 이름과 명시적 판·장치·슬롯·요청 세대를 비교한다. 먼저 일반 LOD와 분할을 대조하고 대규모 월드의 채택 조건 (`../world-virtualization/proposal.ko.md`)을 유지한다. | 피복·밉이 완전할 때 그룹 단위 교체, 마지막 CPU 독자와 두 API의 제출 완료를 기다린 회수, 취소·장치 교체·재개 시 중복 게시 0건 |
| P3-D | 제작 시 장면별로 나누는 방법과 읽기 전에 필요한 참조를 계산하는 방법을 비교한다. | 필수 누락·순환·언어별 조건 판정, 공유 재질 수정에서 반사·그림자·시간 누적까지 역추적, 전체 재출력과 비교 |

## 재현

기준 `9a284e23`, Node.js 24.18.0, 저장소 루트. W3의 시드는 71이다. 가이드 `gameplay/streaming#2`와 API 상세에서 시험 호출을 확인했다. 예제 색인의 `compileStreaming` 검색 결과는 0건이었다. [엔진 내보내기](../../../package.json)의 로컬 `dist/core`와 현재 소스에서 W2~W5를 대조했다. W6은 렌더러 내부, W7은 [렌더러 패키지](../../../packages/rendering/package.json)의 [host 진입점](../../../packages/rendering/src/host/index.ts) 소스를 양쪽 실행에서 그대로 쓴다. 두 실행 각각 6/6, 별도 회귀 5파일 56/56이 통과했다. 외부 설치본과 장치 실측은 포함하지 않는다.

```sh
node --import tsx packages/cli/src/main.ts find guide '스트리밍' --limit 3
node --import tsx packages/cli/src/main.ts describe guide 'gameplay/streaming#2'
node --import tsx packages/cli/src/main.ts describe api compileStreaming,compileWorlds
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/streaming#compileStreaming'
node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-world.probe.mjs
WORLD_PROBE=package node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-world.probe.mjs
node --import tsx docs/features/graphics/v1/analysis.probe.mjs
node --import tsx --test --test-concurrency=2 --test-reporter=spec tests/multi-world-scenes.test.ts tests/multi-world-snapshot.test.ts packages/rendering/tests/scene-pack.test.ts packages/rendering/tests/group.test.ts packages/rendering/tests/submission-timing.test.ts
```
