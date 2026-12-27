# everlight-engine

게임 규칙을 선언하고 합성하고 실행하는 엔진 코어입니다. 화면, 데스크톱 앱과 그래픽 API를 가져오지 않습니다. 사용법은 [코어 문서](../../docs/guides/architecture/core.ko.md)와 [함수 합성으로 게임 만들기](../../docs/guides/language/composition.ko.md)에 있습니다.

이 폴더에는 소스만 있습니다. 배포 이름과 공개 경로는 저장소 루트의 [package.json](../../package.json)이 정하고, [tsconfig.core.json](../../tsconfig.core.json)이 `src/`를 `dist/core/`로 컴파일합니다. 테스트는 루트의 `tests/`에 있습니다.

[카메라·월드 관측·시퀀서·시네마틱](src/cinematic/README.md)은 기본 엔진에 포함됩니다. 테이크 편집과 파일 출력은 [제작 패키지](../cinematic-production/README.md)에서 제공합니다.

```sh
npm run build:core
npm test
```
