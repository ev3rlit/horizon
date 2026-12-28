# 03 주행 기록 · 양방향 왕복과 굽이 편집

[측정 결과](trip-result.json) · [주행 입력 생성](../../../../examples/procedural-world/red-mesa/trip.ts) · [물리와 틱](../../../../packages/procedural-world/src/runtime.ts) · [주행 인수 기준](../acceptance.ko.md)

**검증 범위**는 Node.js 24.18.0에서 실행한 CPU 주행이다. 자동 시승 도구는 예상 진로의 앞 지점을 보고 가속·조향·제동만 입력했다. 자세나 위치는 바퀴 접촉과 120Hz 적분기가 결정했다. 실제 사용자의 직접 운전, 관찰자 평가, 실차 영상 대조와 GPU 검증은 이 기록에서 판정하지 않는다.

## 실행 순서

저장소 루트 기준이다. 보고서의 `input`은 제어 명령 배열의 JSON, `trace`는 매 틱 `DriveState`의 JSON을 발생 순서로 이어 계산한 SHA-256이다. `recipe`는 각 지형의 선언을 가리킨다. 차량 치수와 차체 길이는 해당 선언의 TALUS 모델을 두 가지 적재함 길이로 평가한 결과를 별도로 전달했다. 저장한 명령 원문은 `artifacts/drive/tapes/`에 남는다.

```sh
set -e
export PW_DRIVE_TAPES=artifacts/drive/tapes
node --import tsx --test --test-concurrency=1 packages/procedural-world/tests/drive*.test.ts
v=docs/features/procedural-world/verification
node "$v/trip-report.mjs" "$PW_DRIVE_TAPES" > artifacts/drive/reproduced.json
cmp "$v/trip-result.json" artifacts/drive/reproduced.json
```

## 결과

- [평지와 접촉](../../../../packages/procedural-world/tests/drive.test.ts)에서 12초 T 입력, 양쪽 회전·후진, 늦은 입력과 같은 명령 재전송, 저장 후 복원, 미적재·무지지·층간 선택과 경사 없는 요철을 검사했다. [실제 TALUS 역할](../../../../packages/procedural-world/tests/drive-rig.test.ts)은 두 길이와 두 정밀도에서 조립 상태의 표본 위치와 원본 면을 확인했다. 짧은 차의 A에서 T 입력으로 오른쪽 앞바퀴가 자갈에 먼저 진입하고 오른쪽 뒷바퀴가 뒤따른 후 두 바퀴가 포장으로 복귀했다.
- [상세 지형 왕복](../../../../packages/procedural-world/tests/drive-trip.test.ts)은 A~D의 두 축거에서 모두 옆길·마당·본선 양 끝 회차 후 출발지 0.44m 이내에 정차했다. A와 B는 각 38,960틱, C와 D는 각 39,048틱이었다. 각 실행에서 접촉 자료의 셀 재진입은 135회, 지지를 잃거나 자연 흙까지 넘어간 바퀴와 충돌은 0건이었다. A의 짧은 차량은 4,870개 제어 입력을 직렬화하고 다시 읽어 별도의 주행 세션에서 재생했다. 모든 틱의 상태 요약이 일치했다.
- [상세 지형 편집](../../../../packages/procedural-world/tests/drive-edit.test.ts)은 옆길로 빠지지 않는 본선 주행으로 분리했다. 기존 명령을 굽이 +12m에 그대로 적용하면 4,310번째 틱(약 35.92초)에 왼쪽 앞바퀴가 자갈로 나갔다. 바뀐 길을 보고 제어 명령을 다시 계산하면 7,200틱 동안 네 바퀴 모두 포장 위에 남았다. 원복 후 원래 입력으로 7,200틱 전체 상태 요약이 돌아왔다.
- 이 결과에서 셀은 `compileStreaming.select`가 관리하는 지지면 사용 범위다. 지형 전체 원본은 메모리에 유지한다. 실제 저장 장치의 지역별 입출력 지연이나 GPU 메모리의 퇴거 비용으로 해석할 수 없다.

## 방문과 저장 경계

[방문 시험](../../../../packages/procedural-world/tests/drive-visits.test.ts)은 앞의 접촉 범위 계수와 별개다. `openVisits`는 도로의 고정 지점과 건물이 있는 128m 셀에만 `compileStreaming.open`으로 지역 상태를 연다. 주행이 확정한 뒤 `focus`에 넘긴 차량 위치로 진입을 기록한다. 반경 두 셀을 미리 읽지만 이웃의 방문 수는 늘리지 않는다. 실제 주행 세션이 0m에서 음수 경계를 넘어 400m 이동해 셀을 내보낸 뒤 새 세대로 돌아오자 두 셀을 복원했고 출발 셀은 두 번째 방문을 기록했다. 저장소를 유지하고 세션을 다시 열면 세 번째 방문이 된다.

지연 시험은 쓰기 한 건을 보류하고 두 세대의 요구를 겹쳤다. 마지막 요구가 확정되기 전에 지나간 중간 지역은 방문으로 기록되지 않았다. 별도 시험은 두 번째 셀 저장 단계에 실패를 주입했다. 기존 지역 상태와 첫 쓰기의 승인 판이 보존되어 중단을 재시도할 수 있었다. 예제의 기본 저장소는 세션 내 메모리다. 탭을 닫은 뒤의 영속성이나 지형 원본의 디스크 스트리밍은 검증 범위 밖이다.

## 높이가 겹치는 면과 경사 제동

Red Mesa의 기본 지지면은 완성된 지형과 포장이다. 별도 [메시 지지면](../../../../packages/procedural-world/src/runtime/layers.ts) 시험은 엔진의 `geometry.raycast`와 `geometry.follow`로 얇은 이음판의 삼각형 키와 접점을 원본에서 재확인했다. 타이어 중심에서 7cm 떨어진 폭 3cm의 이음판을 넣고 앞뒤 반지름 절반과 중심 사이에 있는 모서리를 검사했다. 회전면의 기하식으로 구한 허브 높이와 실제 계산값을 비교했다.

0m와 4m가 겹친 별도 시험에서 기본 출발은 아래 도로에, `initialHeightM: 4`인 출발은 교량에 남았다. 교량을 유지한 편집은 승인되고 교량을 제거해 지지를 잃는 편집은 거절됐다. 8% 경사 시험은 경사면의 접선 극값과 네 허브 높이, 내리막 제동·정지 유지와 후진을 확인했다.
