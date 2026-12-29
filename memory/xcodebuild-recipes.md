---
name: xcodebuild-recipes
description: 'xcodebuild에서 자주 틀리는 것: -sdk 금지, 파이프와 종료 코드, 테스트 호스트 불일치'
type: Xcode
---

- 워치 앱이 들어 있는 프로젝트는 `-sdk iphonesimulator`를 주면 워치 타깃까지 iOS SDK로 강제되어 `framework 'WatchKit' not found`로 실패한다. `-destination`만 준다.
- `xcodebuild … | tail`은 tail의 종료 코드를 돌려준다. 로그를 파일로 받고 `** BUILD SUCCEEDED **`를 찾는다.
- `Could not find test host`는 스킴의 Test 구성과 테스트 타깃의 `TEST_HOST`가 가리키는 앱 이름이 다를 때 난다. `-configuration`을 맞춰 준다.
- 시뮬레이터가 거부되면 테스트 번들의 배포 타깃보다 낮은 런타임인지 본다.
