---
id: guides/coast
kind: guide
parent: guides
title: 해안 렌더링
summary: 지형과 수면의 조건을 바꾸거나 시간축 복원을 추가할 때 입력과 교체 대상을 확인한다.
keywords: [shoreline reflection, sea foam, offshore rocks, 해안, 검은 모래, 체적 구름, 시간축, scene.resolved, 암초, 포말]
related: [fundamentals/execution-boundary, verification/rendering, guides/basalt-reach]
guideRefs: [rendering/shore#ground, rendering/shore#water, rendering/shore#resolve, rendering/basalt#shore]
exampleRefs: [rendering/water/shore, rendering/water/calm, passage, basalt-reach]
tests: [examples/rendering/basalt/shore.test.ts]
---

먼저 [해안 가이드](../../../../docs/guides/rendering/shore.ko.md)에서 필요한 절만 고른다. `#ground`는 지형과 조명, `#water`는 구름과 물, `#resolve`는 보간 방식의 교체를 다룬다.

- [해안의 makeShore](../../../../examples/rendering/water/shore.ts)에서 유지할 구성을 찾는다. `shore@base`와 `shore@default`를 비교한 뒤 두 보간을 함께 둔 `shore@both`에서 어떤 자원에 동시에 쓰는지 확인한다.
- [전용 출력 장면](../../../../examples/passage/scene.ts)에 복원을 추가하려면 입력이 선언됐는지, 그 값을 누가 쓰는지를 따로 확인한다. `passage@temporal`과 `passage@frame-temporal`의 첫 거부가 달라지는 이유를 추적한다.
- `terrain` 호출 검색에는 공통 함수를 공유하는 `calm`도 나온다. [변형 입력](../../../../examples/rendering/water/checks.ts)에서 `shore@open`은 지형을 끄고 기본 보간을 유지한다. 지형 없이 시간축 복원을 쓰려면 `makeShore({ ground: false, resolve: 'temporal' })`을 별도로 검증한다. [렌더링 검증](../verification/rendering.md)에서 관측 범위를 대조한다.

### 암초와 반사광이 어긋나거나 해안이 흰 띠가 될 때

- D22의 [해안 지도](../../../../examples/rendering/basalt/shore.ts)는 섬의 높이와 실제 제출할 암초 삼각형을 같은 좌표에 놓고 위에서 가장 높은 면을 고른다. 한 텍셀은 1m다. R에 수면 위 높이, G에 육지까지의 근사 거리, B에 낮은 태양 방향의 차폐 높이를 담는다. [경계 시험](../../../../examples/rendering/basalt/shore.test.ts)처럼 중첩된 암초, 양지와 그늘, 지도의 양 끝을 함께 확인한다.
- `mapIsland`가 한 번 쓴 `shoreMap`을 `atmosphere`의 [바다 셰이더](../../../../examples/rendering/basalt/light.ts)가 읽는다. 물결로 반사 방향과 포말 위치를 흔들고 그늘에서는 반짝임을 약하게 한다. 3번에서 암초 옆의 반사광을 보고 4번으로 이동하며 포말이 해안에 붙어 있는지 확인한다.
- 이 근사는 고정 지형, 해수면 0m와 고정 태양을 전제로 한다. 지형이 바뀌면 세 채널을 다시 만들고, 수위나 광원을 움직일 때는 거리와 차폐의 갱신 조건을 선언한다. 움직이는 물체의 반사는 별도 경로가 필요하다.
