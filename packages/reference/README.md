# @everlight/reference

실시간 렌더러와 대조할 기준 이미지를 CPU에서 계산하는 패스 트레이서입니다. 저장소 안에서만 쓰는 비공개 패키지입니다. 렌더링 방정식의 구현 순서와 검증 기준은 [개발 계획](../../docs/roadmap/reference.ko.md)에, 실험과 재현 명령은 [독립 통로 장면](../../docs/guides/studies/worlds/reference.ko.md)에 있습니다.

`src/`는 파일을 읽거나 쓰지 않습니다. 렌더 결과를 저장하고 Cycles와 비교하는 도구는 [`scripts/reference/`](../../scripts/reference/)에 있습니다. 삼각형 목록 대신 별도의 가속 구조를 쓰는 장면은 [`record`](../../scripts/reference/record.ts)에 `Assembly`로 넘깁니다. [Polar Relay](../../examples/studio/scripts/reference/polar/record.ts)가 그 예입니다.

```sh
npm run test:reference
npm run reference -- --scene=walkway --mode=path
```
