---
id: guides/coast
kind: guide
parent: guides
title: 해안 렌더링
summary: 지형과 수면의 조건을 바꾸거나 시간축 복원을 추가할 때 입력과 교체 대상을 확인한다.
keywords: [해안, 검은 모래, 체적 구름, 시간축, scene.resolved]
related: [fundamentals/execution-boundary, verification/rendering]
guideRefs: [rendering/shore#ground, rendering/shore#water, rendering/shore#resolve]
exampleRefs: [rendering/water/shore, rendering/water/calm, passage]
---

먼저 [해안 가이드](../../../../docs/guides/rendering/shore.ko.md)에서 필요한 절만 고른다. `#ground`는 지형과 조명, `#water`는 구름과 물, `#resolve`는 보간 방식의 교체를 다룬다.

- [해안의 makeShore](../../../../examples/rendering/water/shore.ts)에서 유지할 구성을 찾는다. `shore@base`와 `shore@default`를 비교한 뒤 두 보간을 함께 둔 `shore@both`에서 어떤 자원에 동시에 쓰는지 확인한다.
- [전용 출력 장면](../../../../examples/passage/scene.ts)에 복원을 추가하려면 입력이 선언됐는지, 그 값을 누가 쓰는지를 따로 확인한다. `passage@temporal`과 `passage@frame-temporal`의 첫 거부가 달라지는 이유를 추적한다.
- `terrain` 호출 검색에는 공통 함수를 공유하는 `calm`도 나온다. [변형 입력](../../../../examples/rendering/water/checks.ts)에서 `shore@open`은 지형을 끄고 기본 보간을 유지한다. 지형 없이 시간축 복원을 쓰려면 `makeShore({ ground: false, resolve: 'temporal' })`을 별도로 검증한다. [렌더링 검증](../verification/rendering.md)에서 관측 범위를 대조한다.
