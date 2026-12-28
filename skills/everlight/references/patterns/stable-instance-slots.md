---
id: patterns/stable-instance-slots
kind: pattern
parent: patterns
title: 가시 목록이 바뀔 때 슬롯 유지하기
summary: 시야를 돌릴 때 남는 개체의 버퍼 위치를 보존하고 바뀐 레코드만 전송한다.
keywords: [stable instance slots, instance compaction, partial buffer upload, sparse updates, changedWords, GPU buffer churn, slot reuse, 부분 전송, 슬롯, 가시 목록]
related: [patterns/cache-invalidation, patterns/large-scale-instancing, guides/basalt-reach, verification/camera-path]
guideRefs: [rendering/basalt#slots]
exampleRefs: [basalt-reach]
tests: [tests/everlight-skill-ridge.test.ts, examples/rendering/basalt/residency.test.ts, examples/rendering/basalt/island.test.ts]
---

카메라를 조금 돌렸는데 가시 개체가 거의 같고 전송량만 치솟으면 첫 번째로 밀린 레코드를 찾는다. 예를 들어 `[A,B,C,D]`에서 A만 사라지고 E가 들어왔을 때, 셀 순서로 채우면 `[B,C,D,E]`가 된다. 순서가 의미 없는 불투명 개체라면 `[E,B,C,D]`로 한 슬롯만 바꿀 수 있다. 정렬이 필요한 반투명 표면은 그리기 순서를 먼저 보존한다.

1. [개체와 슬롯의 양방향 대응](../../../../examples/rendering/basalt/residency.ts)을 둔다. D22에서 개체 번호는 고정된 조사 자료 속의 행이다. 새 유효 길이 안에 있고 소유자가 같은 슬롯만 남긴다. 신규 개체와 잘린 꼬리에서 살아남은 개체로 빈칸을 채운다. 원본을 재정렬하거나 같은 번호의 속성을 바꾸면 대응을 재구성하거나 해당 행을 갱신해야 한다.
2. 버퍼 용량은 고정하고 그릴 개수만 바꾼다. `farSpace.changedWords`에 길이가 다른 두 배열을 주면 새 유효 범위 전체가 잡힌다. 같은 길이의 앞부분만 비교하고 새 꼬리를 추가한다. 짧아졌다면 그리기 범위 밖 꼬리는 지울 필요가 없다.
3. D22의 레코드는 32비트 8개다. `[start,end)`를 `next.subarray(start,end)`로 읽고 쓰기 오프셋에는 4를 곱한다. 병합 간격 96은 이 사례의 값이다. [제출](../../../../examples/rendering/basalt/scene.ts)마다 뷰·버퍼 세대를 확인하고 `afterSubmit`에서만 기준을 교체한다. 첫 사용과 세대 변경에는 유효 범위를 모두 보낸다.

`describe example basalt-reach@default,basalt-reach@turn --json --read-only`로 [기록 검사](../../../../examples/rendering/basalt/checks.ts)의 두 번째 프레임을 읽는다. `default`는 시각·바람·높이만 바꿔 `rootWrites`가 0인지, `turn`은 0.04라디안 회전 후 `0 < rootBytes < visibleBytes`인지 본다. `mapIsland`는 첫 프레임에만 실행된다.

[네 슬롯 실험](../../../../tests/everlight-skill-ridge.test.ts)은 고정 길이, [D22 회귀 시험](../../../../examples/rendering/basalt/residency.test.ts)은 길이 변화·재진입·빈 목록·순회 순서 변경까지 다룬다. 같은 시점에서 새로 선별한 레코드를 정렬해 중복까지 대조하고, 전송한 구간을 이전 버퍼에 적용해 새 배열을 복원한다. 바이트 절감률과 FPS는 별도로 측정한다.
