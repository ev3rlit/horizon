---
id: fundamentals/spatial-fields
kind: fundamental
parent: fundamentals
title: 월드 좌표와 공간 필드
summary: 장소에 고정할 값과 관찰자에 따라 바꿀 표현을 구분한다.
keywords: [spatial fields, deterministic generation, world space, seed, spatial hashing, procedural placement, 시드, 공간 필드]
related: [patterns/ecological-distribution, patterns/large-scale-instancing]
guideRefs: [rendering/wilderness#habitat]
tests: [examples/rendering/meadow/watershed.test.ts, examples/rendering/meadow/germination.test.ts]
---

먼저 같은 장소로 돌아왔을 때 같아야 할 것부터 적는다. 뿌리 위치, 수종, 초기 크기는 월드 시드·정수 셀·셀 내부 번호로 결정한다. 시선, 화면 픽셀, 순회 순서, 현재 LOD를 시드에 넣으면 뒤를 돌았을 때 나무가 바뀐다. 식생에 영속적 상호작용이 있으면 이 식별자에 벌목·성장 등 변경분을 따로 연결한다.

- 높이(m), 경사, 건조도, 수관 피복, 빛의 단위와 좌표계를 맞춘다. 지형 표본, 배치, 그림자, 충돌이 같은 위치를 가리키게 한다. 눈을 기준으로 좌표를 옮기는 시점은 투영 직전으로 둔다.
- [D21의 조사 영역](../../../../examples/rendering/meadow/land.ts)은 한 변 2,048m다. [영역 바깥의 좌표 변환](../../../../examples/rendering/meadow/watershed.ts)은 반복감을 줄인다. 개별 반복에 서로 다른 상태가 필요하면 원래 월드 타일도 식별자에 남긴다.
- 검사는 원점 양쪽, 음수 좌표, 타일 모서리와 경계 양쪽에서 한다. 셀 방문 순서를 뒤집거나 한 군락을 편집해도 영향권 밖 식별자와 높이가 같은지 비교한다.
