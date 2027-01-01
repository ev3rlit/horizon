# Virtualized Field System

**개정 제안 · 2027-01-01**　[피처 목록](../README.md) · [결정 이력](../../records/history.ko.md#virtualized-field)

**가상화된 필드를 공통 기반으로 삼아 Radiance, Matter, Particle, Physics, Cloud와 Volumetric Field를 발전시킨다.** 각 도메인은 자기 상태와 변화 법칙을 맡는다. 다른 도메인은 필요한 위치·시각·정밀도를 지정해 그 상태를 읽고, 상태를 바꿀 때는 누가 무엇을 주고받는지 선언한다.

바람에 일어난 모래를 가까이서는 알갱이로, 멀리서는 먼지로 본다. 머리 위로 구름이 지나가면 먼지를 통과하는 빛이 달라진다. 카메라가 돌아서도 모래는 계속 가라앉는다. [여섯 도메인의 역할](proposal.ko.md#domains)과 [이 과정을 함께 검증하는 방법](proposal.ko.md#acceptance)을 제안서에 정리했다.

| 문서 | 내용 |
| --- | --- |
| [개정 제안서](proposal.ko.md) | [엔진의 역할 분담](proposal.ko.md#s4) · [읽기와 상태 변경](proposal.ko.md#s10) · [P0~P4](proposal.ko.md#s27) · [검증 기준](proposal.ko.md#s28) |
| [첨부 원문](original.ko.txt) | 사용자가 제공한 파일의 바이트를 그대로 보존한 사본 |
| [아키텍처와 구현 리뷰](review.ko.md) | 현재 기능과 겹치는 부분, 도메인별 책임, 설계에서 먼저 풀 문제와 권장 순서 |
| [CPU 검산과 재현 방법](verification.ko.md) | 이류·안개·기울기·관측·타일·시계·입자 수의 검산과 [구름·대기 시험](verification.ko.md#cloud) |

### 첫 검증 순서

1. **공통 규칙**　P0부터 원본의 소유자, 단위와 좌표, 관측 범위, 시간과 보존 의무를 정한다. 기존 Field·Operation·Execution·Observation·Virtualized Representation을 재사용한다.
2. **안개와 빛**　같은 소광장을 읽더라도 광선이 끝나는 깊이에 따라 필요한 정밀도가 달라진다. 가시성 판정이 바뀌는 경계에서 검증한다.
3. **모래와 접촉**　입자 수와 표시 해상도를 바꾸고 화면을 비운 뒤에도 지표와 공중의 물질량, 퇴적 위치, 저장 후의 상태가 일치하는지 확인한다.

도메인 확장 방향과 첫 리뷰의 권고를 반영한 문서다. 구체적인 API, 수치해법, 장치별 성능 목표는 후속 통합 설계에서 정한다. 현재 검산 결과는 기존 엔진에 한정된다.
