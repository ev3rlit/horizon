---
id: patterns/periodic-effect
kind: pattern
parent: patterns
title: 주기적인 효과
summary: 발동 가능 시점과 실제 지급을 구별하고 중복 지급을 검출한다.
keywords: [지급, 반복, cooldown, 주기]
related: [patterns/conditional-grant, verification/grant-lifecycle]
---

먼저 첫 지급이 즉시인지 한 주기 뒤인지, 중단 후 남은 시간이 유지되는지를 정한다. [보유 수명](conditional-grant.md)이 새로 시작돼도 액터에 걸린 재사용 대기 시간이 남을 수 있다. 조건을 껐다 켜서 대기 시간을 우회할 수 있는지 시험한다.

발동을 시도한 횟수, 성공 횟수, 실제 증분을 별도로 관찰한다. 다른 수입이 있으면 같은 시간 동안 명령 없이 진행한 대조군과 차이를 비교한다. 한 번의 성공으로 이미 선언된 효과가 적용됐다면 호스트에서 다시 더하지 않는다.
