---
id: patterns/distance-representation
kind: pattern
parent: patterns
title: 거리별 표현과 피복 보존
summary: 개별 메시, 단순화한 잎, 군집과 임포스터 사이에서 실루엣을 유지한다.
keywords: [distance representation, level of detail, LOD transition, impostor, grass popping, ground coverage, 잔디, 원경, 피복]
related: [patterns/large-scale-instancing, guides/photorealistic-vegetation, verification/vegetation-regression]
guideRefs: [rendering/wilderness#lod]
tests: [examples/rendering/meadow/ribbons.test.ts, examples/rendering/meadow/crowns.test.ts, examples/rendering/meadow/shoots.test.ts]
---

화면상 폭과 가림을 먼저 본다. 지면 가까이에서는 잎의 곡률과 끝이 중요하고, 내려다보는 숲에서는 수관 윗면과 빈틈이 중요하다. 카메라 높이·화각·해상도가 바뀌면 거리 분기점도 다시 측정한다.

- [풀잎 단순화](../../../../examples/rendering/meadow/ribbons.ts)는 같은 뿌리와 바람에 움직이는 끝을 두고 휜 잎의 투영 면적을 근사한다. 전환 때문에 키를 줄이면 걸을 때 풀이 눕는다. 한 셀을 넘길 때 빠지거나 두 번 그려지는 뿌리를 센다.
- [원거리 수관](../../../../examples/rendering/meadow/crowns.ts)은 방위와 내려다보는 각도에 따라 옆·비스듬한 면·윗면을 결합한다. 가까운 가지와 임포스터의 경계에서는 상보적인 피복을 사용한다. 근거리 그림자도 같은 변형을 써야 한다.
- 표현 거리만 늘리는 실험은 배치 간격, 군집, 광원, 내부 픽셀 수와 시각을 고정한다. 과밀·공백·밝기 변화는 RGB와 식생 마스크를 함께 보고 결정한다.
