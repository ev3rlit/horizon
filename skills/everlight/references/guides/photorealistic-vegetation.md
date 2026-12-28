---
id: guides/photorealistic-vegetation
kind: guide
parent: guides
title: 근접 잎과 숲의 빛
summary: 표면 조직, 역광, 바람과 원경 수관의 연속성을 맞춘다.
keywords: [photorealistic vegetation, natural lighting, foliage, leaf detail, backlighting, grass, canopy, wind, 나뭇잎, 햇빛, 식생]
related: [patterns/distance-representation, verification/vegetation-regression]
guideRefs: [rendering/wilderness#appearance]
tests: [examples/rendering/meadow/tissue.test.ts, examples/rendering/meadow/shoots.test.ts, examples/rendering/meadow/tillers.test.ts, examples/rendering/meadow/crowns.test.ts]
---

초근접·눈높이·상공에서 같은 군락을 읽는다. 남길 단서는 잎의 윤곽, 빛에 비친 조직, 잎과 지면의 접촉, 빈틈이다.

- 근접 풀은 뿌리를 고정하고 굽힘·끝 폭·중앙맥·마른 부분을 분리한다. [표면 조직](../../../../examples/rendering/meadow/tissue.ts)은 모양을 바꾸지 않고 하이라이트를 달리할 때 쓴다. 넓은 잎은 [접힘과 투과광](../../../../examples/rendering/meadow/shoots.ts)을 옆·역광에서 확인한다.
- 수목은 나이·가지·수관 변이를 군락에 맞춘다. 줄기, 가지, 잎자루가 끊어지지 않게 부모 변형을 전파하고 근접 잎과 원거리 수관에 동일한 월드 바람을 준다. 모든 잎이 같은 위상으로 흔들리는지 확인한다.
- [광원 투영](../../../../examples/rendering/meadow/sun.ts)과 [대기](../../../../examples/rendering/meadow/air.ts)의 방향을 맞춘다. D21의 그늘 패턴은 고정이며 숲의 산란은 근거리 깊이 표본을 이용한 근사다. 새 장면에서 움직이는 구름을 쓴다면 광원과 땅에 같은 차폐 값을 전달한다.
- D21은 `Space`로 멈추고 `L`로 햇살만, `G`로 바람만 바꾼다. 카메라 2·9에서 근접 조직을, 3·6에서 그늘의 공간적 연속성을 비교한다.
