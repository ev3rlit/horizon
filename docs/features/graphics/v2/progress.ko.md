# Rally 07 · 03 Ultra 구현 기록

[계약](contract.ko.md) · [통합 인수 기준](acceptance.ko.md) · [그래픽스](architecture.ko.md) · [모델링](../../procedural-modeling/architecture-v4.ko.md)

## P0 · 변경 전 대조

`main` `9c1b89ac`의 새 워크트리에서 Node 24.18.0으로 [준비와 비교](verification/rally-07.ko.md)를 실행했다. [결과](verification/03/baseline.json)의 네 윤곽, 기본·편집 GLB와 이동 600쌍이 기존 값과 일치했다. 자동 축소 201회, 선택 27,000건 일치, 최대 1px다.

기존 `capture`와 공용 `withGpuPage`가 한 프로세스에서 같은 잠금을 중복 획득해 최초 브라우저 진입 전에 중단됐다. 반납을 확인하고 `83638647`에서 단일 획득으로 수정했다. 잠금과 회귀 시험 15개 통과 후 단독 실행을 확인하고 [WebGL 2 10장](verification/03/before.json)을 새로 촬영해 모든 PNG 지문을 대조했다. 아래는 그중 한 장이다. 전체 촬영표와 04 측정은 별도다.

![기준 전방 ¾](verification/03/m0r0.png)

검수용 실차·시편 RAW, 회색 카드·구와 촬영 보정, 독립 보류 환경은 미확보다. 공개 HDRI는 조명 개발 자료로만 쓴다. 사진 적합 판정은 보류한다.
