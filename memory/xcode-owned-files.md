---
name: xcode-owned-files
description: Xcode가 켜져 있을 때 Package.resolved를 밖에서 고치면 되덮인다
type: Xcode
---

Xcode가 켜져 있는 동안 `Package.resolved`를 밖에서 고치면 메모리에 있던 내용으로 되덮는다. 이 파일은 워크스페이스와 프로젝트 안에 **두 개** 있을 수 있고, 한쪽만 고치면 다른 쪽에서 되살아난다.

**적용:** 버전을 고정하려면 `project.pbxproj`에 정확한 버전 요구를 넣는다. 이쪽은 항상 입력으로 읽힌다. 파일을 직접 고쳐야 하면 Xcode를 끄고 두 곳을 모두 고친다.
