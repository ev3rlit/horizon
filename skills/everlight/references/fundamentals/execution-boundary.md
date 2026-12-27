---
id: fundamentals/execution-boundary
kind: fundamental
parent: fundamentals
title: 실행 경계 정하기
summary: 상태 갱신과 외부 효과의 책임을 나눠 중복 실행을 막는다.
related: [patterns/periodic-effect]
---

입력, 유효성 판단, 상태 확정, 외부 효과를 차례로 짚어 본다. 호스트가 입력을 받고 시간을 전진시키더라도 비용과 지급량을 엔진과 호스트 양쪽에서 계산하지 않는다. 거부 시 확정되지 않은 효과를 재생하지 않는다.

렌더링에서 자원의 선언, 자원에 실제로 쓰는 패스, 명령 제출, 화면 측정은 서로 다른 사건이다. 각 경계에서 받는 값과 관측 방법을 명시한다. 컴파일이 끝난 시점에 화면을 보았다고 보고할 수는 없다.
