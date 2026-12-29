---
name: uihostingcontroller-needs-addchild
description: UIHostingController는 view만 붙이지 말고 부모 뷰컨트롤러에 addChild로 등록한다
type: SwiftUI
---

`host.view`만 `addSubview`하면 화면은 보이지만, 다크 모드·글자 크기·안전 영역 변화와 생명주기 신호가 SwiftUI로 전달되지 않을 수 있다.

**적용:**
- 뷰컨트롤러 안: `addChild(host)` → `view.addSubview(host.view)` → `host.didMove(toParent: self)`
- 커스텀 `UIView` 안: `didMoveToWindow`에서 responder chain으로 가장 가까운 뷰컨트롤러를 찾아 등록하고, window가 `nil`이 되면 뗀다.
- `UIHostingConfiguration`은 목록 셀 전용이라 일반 뷰에는 쓰지 못한다.
