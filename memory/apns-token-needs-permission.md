---
name: apns-token-needs-permission
description: 'iOS 26.6 실측: 알림 권한을 묻기 전에는 APNs 토큰 콜백이 오지 않았다'
type: iOS
---

iOS 26.6 실기기에서 알림 권한이 `notDetermined`일 때 `registerForRemoteNotifications`의 토큰 콜백이 70초 넘게 오지 않았고, 허용 직후 1~2초 안에 왔다(2026-09, 4회 재현). "토큰은 권한과 무관하다"는 통념과 다르다.

**적용:** 권한을 늦게 묻는 앱은 그 전까지 푸시 토큰이 없다고 보고 설계한다. 푸시 토큰이 있어야 이벤트를 보내는 SDK라면 권한 전 이벤트가 사라지지 않는지 확인한다.
