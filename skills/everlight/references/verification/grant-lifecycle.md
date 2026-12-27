---
id: verification/grant-lifecycle
kind: verification
parent: verification
title: 능력의 수명과 지급
summary: 한 번만 부여하고 회수 후 이전 핸들이 거부되는지 시험한다.
related: [guides/resource-gathering]
tests: [examples/deskwar/gather.test.ts, tests/everlight-skill-gameplay.test.ts]
---

루트에서 [채집 대조](../../../../examples/deskwar/gather.test.ts)와 [장착·해제 시험](../../../../tests/everlight-skill-gameplay.test.ts)을 실행한다.

```sh
node --import tsx --test examples/deskwar/gather.test.ts tests/everlight-skill-gameplay.test.ts
```

- 진입·유지·이탈·재진입에서 핸들이 유지·회수·재발급되는지 확인한다. 같은 명령을 반복하거나 거리만 경계에 도달해도 확인한다.
- 기본 수입을 뺀 증가분을 비교한다. 속박 중 또는 회수한 뒤에는 지급이 없어야 한다.
- 같은 액터의 다른 출처와 두 번째 액터를 함께 둔다. 해제한 장비의 핸들만 거부돼야 한다.

과제에 맞게 추가한 코드도 그 코드가 속한 프로젝트의 타입 검사와 시험을 따로 실행한다.
