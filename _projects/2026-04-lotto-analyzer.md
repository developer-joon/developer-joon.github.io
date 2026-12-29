---
title: '🎰 로또 자동 구매 & 분석 실험'
subtitle: '구매와 결과 확인 자동화를 검증하고 매주 운영하는 기록'
date: 2026-02-01 00:03:00
description: 동행복권 구매와 당첨 확인을 AI 에이전트로 자동화해 본 기록과, 스크립트로 바꿔 매주 운영하는 현황
featured_image: '/images/project-lotto-analyzer/cover.jpg'
---

<div class="project-meta" style="background: linear-gradient(135deg, #b8860b 0%, #2c1810 100%); border-radius: 16px; padding: 32px; margin-bottom: 40px; color: #fff;">
  <div style="display: flex; flex-wrap: wrap; gap: 24px; justify-content: space-between; align-items: center;">
    <div>
      <span style="font-size: 0.85em; text-transform: uppercase; letter-spacing: 2px; color: #ffd700;">Status</span>
      <div style="font-size: 1.4em; font-weight: 700; margin-top: 4px;">🔁 매주 자동 운영 중</div>
    </div>
    <div style="text-align: center;">
      <span style="font-size: 0.85em; text-transform: uppercase; letter-spacing: 2px; color: #ffd700;">실행 방식</span>
      <div style="font-size: 1.8em; font-weight: 700; margin-top: 4px;">스크립트</div>
    </div>
    <div style="text-align: right;">
      <span style="font-size: 0.85em; text-transform: uppercase; letter-spacing: 2px; color: #ffd700;">구매 주기</span>
      <div style="font-size: 1.4em; font-weight: 700; margin-top: 4px;">매주 월요일</div>
    </div>
  </div>
</div>

## 💡 한 줄 요약

> 로또 구매와 당첨 확인을 AI 에이전트로 자동화해 봤고, 지금은 스크립트로 바꿔 매주 운영하고 있다.

2026년 2월에는 AI 에이전트가 브라우저를 직접 조작해 구매했다. 2026년 12월부터는 집에서 놀던 노트북에서 스크립트가 매주 월요일 구매와 당첨 확인을 실행한다.

---

## 🎯 왜 자동화했나

- 매주 사이트 가서 로그인 → 번호 선택 → 결제... **귀찮다**
- 까먹고 안 사서 후회한 적 있다
- 당첨 확인도 까먹는다
- **어차피 자동번호인데 AI가 사면 되지 않나?**

---

## 🔁 2026년 12월: AI 대신 스크립트로

AI 에이전트를 매주 돌리는 대신, 구매와 당첨 확인 시나리오를 스크립트로 구현했다.

- **실행 장비:** 집에서 쓰지 않던 노트북
- **주기:** 매주 월요일 구매, 당첨 확인
- **진행:** 2026-12-21(월) 1256회로 첫 구매를 했고, 첫 당첨 확인에서 5등(5,000원)이 나왔다.

---

## ⚙️ 2월에 구현했던 자동화 흐름 (AI 에이전트)

```
구매 작업                             결과 확인 작업
─────────────                       ─────────────
┌──────────────┐                    ┌──────────────┐
│  사이트 접속  │                    │  결과 조회    │
│  (CDP 브라우저)│                   │  (API/크롤링) │
├──────────────┤                    ├──────────────┤
│  팝업 우회    │                    │  당첨 여부    │
│  (자동화 감지)│                    │  확인         │
├──────────────┤                    ├──────────────┤
│  자동 5장 구매│                    │  텔레그램     │
│  (자동번호)   │                    │  결과 알림    │
├──────────────┤                    └──────────────┘
│  텔레그램     │
│  구매 알림    │
└──────────────┘
```

---

## 🧩 기술적 도전

### 안티 자동화 우회

동행복권은 자동화 접속을 감지하고 차단한다. 단순히 CDP 감지만이 아닌 **브라우저 핑거프린팅** 기반이라 까다로웠다.

**해결:**
1. `#popupLayerAlert` DOM 요소 강제 제거
2. `MutationObserver`로 재생성 차단
3. `showRealPage()` 호출로 구매 버튼 활성화

> 이 삽질기만으로도 블로그 포스트 하나 나올 분량 😅

---

## 📅 실험 진행 기록

| 단계 | 기간 | 내용 | 상태 |
|------|------|------|------|
| **Phase 0** | 2026.02 | 수동 구매 테스트 | ✅ 실험 완료 |
| **Phase 1** | 2026.02 | 자동 구매 흐름 구축 | ✅ 구현 완료 |
| **Phase 2** | 2026.02 | 브라우저 자동화 제약 대응 | ✅ 검증 완료 |
| **Phase 3** | 2026.12 | 스크립트 전환, 매주 월요일 자동 구매·당첨 확인 | 🟢 운영 중 |
| **후속 아이디어** | — | 당첨 통계·번호 패턴 분석 | ⚪ 미정 |

---

## 🧾 구매·당첨 기록

| 회차 | 구매일 | 당첨번호 | 결과 | 당첨금 | 메모 |
|------|--------|----------|------|--------|------|
| 1212 | 2026.02.20 | **5, 8, 25, 31, 41, 44** + 보너스 45 | ❌ 낙첨 | ₩0 | AI 에이전트 자동 구매 흐름을 검증한 당시 기록 |
| 1256 | 2026.12.21 | **9, 10, 15, 21, 23, 40** + 보너스 28 | 🎉 5등 1게임 | ₩5,000 | 스크립트 첫 구매. 5게임 중 A게임 3개 일치 |
| 1257 | 2026.12.28 | 추첨 전 | ⏳ 대기 | — | 5게임 · 5,000원 구매 |

**스크립트 운영 누적 (1256회~):** 구매 5,000원 · 당첨 5,000원(세전) · 본전

당첨 확인 후 이 표에 이어서 기록한다.

---

## 📝 관련 포스트

- [AI 에이전트로 로또 자동 구매 자동화하기](/blog/lotto-auto-purchase-ai-agent)
- [로또 자동 구매 1개월 실험 보고서](/blog/lotto-auto-purchase-1month-report)
