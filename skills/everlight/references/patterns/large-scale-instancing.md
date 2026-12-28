---
id: patterns/large-scale-instancing
kind: pattern
parent: patterns
title: 대규모 인스턴싱과 공간 분할
summary: 반복 생성할 후보와 공간별로 정렬해 상주시킬 레코드를 고른다.
keywords: [large scale instancing, large-scale instancing, foliage instancing, GPU instancing, millions of instances, spatial partitioning, instance placement, spatial index, 인스턴싱, 대규모 배치, 수만, 수백만]
related: [patterns/ecological-distribution, patterns/cache-invalidation, patterns/visibility-culling]
guideRefs: [rendering/wilderness#instances, rendering/wilderness#residency]
tests: [examples/rendering/meadow/meadow.test.ts, examples/rendering/meadow/germination.test.ts]
---

먼저 면적 × 단위 면적당 후보 수 × 레코드 바이트를 계산한다. 여기에 복제본, 이중 버퍼와 가시 목록 최대치를 따로 더한다. 월드 전체 수량과 현재 화면의 비용을 구분한다.

| 조건 | 저장과 복원 | 비용이 커지는 조건 |
|---|---|---|
| 수많은 짧은 풀처럼 복원이 싸다 | [셀 선택](../../../../examples/rendering/meadow/patches.ts) 후 원점과 셀 내부 번호로 정점에서 복원 | 정점마다 복잡한 지형·바람을 반복 계산 |
| 나무처럼 여러 패스와 충돌에서 재사용한다 | [공간 인덱스](../../../../examples/rendering/meadow/horizon.ts)에 타일별 연속 레코드와 시작 오프셋 저장 | 시점이 바뀔 때 원본까지 재정렬·전송 |
| 보이는 개체가 바뀔 때마다 조밀한 배열을 제출한다 | [기존 슬롯](stable-instance-slots.md)을 유지하고 비는 자리만 채운다 | 매번 셀 순서로 압축해 뒤의 레코드가 모두 밀림 |
| 상호작용하는 개체가 드물다 | 안정적인 ID에 변경분만 보관하고 주변만 구체화 | 여러 구역이 같은 개체를 소유하거나 상태를 잃음 |

D21의 풀 셀은 16×16칸이다. 같은 칸 수라도 종별 간격에 따라 실제 폭이 다르다. 셀이 너무 크면 화면 밖 정점이 늘고, 너무 작으면 선택과 명령 비용이 늘어난다. 같은 경로에서 후보 수·정점 수·드로 수·CPU 선택 시간과 GPU 시간을 대조한다. 정적 나무의 기하와 자세가 다른 개체를 한 배치로 강제하지 않는다.
