---
id: guides/photorealistic-vegetation
kind: guide
parent: guides
title: 근접 잎과 숲의 빛
summary: 표면 조직, 역광, 바람과 원경 수관의 연속성을 맞춘다.
keywords: [photorealistic vegetation, natural lighting, foliage, leaf detail, backlighting, grass, canopy, wind, plume coverage, alpha coverage, silk, 나뭇잎, 햇빛, 식생, 이삭, 피복률]
related: [patterns/distance-representation, verification/vegetation-regression, guides/basalt-reach]
guideRefs: [rendering/wilderness#appearance, rendering/basalt#coverage]
exampleRefs: [vast-wilderness, basalt-reach]
tests: [examples/rendering/meadow/tissue.test.ts, examples/rendering/meadow/shoots.test.ts, examples/rendering/meadow/tillers.test.ts, examples/rendering/meadow/crowns.test.ts]
---

초근접·눈높이·상공에서 같은 군락을 읽는다. 남길 단서는 잎의 윤곽, 빛에 비친 조직, 잎과 지면의 접촉, 빈틈이다.

- 근접 풀은 뿌리를 고정하고 굽힘·끝 폭·중앙맥·마른 부분을 분리한다. [표면 조직](../../../../examples/rendering/meadow/tissue.ts)은 모양을 바꾸지 않고 하이라이트를 달리할 때 쓴다. 넓은 잎은 [접힘과 투과광](../../../../examples/rendering/meadow/shoots.ts)을 옆·역광에서 확인한다.
- 수목은 나이·가지·수관 변이를 군락에 맞춘다. 줄기, 가지, 잎자루가 끊어지지 않게 부모 변형을 전파하고 근접 잎과 원거리 수관에 동일한 월드 바람을 준다. 모든 잎이 같은 위상으로 흔들리는지 확인한다.
- [광원 투영](../../../../examples/rendering/meadow/sun.ts)과 [대기](../../../../examples/rendering/meadow/air.ts)의 방향을 맞춘다. D21의 그늘 패턴은 고정이며 숲의 산란은 근거리 깊이 표본을 이용한 근사다. 새 장면에서 움직이는 구름을 쓴다면 광원과 땅에 같은 차폐 값을 전달한다.
- D21은 `Space`로 멈추고 `L`로 햇살만, `G`로 바람만 바꾼다. 카메라 2·9에서 근접 조직을, 3·6에서 그늘의 공간적 연속성을 비교한다.

### 역광에서 이삭에 톱니가 보일 때

1. D22의 2번에서 `Space`로 시각을 고정하고 `B`로 바람만 바꾼다. [이삭의 접합점](../../../../examples/rendering/basalt/plumes.ts)은 줄기와 이삭이 같은 위치에서 폭만 달리 쓰도록 정점을 나눈다. 뿌리마다 이삭 네 형태, 휨과 방향을 바꿔도 반복이 보이면 윤곽을 먼저 비교한다.
2. [이삭 아틀라스](../../../../examples/rendering/basalt/materials.ts)의 각 밉에서 RGB에 알파를 미리 곱한다. `silk`는 표본의 RGB를 `max(.08, sample.a)`로 나누고 알파가 0.195 미만인 조각을 버린다. 나머지 피복률은 `radiance.a`에 남겨 [최종 필터](../../../../examples/rendering/basalt/light.ts)가 주변 네 표본의 대비와 함께 읽는다. 중간 패스에서 알파를 1로 덮으면 이 단서가 사라진다.
3. 4번으로 같은 군락에 접근하며 빈틈과 이중 윤곽을 따로 확인한다. D22는 개별 잎 폭을 8~12.5m에서 줄이고 군락 하부를 6~11.5m, 이삭을 18~30m에서 채운다. 새 장면에서는 투영한 폭과 노출을 기준으로 [교대 구간](../patterns/distance-representation.md)을 다시 정한다. 극근접에 남는 리본 윤곽은 따로 기록한다.
