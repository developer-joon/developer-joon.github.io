---
title: 'Nextick, 연휴 전에 App Store 심사에 들어갔다'
date: 2026-12-22 09:00:00 +0900
categories: ["수익실험"]
description: 'Nextick을 App Store 심사에 제출했다. 제출까지 한 일과 연말 심사 일정, 2027년 1월 12일 마감인 새 연령 등급 질문을 정리한다.'
tags: [Nextick, 앱개발, 1인개발, AppStore, 앱심사, 연령등급]
featured_image: 'https://picsum.photos/seed/2026-12-22-nextick-app-store-review/1600/900'
---

![Nextick, 연휴 전에 App Store 심사에 들어갔다](https://picsum.photos/seed/2026-12-22-nextick-app-store-review/1600/900)

원래 Nextick은 연말 연휴가 끝난 뒤에 App Store에 제출할 계획이었다. 계획을 바꿔 연휴 전에 제출했고, 지금은 심사를 기다리고 있다. 제출까지 한 일과 심사 기간에 알아 둘 일정을 정리해 둔다.

## 제출까지 한 일

| 단계 | 상태 |
|------|------|
| iPhone·Apple Watch 앱과 알림 흐름 개발 | 완료 |
| 푸시 알림 테스트 | 완료 |
| 카카오·Google·Apple 로그인 연동 | 완료 |
| 설계 로드맵 7단계 중 6단계 구현 | 완료 |
| TestFlight 테스트 | 완료 |
| App Store 심사 제출 | 완료 |
| 심사 결과 | 기다리는 중 |

푸시 알림 테스트와 소셜 로그인 작업은 [지난 글](/blog/nextick-push-test-social-login)에 정리했다. 로그인은 TestFlight 빌드로 실제 iPhone에서 Apple, 카카오, Google 각각 새 계정으로 가입되는 것을 확인했다.

로드맵의 마지막 7단계인 작성 가이드와 광고는 아직 구현하지 않았다. 광고가 Nextick의 수익 모델이라, 이 단계가 끝나야 수익 실험을 시작할 수 있다.

## 연말 심사 일정

Apple은 해마다 크리스마스 전후 며칠 동안 App Store Connect에서 신규 앱과 업데이트 제출을 받지 않아 왔다. 이 기간에도 다른 App Store Connect 기능은 쓸 수 있다고 안내해 왔다. 다만 올해 공지는 아직 확인하지 못했다. 정확한 날짜는 Apple Developer 뉴스 페이지에서 확인해야 한다.

연말에는 제출이 몰려 심사가 평소보다 오래 걸릴 수 있다. 심사에서 거절되면 연휴 기간에는 수정본을 바로 다시 올리지 못할 수도 있다.

## 새 연령 등급 질문: 2027년 1월 12일까지

Apple은 2026년 11월 16일부터 App Store Connect 연령 등급 설문에 새 질문 두 개를 추가했다.

- **위치 공유(Shared Location)**
- **데이팅·관계(Dating and Relationships)**

모든 앱은 **2027년 1월 12일까지** 이 질문에 답해야 한다. 새 앱을 제출하거나 업데이트를 올릴 때, 또는 연령 등급 설문을 수정할 때 함께 답하게 된다. 브라질에서는 현지 규정에 따라 위치 공유는 A16, 데이팅·관계는 A18 등급이 적용된다.

Nextick은 이번이 첫 제출이라 새 질문이 들어간 설문으로 연령 등급을 설정하게 된다. 함께 심사를 기다리고 있는 꼬리노트도 다음 업데이트를 올릴 때 이 질문에 답해야 한다.

## 다음 일

1. 심사 결과 확인. 거절되면 사유와 대응을 기록한다.
2. 로드맵 7단계(작성 가이드, 광고) 구현
3. 출시 후 AdMob 광고 모델 검증

아직 출시 전이고 매출은 없다. 심사 결과가 나오면 이어서 기록하겠다.

## 참고

- [Apple Developer: Upcoming new age rating content descriptors in App Store Connect](https://developer.apple.com/news/?id=yxkh08us)
- [Apple Developer: App Store Connect holiday schedule](https://developer.apple.com/news/?id=83m4plrb)
