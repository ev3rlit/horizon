# Live Canvas 01 · 만들어지는 TALUS를 한 뷰에 계속 제출할 수 있는가

2026-12-29 · 로컬 `main` `5b20bee7` · Node.js 22.16.0 · [입력](fixtures.ts) · [기록 장치 검산](recording.probe.mts) · [LC04~06](../../development.ko.md#acceptance)

**한 뷰를 유지한 채 차대부터 가로대까지 실제 모델을 바꿀 수 있었다.** 각 조합에서 뷰를 한 번 열고 여덟 장면을 차례로 제출했다. 장면에 부품이 추가되거나 없어져도 렌더러를 다시 만들 필요가 없었다. 외부에서 문서만 바뀌면 현재 뷰포트가 이를 알아서 읽는지는 다른 문제다.

## 재현과 관찰

저장소 루트에서 실행한다. 첫 명령은 하나의 모델 문서에 `stageSource → complete`, `edit`, `undo/redo`를 적용해 장면을 만든다. [기존 스튜디오](../../../../../examples/procedural-modeling/pickup/studio.ts)의 측면 카메라·조명·재질, 1920×1080, 각 장면의 첫 표본(`cut: true`)으로 [기록 장치](../../../../../packages/rendering/src/device/recording.ts)에 순서대로 제출한다. 실제 창과 셰이더 실행, 프레임 지연이나 화질은 이 실험에서 측정하지 않았다.

```sh
node --import tsx docs/features/live-authoring/verification/01/recording.probe.mts
node --import tsx --test --test-concurrency=1 examples/procedural-modeling/pickup/queue.test.ts packages/rendering/tests/group.test.ts packages/rendering/tests/far-session-group.test.ts packages/rendering/tests/integration.test.ts packages/rendering/tests/execution-work.test.ts
node --import tsx --test --test-concurrency=1 packages/rendering/tests/host.test.ts packages/rendering/tests/scene-pack.test.ts
```

| 문서판 | 0 | 1 | 2 | 3 | 4 | 5 | 6 취소 | 7 재적용 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 그룹 | 5 | 11 | 16 | 16 | 26 | 27 | 26 | 27 |
| 장면 배치 수(바닥 1개 포함) | 68 | 105 | 123 | 123 | 199 | 201 | 199 | 201 |
| 적재함 길이(mm) | 2080 | 2080 | 2080 | 1780 | 1780 | 1780 | 1780 | 1780 |
| 접지 필드의 `pickup.rear`(m) | 2.25 | 2.25 | 2.25 | 1.95 | 1.95 | 1.95 | 1.95 | 1.95 |

- 연산 셰이더 지원 유무 × 직접 제출과 그룹 제출의 네 조합에서 각각 `submit` 8건, `present` 8건을 기록했다. 매번 조명과 반사 프로브가 동일했다. 그룹 경로는 같은 요청을 두 번 보내도 뷰별 수락 번호 700~707을 각 한 번만 받았다. 매 조합에서 뷰와 렌더러를 해제한 뒤 장치에 남은 핸들은 0개였다. 두 장치 설정은 WebGPU와 WebGL 2의 실기 결과와 구별한다.
- 두 회귀 명령은 34개와 59개가 각각 통과했다. [큐 시험](../../../../../examples/procedural-modeling/pickup/queue.test.ts)에서 비동기 준비 중 들어온 중간 요청 35개는 다음 방향 전환으로 대체됐다. [그룹 시험](../../../../../packages/rendering/tests/far-session-group.test.ts)은 두 뷰 중 하나의 제출 전 거절과 재시도를 총 3회 시도·2회 수락으로 확인한다.

## 최근 병합이 바꾼 부분

| 근거 | Live Canvas에서의 의미 |
| --- | --- |
| Graphics v3 병합 `dd8edc7c`의 [표시 그룹](../../../../../packages/rendering/src/integration/group.ts)과 [호스트](../../../../../packages/rendering/src/host/types.ts) | `seq`, `view`, 선택적인 `lease`로 같은 입력에 묶인 제출을 식별하고 `onAccepted`로 수락된 제출을 추적한다. `onReadback`은 별도로 요청한 읽기 결과가 완료됐을 때 사본을 준다. 순서가 바뀔 수 있다. 이 경로로 입력과 화면 검증 근거를 연결할 수 있다. 단일 뷰에 원경 세션을 추가할 필요는 없다. |
| `9e367f2f`의 [입력 보존](../../../../../packages/rendering/src/host/context.ts)과 [관련 시험](../../../../../packages/rendering/tests/group.test.ts) | 그룹을 준비할 때 불변 필드 래스터의 출처를 유지하고 일반 입력은 독립적으로 보존한다. 공간 필드를 공유할 때 쓰인다. 차량 메시가 자동으로 부분 갱신된다는 근거로 쓸 수 없다. |
| 기존 [장면 변경](../../../../../packages/rendering/src/scene/changes.ts)과 [배치 시험](../../../../../packages/rendering/tests/scene-pack.test.ts) | `instancePublisher`는 10,000개 중 이동한 배치 하나를 가려냈다. `prepareDelta`는 부모가 다른 변경을 거절하고 맞는 전체본으로 복구할 수 있다. 현재 TALUS는 `world` 전체를 교체하며 이 최적화의 도입 여부는 실제 비용을 측정한 뒤 정할 수 있다. |
| [월드 뷰포트 진행 기록](../../../world-rendering-viewport/progress.ko.md) | 해당 피처는 02 설계까지 기록했다. 현재 모델링 흐름은 별도 게임 월드 없이 독립 실행된다. |

**공개 색인과 소스 차이.** 조회 당시 프로젝트 `dist/core/api.json`의 형식은 3, 해시 앞자리는 `20d67e2b`였다. 다음 조회는 인자 없는 `createDisplayGroup()`(176행)과 `bindFarScene` 누락을 보였다. 실제 [그룹 소스](../../../../../packages/rendering/src/integration/group.ts) 200행은 선택적인 `GroupHooks`를 받고 [공개 호스트](../../../../../packages/rendering/src/host/index.ts)는 `bindFarScene`을 내보낸다. 위 실험은 패키지의 공개 진입점을 통해 새 호출이 동작함을 확인했다. 분석 중 공유 색인은 그대로 뒀다.

```sh
node --import tsx packages/cli/src/main.ts describe api createDisplayGroup --module @everlight/rendering/integration --read-only
node --import tsx packages/cli/src/main.ts describe api bindFarScene,createRenderer --module @everlight/rendering/host --read-only
git diff --stat dd8edc7c^1 dd8edc7c -- packages/rendering/src examples/procedural-modeling/pickup packages/engine/src/modeling
```

## 02에서 정할 연결

1. **문서와 출력의 연결.** [현재 화면](../../../../../examples/procedural-modeling/pickup/live.ts) 85~104행은 입력 객체가 달라질 때 `edits.state`를 다시 읽는다. 문서를 바꾼 뒤 입력 객체를 그대로 둔 채 카메라만 다시 그리면 이전 `body`를 쓸 수 있다. 문서 확정이 [기존 큐](../../../../../examples/procedural-modeling/pickup/queue.ts)에 새 입력을 전달하도록 연결하고, 제출하는 장면과 `present` 후보를 같은 평가에 묶는 경계를 정한다. 다음 편집은 이전 표시 확인을 기다리지 않는다.
2. **제출과 확인.** [현 뷰포트](../../../../../examples/procedural-modeling/pickup/viewport.ts) 80~97행은 `view.update → current 검사 → render → device.idle → inspect`를 쓴다. 실험의 그룹 경로는 선택지다. `onAccepted`는 제출 수락까지만 증명한다. [문서의 표시 경로](../../../../../packages/engine/src/modeling/publication-channel.ts)는 장치 확인 뒤 세대와 후보를 검사한다. 화면의 첫 표본을 확인한 뒤 상세 화면은 최대 31개 추가 표본을 누적한다. [뷰](../../../../../packages/rendering/src/host/view.ts)의 `cut`은 시간 이력을 초기화한다. 첫 표시와 누적 완료, 장치 응답과 사용자가 실제로 본 변화를 나눠 기록한다.
3. **장치와 작업본 수명.** [렌더러](../../../../../packages/rendering/src/host/renderer.ts)는 `recover`로 장치를 교체할 수 있으나 [현재 사진 렌더러](../../../../../examples/procedural-modeling/rally/photography.ts)는 이 함수를 주입하지 않는다. TALUS는 장치 1을 무효화한 뒤 `fail → stop`에서 모델 문서도 닫는다. [WebGL 2](../../../../../packages/rendering/src/device/webgl2/device.ts)에서는 손실된 장치도 `idle()`이 완료된다. 복구하려면 작업본 소유권을 출력과 분리하고 새 장치 세대에서 최신 모델을 다시 제출해야 한다. 포커스 상실·숨김 복귀·실장치 복구는 기록 장치 회귀만으로 판정할 수 없다.
