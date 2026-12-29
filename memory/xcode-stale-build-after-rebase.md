---
name: xcode-stale-build-after-rebase
description: 리베이스 뒤 "Cannot find X in scope"는 프로젝트 파일이 아니라 낡은 빌드 캐시 때문일 수 있다
type: Xcode
---

리베이스 뒤 새 파일에서 `Cannot find 'X' in scope`가 나면 프로젝트 파일이 깨진 것처럼 보이지만, 낡은 DerivedData가 원인인 경우가 있다.

**적용:** 순서대로 본다.
1. `plutil -lint project.pbxproj`, 충돌 표시, 중복 ID
2. 그 파일이 타깃의 Sources까지 등록되어 있는지
3. 모두 정상이면 Xcode를 끄고 DerivedData의 `Build/`와 `Index.noindex/`만 지운다. `SourcePackages/`는 남겨 패키지를 다시 받지 않게 한다.
