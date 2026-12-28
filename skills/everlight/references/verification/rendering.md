---
id: verification/rendering
kind: verification
parent: verification
title: 장면의 계획과 실행
summary: 선택한 변형이 만든 패스와 기록 장치에 실제 제출한 프레임을 구분한다.
related: [guides/coast, verification/gpu-frames]
tests: [examples/passage/composition.test.ts, packages/rendering/tests/shore.test.ts, tests/everlight-skill-coast.test.ts]
---

[입력 누락](../../../../examples/passage/composition.test.ts)과 [교체·생략·제출](../../../../packages/rendering/tests/shore.test.ts)을 같은 프로필끼리 대조한다.

```sh
npm --prefix examples/passage test
node --import tsx --test packages/rendering/tests/shore.test.ts tests/everlight-skill-coast.test.ts
```

첫 거부에서 진단 코드와 대상이 맞는지 확인한다. 성공한 계획에서는 예상한 패스의 존재와 제거를 함께 검사한다. [지형 없는 시간축 복원 시험](../../../../tests/everlight-skill-coast.test.ts)은 수면·구름과 복원 입력이 연결된 계획을 검사한다. 두 번째 프레임의 명령까지 기록한 입력은 지형이 있는 `shore@default`다. 잔상·노출 변화·프레임 비용을 말하려면 해당 기기와 그래픽 API에서 별도로 측정한다.
