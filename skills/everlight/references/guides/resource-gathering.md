---
id: guides/resource-gathering
kind: guide
parent: guides
title: 자원 채집
summary: 명령과 거리를 함께 판정해 채집 능력의 보유와 지급을 분리한다.
keywords: [채집, gather, 장비]
related: [patterns/conditional-grant, patterns/periodic-effect, verification/grant-lifecycle]
guideRefs: [gameplay/gameplay#gather]
exampleRefs: [deskwar/gather]
---

[게임플레이 가이드](../../../../docs/guides/gameplay/gameplay.ko.md)에서 `gameplay/gameplay#gather` 절을 연다. 부여·조회·회수의 공개 ID는 이 절의 `links[].apiRefs`에 있다.

- [전투 규칙의 act](../../../../examples/deskwar/battle.ts)에서 누가 어떤 명령을 받고 어디에 있어야 하는지 확인한다. 도착과 명령 변경은 각각 독립된 입력이다.
- [능력과 효과 선언](../../../../examples/deskwar/arsenal.ts)에서 대기 시간과 지급 대상을 확인한다. 채집자가 가진 능력이 본부의 재고를 바꾼다.
- [조건부 부여](../patterns/conditional-grant.md)를 장비에 재사용할 때는 명령과 거리를 장착 여부로 바꾸고, [지급 주기](../patterns/periodic-effect.md)는 해당 장비의 정책을 따른다.

```sh
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/gameplay#AbilitySystem.grant@instance'
node --import tsx packages/cli/src/main.ts describe example deskwar/gather@default,deskwar/gather@idle --json --read-only | node skills/everlight/scripts/brief.mjs
```

[검증 시나리오](../verification/grant-lifecycle.md)에서 보유와 지급을 독립적으로 확인한다.
