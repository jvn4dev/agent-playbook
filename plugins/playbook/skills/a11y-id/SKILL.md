---
name: a11y-id
description: iOS 화면에 UI 자동화(Appium, XCUITest)용 accessibilityIdentifier를 붙인다. `a11y-id <기능·화면·티켓>`으로 사용하고, 인자가 없으면 현재 브랜치가 바꾼 화면이 대상이다. 이름 규칙대로 상수를 만들어 뷰에 붙이고, 검사 스크립트를 돌리고, QA에 넘길 등록표 CSV를 만든다. "접근성 ID 붙여줘", "테스트 자동화 ID 추가" 같은 요청에 사용. 빌드·커밋·푸시는 하지 않는다.
---

# a11y-id: UI 자동화용 접근성 ID 붙이기

QA는 등록표의 ID를 그대로 선택자로 쓴다. 그래서 ID는 화면 문구, 상태, 순서가 바뀌어도 그대로여야 하고, 누가 만들어도 같은 모양이어야 한다.

팀에 이미 이름 규칙이나 어휘표가 있으면(`.agents/profile.md`, 저장소 문서) 그것을 따른다. 없으면 아래 규칙을 쓴다.

## 이름

`{screen}.{section}.{control}[.{key}]`

- 영문과 숫자만 쓰고 각 자리는 lowerCamelCase다. 구분자는 마침표 하나다.
- `screen`은 화면 하나다. 시트와 팝업도 자기 이름을 가진다. 루트는 `{screen}.root`, 바깥 어두운 영역은 `{screen}.dimArea`.
- `control`은 `{무엇}{역할}`이다. 역할은 Button, Tab, Option, Swatch, Toggle, Slider, Field, Picker, Cell, Handle, Area, Link, Label 중 하나다.
- `key`는 목록 항목을 가르는 고정값이다. enum 케이스 이름, 서버 ID, 저장된 항목 ID 순으로 고른다. 화면에 보이는 순서 번호는 고정된 목록에서만 쓴다.
- **화면 문구와 상태(선택됨, 읽음)를 이름에 넣지 않는다.** 문구는 label로, 상태는 트레잇과 value로 내보낸다.
- 한 화면에서 ID가 겹치지 않는다. 같은 컴포넌트가 두 번 나오면 section으로 가른다.

## 순서

1. **대상 화면을 정한다.** 이미 ID가 붙은 화면은 `grep -rn "accessibilityIdentifier"`로 걸러 낸다.
2. **뷰를 끝까지 읽고 붙일 요소를 적는다.** 누를 수 있는 것 전부, 결과를 판정해야 하는 글자(개수, 상태, 안내), 화면·시트·팝업 루트. 장식 이미지와 구분선은 뺀다.
3. **상수 파일 하나에 ID를 모은다**(예: `A11yID.swift`). 고정 ID는 `static let`, key가 있으면 `static func`. 뷰에 문자열을 직접 쓰지 않는다.
4. **뷰에 붙인다.** 여러 화면이 쓰는 컴포넌트는 화면 이름을 파라미터로 받는다. 앱 전역 컴포넌트는 옵셔널(`nil`이면 변화 없음), 한 기능 안의 컴포넌트는 필수로 둬서 빠뜨린 호출부를 컴파일러가 잡게 한다.
5. **검사한다.** `python3 <이 스킬 폴더>/scripts/check_a11y_ids.py --file <상수 파일> --base <base ref>`. 문법, 중복, 직접 쓴 문자열을 본다. 바뀐 파일만 린트한다.
6. **등록표를 만든다.** 같은 명령에 `--csv <경로>`를 더하면 새 ID의 뼈대 행이 나온다. key의 출처, 상태, 뷰, 파일, 비고를 채운다. 이름 앞부분을 파라미터로 받는 행은 쓰는 화면마다 풀어 쓴다.
7. **요청받으면 실제 트리로 확인한다.** `verify-ios-sim`으로 띄우고 `ui raw`의 `AXUniqueId`와 `AXValue`를 등록표와 대조한다.
8. **보고한다.** 붙인 화면과 ID 수, 등록표 경로, 붙이지 못한 요소와 이유, 빌드하지 않았다는 사실.

## 무엇에 어떻게 붙이나

| 요소 | 방법 |
| --- | --- |
| 글자가 있는 `Button`, 표준 `Toggle`·`TextField`·`Slider` | `.accessibilityIdentifier(id)` |
| 아이콘만 있는 버튼 | ID + `.accessibilityLabel` |
| `onTapGesture`만 붙은 뷰 | `.accessibilityElement(children: .ignore)` + `.isButton` 트레잇 + ID + label |
| 탭, 선택지, 필터 | ID + 선택되면 `.accessibilityAddTraits(.isSelected)` |
| 상태가 있는 버튼과 셀 | ID + `.accessibilityValue("unread")`처럼 고정된 영문 낱말 |
| 화면·시트 루트 | `.accessibilityElement(children: .contain)` + ID |
| UIKit | `isAccessibilityElement = true` + identifier, label, traits |

## 함정

- `Button` 라벨 안쪽 요소에 붙인 ID는 사라진다. 버튼이 자식을 하나로 합친다. 안쪽 숫자를 판정해야 하면 버튼의 value로 내보낸다.
- 묶음 뷰에 `.accessibilityIdentifier`만 붙이면 그 ID가 안쪽 요소로 내려가 자식의 ID를 덮는다. `.contain`을 함께 쓴다.
- 겹쳐 그린 두 면(뒤집히는 카드)은 `opacity(0)`이어도 둘 다 트리에 남는다. 보이는 면에만 ID를 준다.
- `isUserInteractionEnabled = false`인 UIKit 뷰는 트리에서 빠진다.
- 시스템 알럿, 공유 시트, 사진 선택기, 결제 시트, 광고 SDK, 웹뷰 안쪽에는 붙일 수 없다. 등록표에 넣지 않는다.
- 이미 자동화가 쓰는 ID는 이름을 바꾸지 않는다. 바꿔야 하면 먼저 알린다.
