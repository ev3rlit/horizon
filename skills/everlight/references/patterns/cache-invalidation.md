---
id: patterns/cache-invalidation
kind: pattern
parent: patterns
title: 캐시 수명과 GPU 전송
summary: 갱신 원인, 상주 데이터, 부분 전송과 장치 복구 경계를 정한다.
keywords: [cache invalidation, incremental upload, dirty ranges, persistent buffers, GPU residency, bandwidth, caching, 캐싱, 버퍼, 전송]
related: [patterns/large-scale-instancing, verification/gpu-frames]
guideRefs: [rendering/wilderness#residency]
tests: [examples/rendering/meadow/optics.test.ts, examples/rendering/meadow/meadow.test.ts]
---

캐시마다 소유자·키·의존 입력·보존 기간·메모리 한도·무효화·복구 동작을 먼저 적는다. 입력이 매 순간 바뀌면 비교와 복사 자체도 비용이다.

- 시드와 지형이 고정이면 조사 자료와 공간 인덱스를 유지한다. 뷰에는 가시 범위와 전송 세대만 둔다. 새 자산과 기기 교체가 기존 CPU 배열의 참조를 바꾸지 않을 수 있다.
- [부분 전송](../../../../examples/rendering/meadow/patches.ts)은 이전 스냅샷을 덮어쓰지 않고 `farSpace.changedWords`로 비교한다. 끝은 제외하며 32비트 단위다. 쓰기 오프셋에는 4를 곱한다. 새 세대에서는 전체 유효 범위를 올리고 성공한 제출 뒤에만 기준을 교체한다.
- [정적 하늘](../../../../examples/rendering/meadow/optics.ts)은 이동만 하면 재사용하고 회전 중에는 보이는 하늘을 다시 계산한다. 회전이 끝나면 한 번 갱신한다. 변하는 하늘을 도입하면 태양, 구름, 시간과 투영도 키에 포함한다. 정지 프레임은 이력 수렴 뒤 제출을 쉬고 입력으로 깨운다.
- 같은 시점, 이동, 회전, 편집, 원복, 장치 교체 순서로 적중·무효화와 전송량을 비교한다. 짧은 변경이 흩어지면 병합 간격별로 호출 수·바이트·CPU 비교 시간을 재고 전체 전송도 대조한다.
