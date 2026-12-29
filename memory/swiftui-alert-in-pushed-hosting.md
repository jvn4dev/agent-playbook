---
name: swiftui-alert-in-pushed-hosting
description: push한 UIHostingController 안의 .alert(isPresented:)가 iOS 26에서 화면 갱신을 멈추게 할 수 있다
type: SwiftUI
---

`UINavigationController`에 push한 `UIHostingController` 안에서, 화면 전체가 관찰하는 객체의 `@Published` 값에 `.alert(isPresented:)`를 묶으면 iOS 26에서 `AttributeGraph: cycle detected`가 생기고 body가 다시 그려지지 않을 수 있다. 상태는 바뀌는데 화면이 그대로여서 상태 전달 문제처럼 보인다.

**이유:** 증상(화면 전환 실패)과 원인(다른 알럿이 만든 순환)이 기능적으로 무관해서 코드만 보면 연결되지 않는다.

**적용:**
1. 상태는 바뀌는데 화면이 안 바뀌면 콘솔에서 `AttributeGraph: cycle detected`부터 찾는다.
2. body를 최소로 줄였다가 하나씩 되돌려 원인을 좁힌다.
3. 순환을 만드는 알럿은 최상단 뷰컨트롤러에서 명령형으로 띄운다.
