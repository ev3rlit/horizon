---
id: patterns/conditional-grant
kind: pattern
parent: patterns
title: 조건부 부여와 회수
summary: 조건의 소유자마다 부여한 핸들을 하나만 유지한다.
keywords: [착용, 장착, 해제, 회수, grant, revoke]
related: [patterns/periodic-effect, verification/grant-lifecycle]
guideRefs: [gameplay/gameplay#gather]
---

조건과 현재 보유 상태를 함께 판정한다. 보유의 단위는 **액터와 부여 출처의 쌍**이다.

| 조건 | 내 부여가 없음 | 내 부여가 있음 |
| --- | --- | --- |
| 허용 | 부여가 성공하면 핸들을 기억한다. | 기존 핸들을 그대로 쓴다. |
| 불허 | 아무것도 하지 않는다. | 실행 전에 회수하고 결과를 확인한다. |

[채집](../guides/resource-gathering.md)처럼 정의를 부여하는 곳이 하나이면 정의로 조회할 수 있다. 같은 능력을 장비 두 개가 줄 수 있으면 슬롯별로 자신이 부여한 핸들을 보관한다. 같은 정의 중 첫 번째를 무조건 회수하면 다른 장비의 효과를 끊을 수 있다.

발동이 거부돼도 보유 조건이 계속 참이면 다시 부여하지 않는다. 회수가 실패하면 원인을 확인하기 전에 핸들을 버리거나 새 부여를 쌓지 않는다. [수명 시험](../verification/grant-lifecycle.md)에서 조건 해제와 지급이 겹치는 틱을 확인한다.
