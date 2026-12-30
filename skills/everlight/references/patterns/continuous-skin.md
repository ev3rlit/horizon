---
id: patterns/continuous-skin
kind: pattern
parent: patterns
title: 생물이 자라고 움직일 때 피부 연결을 유지하기
summary: 체형과 자세를 따로 합성하고 전신의 이음새, 얼룩과 털, 접지를 같은 순간에 확인한다.
keywords: [organic modeling, continuous skin, growth, growth animation, rest pose, skinning, fur attachment, 생물 모델링, 피부 연결, 성장, 성장 애니메이션, 관절, 접합부, 얼룩, 잔털]
related: [patterns/parametric-modeling, guides/live-canvas, verification/modeling]
guideRefs: [tools/live-runtime#giraffe, presentation/modeling#parts]
exampleRefs: [modeling/giraffe]
tests: [tests/progressive-castella-growth.test.ts, tests/progressive-castella-neck.test.ts, tests/progressive-castella-throat.test.ts, tests/progressive-castella-ears.test.ts, tests/progressive-castella-horns.test.ts, tests/progressive-castella-muzzle.test.ts, tests/progressive-castella-tail.test.ts]
---

한 부위가 따로 붙어 보이면 실루엣을 따라 전신을 훑는다. 기린이라면 턱과 뒷목에서 시작해 귀와 뿔 밑동, 볼과 주둥이, 목과 어깨, 앞뒤 다리, 꼬리 뿌리까지 같은 자세에서 확인한다. 눈·발굽처럼 재질이 달라지는 곳은 경계를 살리고, 움직일 때 뜨거나 파묻히는지 본다.

## 어느 시점에 연결할까

| 두 표면의 관계 | 합성 방법 | 기린에서 볼 곳 |
| --- | --- | --- |
| 같은 피부가 함께 휜다 | 겹치는 안쪽 면을 걷고 두 경계의 시작점과 순서를 맞춰 `modeling.bridgeLoops`로 잇는다. 밑동은 함께 움직이고 끝으로 갈수록 독립적으로 움직이게 한다. | [어깨와 다리](../../../../examples/procedural-modeling/castella/limbs.ts), [귀와 뿔](../../../../examples/procedural-modeling/castella/temples.ts) |
| 양쪽이 다른 축으로 돌거나 비율이 달라진다 | 경계 정점과 연결 순서는 기준 자세에서 정한다. 자세를 계산한 뒤 두 경계를 같은 좌표계로 옮기고 양쪽 표면에 접하는 곡면을 만든다. 축마다 배율이 다르면 법선에는 역전치 변환을 쓴다. | [턱 아래와 뒷목](../../../../examples/procedural-modeling/castella/throat.ts) |
| 재질이나 움직임을 따로 유지한다 | 맞닿는 위치와 표면 방향을 공유하거나 실제 표면에 뿌리를 고정한다. 소재에 따라 바뀌는 색과 결은 따로 조절한다. | [주둥이](../../../../examples/procedural-modeling/castella/muzzle.ts), [꼬리](../../../../examples/procedural-modeling/castella/tail.ts) |

무늬는 서로 맞닿는 표면에서 [같은 기준 자세의 좌표](../../../../examples/procedural-modeling/castella/coat.ts)로 읽는다. 잔털은 `modeling.surfaceSampler`로 처음에만 뽑고, 휘는 곳은 삼각형 번호와 무게중심 좌표를 이용해 [뿌리를 따라 움직인다](../../../../examples/procedural-modeling/castella/down.ts). 조립 도중 한쪽이 없을 때는 원래 표면을 남긴다. 모양이나 해상도가 바뀌면 연결과 털의 기준을 다시 계산한다.

## 성장과 보행을 함께 다루기

[기린의 성장 함수](../../../../examples/procedural-modeling/castella/growth.ts)는 `operation.pipe`로 나이에서 체형을 계산한다. 키, 팔다리 길이, 목 길이와 굵기, 얼굴 성숙도를 따로 둔다. 예를 들어 목이 얼굴에 비해 두꺼우면 같은 나이와 걸음에서 `adult.neckWidth`만 바꾸고, 머리 크기와 접지한 발의 위치가 그대로인지 확인한다.

[표시 단계](../../../../examples/procedural-modeling/castella/film.ts)에서는 매번 같은 원본에서 보행 자세, 성장 비율, 시선을 합성한 뒤 움직이는 경계를 잇는다. 재생 시각을 되감으면 같은 모습이 나와야 한다. [Live Canvas](../guides/live-canvas.md)에서 사용자가 바꾼 치수만 편집 이력에 남기고 [전신과 근접 화면을 검증](../verification/modeling.md)한다.
