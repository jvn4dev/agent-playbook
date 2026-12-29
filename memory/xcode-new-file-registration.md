---
name: xcode-new-file-registration
description: 새 파일은 동기화 그룹이 아니면 직접 등록해야 하고, xcodeproj gem은 동기화 그룹 예외를 지울 수 있다
type: Xcode
---

폴더 동기화 그룹이 아닌 곳에 만든 `.swift` 파일은 프로젝트에 자동으로 들어가지 않는다. 등록하기 전까지 편집기가 `Cannot find type` 류의 진단을 쏟아내지만 코드 오류가 아니다.

**적용:**
- 새 파일을 만들었으면 `grep -c "<파일명>" project.pbxproj`로 등록 여부를 확인하고 반드시 보고한다.
- `xcodeproj` gem은 Xcode를 끄고 쓴다. 먼저 바꿀 목록만 출력해 보고 적용한다.
- gem이 저장하면서 동기화 그룹의 예외 목록을 지우면 `Multiple commands produce Info.plist` 오류가 난다. diff에 그런 삭제가 있으면 커밋하지 않는다.
- 되돌리기 전에 그 변경이 내 것인지 확인한다. 사용자가 Xcode에서 바꾼 것일 수 있다.
