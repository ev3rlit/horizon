# Everlight 렌더링

[설계](design.ko.md) · [진행 상황](progress.ko.md) · [제안서 원문](proposal.ko.md) · [결정 이력](../../../records/history.ko.md#렌더링) · [피처 목록](../../README.md) · [설계 헌법](../../../../rules/constitution/README.md)

**엔진 핵심 피처.** 렌더링 기술을 선언하고 합성하고 교체하고 관측할 수 있는 기반을 만들고, 그 위에 제안서의 P0–P4를 구현한다. 새 코드는 `packages/rendering/`에 둔다.

## 범위

제안서의 P0부터 P4까지 모두 구현한다. 마일스톤 번호(`M01`–`M31`)는 [제안서 18장](proposal.ko.md)의 번호다. 예전 데모 문서인 `REALTIME.md`의 번호와는 뜻이 다르다.

| 단계 | 마일스톤 | 내용 |
| --- | --- | --- |
| P0 | M01–M06 | 기능 계약과 IR, 렌더 그래프, GPU 자원, 셰이더 합성, 관측, 갱신 주기와 해상도 |
| P1 | M07–M11 | PBR과 HDR, IBL과 그림자, GPU Scene, 컬링, LOD와 Depth Impostor |
| P2 | M12–M20 | 환경 Field, 지형과 배치, 대기, 구름, 안개, 물, 시간축 렌더링, 후처리 |
| P3 | M21–M26 | 날씨와 파티클, 식생, 표면 변형, AO와 GI, 반사, 체적광 |
| P4 | M27–M31 | 월드 분할, 스트리밍, Virtual Texture, Virtual Geometry와 HLOD, 적응형 품질 |

## 모호한 부분을 정하는 방법

제안서와 헌법으로 정해지지 않는 부분은 널리 쓰이는 3D 렌더링 기술의 공개 자료를 따른다. Unreal Engine, Unity, Houdini, NVIDIA의 문서와 발표가 기준이다. 선택한 방식과 출처를 이 폴더에 남긴다.

## 지키는 조건

- WebGPU와 WebGL 2를 모두 지원하고, 다른 백엔드를 추가할 수 있게 한다. 기능 계약에는 특정 그래픽 API의 개념을 넣지 않는다.
- 예전 렌더러의 화면이나 월드 스키마에 맞추지 않는다. 알고리즘과 실패 기록은 참고한다.
- 성능은 측정한 값만 적는다. 측정하지 못한 것은 못했다고 적는다.
