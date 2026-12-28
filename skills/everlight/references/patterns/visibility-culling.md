---
id: patterns/visibility-culling
kind: pattern
parent: patterns
title: 가시성 선별과 그림자
summary: 카메라·광원에 필요한 집합을 구분하고 GPU 선별의 손익을 측정한다.
keywords: [GPU culling, frustum culling, occlusion culling, indirect drawing, work compaction, visibility, shadow caster, 컬링, 그림자]
related: [patterns/large-scale-instancing, verification/gpu-frames, patterns/stable-instance-slots]
guideRefs: [rendering/wilderness#visibility]
tests: [examples/rendering/meadow/receivers.test.ts, examples/rendering/meadow/commands.test.ts, examples/rendering/meadow/meadow.test.ts]
---

1. 거리와 시야 바깥의 셀부터 제외한다. 경계에는 기하 크기, 바람, 변형 여유를 포함한다. 화면 밖의 나무도 화면 안에 그림자를 드리므로 [그림자 수신 영역](../../../../examples/rendering/meadow/receivers.ts)을 빛 쪽으로 연장해 따로 판단한다.
2. 가림이 적거나 후보가 작으면 직접 제출을 기준으로 삼는다. [D21의 선별](../../../../examples/rendering/meadow/gaps.ts)은 WebGPU의 먼 풀잎 중 저고도·대량 후보에만 쓴다. 현재 깊이의 역방향 Z 최솟값을 쓴다. 구멍이나 경계가 불확실하면 남긴다. 가시 목록이 넘치면 같은 프레임에 직접 그린다.
3. 깊이 요약, 후보 검사, 압축, 간접 제출까지 더한 시간과 직접 제출 시간을 비교한다. WebGL 2와 WebGPU 각각에서 같은 화면·같은 입력으로 잰다. 후속 CPU 읽기를 기다려 그 프레임의 개수를 결정하지 않는다.
4. [비동기 집계](../../../../examples/rendering/meadow/commands.ts)는 제출 번호로 연결한다. 다른 프레임의 결과로 빈칸을 채우지 않는다. 전체 후보, 검사 대상, 생존 수, 실제 삼각형, 최종 피복을 따로 기록한다.

[D22의 CPU 선별](../../../../examples/rendering/basalt/geometry.ts)은 1m 단위 위치, 0.04라디안 단위 수평각과 가파른 상하 시선 여부로 셀 목록을 재사용한다. 바람과 높이 배율은 이 키에 들어가지 않는다. 시야각이나 최대 변형이 바뀌면 기존 여유 폭이 충분한지 재검사한다. 위아래를 가파르게 볼 때는 방향 검사를 생략하므로 고공 시점의 비용을 따로 잰다. 목록이 바뀌어도 [남아 있는 개체의 슬롯](stable-instance-slots.md)은 유지한다.
