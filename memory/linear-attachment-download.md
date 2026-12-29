---
name: linear-attachment-download
description: Linear 첨부는 응답의 서명 주소를 그대로 바로 받는다. 5분이면 만료된다
type: 협업
---

Linear 티켓 본문의 이미지와 영상 주소는 서명이 붙어 있어 로그인 없이 `curl`로 받을 수 있고, 약 5분 뒤 만료된다.

**이유:** 서명을 손으로 옮겨 적다 한 글자를 틀려 401이 났고, 이것을 "로그인이 필요하다"로 잘못 읽어 한참 돌아갔다.

**적용:** 티켓을 읽은 직후 응답의 주소를 그대로 써서 받는다. 401이면 오타와 만료를 먼저 의심한다. macOS에 `ffmpeg`가 없으면 AVFoundation `AVAssetImageGenerator`로 프레임을 뽑아 본다.
