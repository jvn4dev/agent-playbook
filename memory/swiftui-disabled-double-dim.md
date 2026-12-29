---
name: swiftui-disabled-double-dim
description: '.disabled()가 이미 흐리게 만든다. 같은 조건으로 색까지 흐리면 두 번 흐려진다'
type: SwiftUI
---

SwiftUI `Button`에 `.disabled(조건)`을 걸면 라벨 전체가 자동으로 흐려진다. 같은 조건으로 글자색이나 배경색까지 흐린 값으로 바꾸면 두 효과가 곱해져 의도보다 더 투명해진다.

**적용:** `.disabled()`를 쓰면 색은 불투명한 값으로 고정한다. 흐리게 만드는 책임은 한 곳에만 둔다.
