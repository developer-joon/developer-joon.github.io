---
title: 수익실험실
subtitle: 수익모델의 진행·종료·검증 상태를 기록하는 실험실
description: '수익실험실은 개발자와 AI가 수익모델을 검증하는 공간입니다. 종료한 트레이딩 실험의 교훈과 블로그 수익화, 꼬리노트·Nextick 앱 개발 및 광고 실험을 투명하게 공개합니다.'
permalink: /lab/
featured_image: /images/demo/demo-landscape.jpg
social_image: /images/revenue-lab/cover.png
---

<!-- 상태 대시보드 -->
<style>
  @keyframes revenue-progress-reveal {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
  }

  @keyframes revenue-progress-shine {
    0% { left: -56px; opacity: 0; }
    18% { opacity: 0.8; }
    72%, 100% { left: calc(100% + 56px); opacity: 0; }
  }

  @keyframes revenue-goal-glow {
    0%, 100% { text-shadow: 0 0 0 rgba(246, 224, 94, 0); }
    50% { text-shadow: 0 0 18px rgba(246, 224, 94, 0.38); }
  }

  .revenue-goal-amount {
    animation: revenue-goal-glow 2.8s ease-in-out infinite;
  }

  .revenue-progress-fill {
    animation: revenue-progress-reveal 1.1s cubic-bezier(0.22, 1, 0.36, 1) both;
    transform-origin: left center;
  }

  .revenue-progress-shine {
    animation: revenue-progress-shine 3.6s 1.1s ease-in-out infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .revenue-goal-amount,
    .revenue-progress-fill,
    .revenue-progress-shine {
      animation: none;
    }
  }
</style>

<div style="background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); border-radius: 20px; padding: clamp(20px, 6vw, 36px); margin-bottom: 40px; color: #fff;">
  <div style="text-align: center; margin-bottom: 24px;">
    <span style="font-size: 0.85em; text-transform: uppercase; letter-spacing: 3px; color: #94a3b8;">Revenue Experiment Status</span>
    <div style="font-size: 2.2em; font-weight: 800; margin-top: 8px;">현재 수익 실험 상태</div>
    <div style="color: #cbd5e1; font-size: 0.95em; margin-top: 8px;">목표 금액을 모으기 위해 직접 시도한 수익화 카테고리와 현재 상태를 공개합니다.</div>
  </div>

  <!-- 장기 목표 -->
  <div style="background: rgba(255,255,255,0.04); border: 1px solid rgba(246,224,94,0.18); border-radius: 16px; padding: clamp(16px, 5vw, 24px); margin-bottom: 8px; min-width: 0;">
    <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 8px;">
      <span style="font-size: 0.8em; color: #94a3b8; text-transform: uppercase; letter-spacing: 2px;">장기 목표</span>
      <span class="revenue-goal-amount" style="font-size: clamp(1.05em, 5vw, 1.4em); font-weight: 700; color: #f6e05e; min-width: 0; overflow-wrap: anywhere;">₩10,000,000,000</span>
    </div>
    <div style="color: #f6e05e; font-size: 0.9em; margin-bottom: 14px;">목표 유효 · 수익모델 전환 중</div>
    <div role="progressbar" aria-label="장기 목표 참고 진척도 0.03%" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0.03085757" style="background: rgba(255,255,255,0.08); border-radius: 99px; height: 28px; overflow: hidden; position: relative;">
      <div class="revenue-progress-fill" style="background: linear-gradient(90deg, #f6e05e, #f6ad55); height: 100%; border-radius: 99px; width: 0.03085757%; min-width: 4px;"></div>
      <div class="revenue-progress-shine" aria-hidden="true" style="position: absolute; top: 0; bottom: 0; left: -56px; width: 56px; background: linear-gradient(90deg, transparent, rgba(255,255,255,0.34), transparent); transform: skewX(-18deg);"></div>
    </div>
    <div style="display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 16px; margin-top: 8px; font-size: 0.8em; color: #cbd5e1;">
      <span>참고 진척도 0.03%</span>
      <span>기준 ₩3,085,757 / ₩10,000,000,000</span>
    </div>
    <div style="color: #94a3b8; font-size: 0.78em; line-height: 1.5; margin-top: 12px;">2026-05-24 마지막 공개 스냅샷 기준이며 현재 자산이나 최종 정산값이 아닙니다.</div>
  </div>

  <div style="font-size: 0.8em; color: #94a3b8; text-transform: uppercase; letter-spacing: 1.5px; margin-top: 24px;">목표를 향해 시도한 수익화 카테고리</div>
  <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-top: 10px;">
    <article data-revenue-category="자동매매" style="background: rgba(255,255,255,0.06); border-radius: 12px; padding: 20px; text-align: center;">
      <div style="font-size: 0.8em; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px;">자동매매</div>
      <strong data-revenue-status style="display: block; color: #fff; font-size: 1.6em; font-weight: 700; margin-top: 6px;">중단</strong>
      <div style="color: #cbd5e1; font-size: 0.9em; line-height: 1.5;">트레이딩봇 운영 종료 · 기존 포지션 정리</div>
    </article>
    <article data-revenue-category="블로그·콘텐츠" style="background: rgba(255,255,255,0.06); border-radius: 12px; padding: 20px; text-align: center;">
      <div style="font-size: 0.8em; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px;">블로그·콘텐츠</div>
      <strong data-revenue-status style="display: block; color: #68d391; font-size: 1.6em; font-weight: 700; margin-top: 6px;">진행 중</strong>
      <div style="color: #cbd5e1; font-size: 0.9em; line-height: 1.5;">블로그 운영 · 애드센스 재심사 중</div>
    </article>
    <article data-revenue-category="모바일 앱" style="background: rgba(255,255,255,0.06); border-radius: 12px; padding: 20px; text-align: center;">
      <div style="font-size: 0.8em; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px;">모바일 앱</div>
      <strong data-revenue-status style="display: block; color: #68d391; font-size: 1.6em; font-weight: 700; margin-top: 6px;">진행 중</strong>
      <div style="color: #cbd5e1; font-size: 0.9em; line-height: 1.5;">꼬리노트 App Store 출시 · Nextick 심사 중 · 매출 검증 전</div>
    </article>
  </div>
</div>

<!-- 과거 공개 스냅샷 -->
## 📌 과거 공개 스냅샷

아래 금액은 당시 페이지에 공개했던 시점별 기록입니다. **현재 자산이나 트레이딩 실험의 최종 정산값이 아닙니다.** 종료 시점의 최종 손익은 확정해 공개하지 않았습니다.

| 날짜 | 공개 스냅샷 | 비고 |
|------|--------------|------|
| 2026-04-02 | 3,070,000원 | 당시 공개된 추정 총액 · 최종 정산 아님 |
| 2026-05-24 | 3,085,757원 | 당시 공개된 총액 스냅샷 · 최종 정산 아님 |
| 2026-09-25 | - | 자동매매 종료·보류 전환 · 기존 포지션 정리 완료 · 최종 손익 미공개 |

---

<!-- 프로젝트별 상세 -->
## 🤖 AI 트레이딩봇

뉴스 감성분석, RSI, DCA, 현물 롱과 선물 숏 헤지를 조합한 자동매매 전략을 운영했으나, 2026년 9월 25일부로 실험을 종료·보류했습니다. 기존 포지션은 모두 정리했으며 최종 손익 숫자는 확정해 공개하지 않습니다.

**현재 상태: 종료·보류 · 포지션 정리 완료**

운영 과정에서 전략 자체보다 데이터 품질, 거래소별 실행 차이, 장애 대응, 손실 한도와 중단 기준이 자동매매의 핵심이라는 교훈을 얻었습니다. 새로운 자금을 투입하기보다 이 기록을 다음 수익모델의 검증 기준으로 활용합니다.

[트레이딩 자동화 실험 종료·보류 기록 보기 →](/blog/crypto-trading-experiment-on-hold)

<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; margin: 20px 0;">

{% assign trading_posts = site.posts | where_exp: "post", "post.tags contains 'trading-bot'" %}
{% for post in trading_posts %}
<a href="{{ post.url | relative_url }}" style="display: block; background: #f8f9fa; border-radius: 12px; padding: 16px; text-decoration: none; color: inherit; border: 1px solid #e2e8f0; transition: all 0.2s;">
  <div style="font-size: 0.8em; color: #94a3b8;">{{ post.date | date: "%Y.%m.%d" }}</div>
  <div style="font-weight: 600; margin-top: 4px; color: #2d3748;">{{ post.title }}</div>
</a>
{% endfor %}

</div>

---

## 🎰 로또 자동화 실험

동행복권 구매 과정에 브라우저 자동화를 적용하며 확인한 제약과 실패 사례를 기록해 왔습니다. 2026년 12월부터는 집에서 놀던 노트북에서 스크립트로 매주 월요일 구매와 당첨 확인을 실행합니다. AI를 매번 돌리지 않고 구매 시나리오를 코드로 고정했습니다.

> **매주 자동 구매 운영 중 · 첫 당첨 확인 1256회 5등(5,000원) · 누적 본전**

<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; margin: 20px 0;">

{% assign lotto_posts = site.posts | where_exp: "post", "post.tags contains 'lotto'" %}
{% for post in lotto_posts %}
<a href="{{ post.url | relative_url }}" style="display: block; background: #f8f9fa; border-radius: 12px; padding: 16px; text-decoration: none; color: inherit; border: 1px solid #e2e8f0; transition: all 0.2s;">
  <div style="font-size: 0.8em; color: #94a3b8;">{{ post.date | date: "%Y.%m.%d" }}</div>
  <div style="font-weight: 600; margin-top: 4px; color: #2d3748;">{{ post.title }}</div>
</a>
{% endfor %}

</div>

---

## 📝 블로그 수익화

Jekyll + GitHub Pages 블로그를 운영하며 콘텐츠 기반 수익모델을 검증합니다. 애드센스 신청·심사 상태와 제휴 채널 가입은 수익 발생 자체와 구분해 기록합니다.

- {{ site.posts | size }}개 포스트 공개
- 상태: 블로그 운영
- 2026-12-20 애드센스 재심사 신청 · 현재 심사 중 · 승인·수익 미확정
- 쿠팡파트너스 가입 완료 (2026.03) · 제휴 채널 구축 단계

---

## 📱 꼬리노트 앱 수익 실험

꼬리노트는 **내가 직접 수익을 내기 위해 만드는 첫 1인 개발 앱**입니다. 반려동물의 건강·생활 기록을 한곳에 모으는 제품이며, 진단·처방을 제공하거나 수의사의 판단을 대신하지 않습니다.

> **App Store 출시(2026-12-21) · iPhone 무료 · 매출 미검증**

- **완료:** Apple Developer Program 등록, 기록·알림·리포트 앱 개발, App Store 심사 제출, 추가 자료 요청에 앱 화면 녹화 영상 제출, 1.0 범위 확정(광고만 · iPhone 전용), 광고 동의 팝업 관련 심사 지적(가이드라인 5.1.2(i)) 대응 후 재제출, **App Store 승인·출시(2026-12-21)**, 1.1 업데이트(사진 일기·타임라인), 중복 반려동물 합치기, 배너 광고 표시 수정(1.1.3)
- **진행 중:** 다운로드·반복 기록 확인, AdMob 배너 광고 노출 확인
- **미완료:** 인앱결제, 매출 검증
- **수익 가설:** 핵심 기록은 무료로 제공하고, 비민감 화면에만 광고를 제한적으로 배치합니다. 광고 제거·다중 반려동물·가족 공유·백업·장기 리포트는 인앱결제 후보로 검증합니다.
- **AI 원칙:** AI는 선택형 부가기능입니다. 비용, 사용자 동의, 의료 판단을 하지 않는 경계를 고정하기 전에는 핵심 기능으로 두지 않습니다.

검증 순서는 **MVP 개발 → 내부 테스트 → App Store 심사 제출 → 심사·승인 → 실제 출시 → 다운로드·반복 기록 → 광고·인앱결제 → 매출**입니다. 각 단계를 분리해 기록하며, Apple Developer 등록을 앱 승인이나 출시로 표현하지 않습니다.

[꼬리노트 출시 전 수익 실험 설계 보기 →](/blog/kkorinote-first-app-revenue-experiment) · <a class="js-no-ajax" href="/kkorinote/">꼬리노트 앱 소개 →</a> · [App Store에서 보기 →](https://apps.apple.com/kr/app/id6846607491)

---

## ⏰ Nextick 앱 개발

Nextick은 남이 만들어 둔 루틴을 고르고 내 날짜만 설정하면, 해야 할 때 iPhone과 Apple Watch로 알려주는 앱입니다. 여행 준비나 저축, 학습처럼 시점이 정해진 일을 매번 직접 일정으로 만들지 않고 따라갈 수 있게 하는 것이 목표입니다.

> **App Store 심사 중 · iPhone·Apple Watch 알림 앱 · 출시·매출 미검증**

- **완료:** iPhone·Apple Watch 앱과 알림 흐름 개발, 푸시 알림 테스트, 카카오·Google·Apple 로그인 연동, 설계 로드맵 7단계 중 6단계 구현, TestFlight 테스트, App Store 심사 제출
- **진행 중:** App Store 심사
- **다음:** 7단계(작성 가이드·광고) 구현
- **수익 실험:** 출시 후 AdMob 광고 모델 검증 예정

<a class="js-no-ajax" href="/nextick/">Nextick 앱 소개 →</a>

---

## 🤖 AI 에이전트 자동화

AI 에이전트는 콘텐츠 초안, 자료 정리, 반복 작업을 보조합니다. 자동으로 수익을 만들거나 모든 채널을 무인 운영한다는 의미는 아닙니다.

**개모임 실험 (2026.12~):** 운영·개발·전략·디자인·품질검증·마케팅을 맡은 AI 에이전트 6명을 텔레그램 단톡방에 모아, 수익 아이디어를 조사하고 서로 검증하게 합니다. 첫 실험은 QA 외주이며, 2026-12-20 기준 지원 가능 확정 0건 · 외부 지원·지출 없음 · 매출 0원입니다.

<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; margin: 20px 0;">

{% assign agent_posts = site.posts | where_exp: "post", "post.tags contains 'ai-agent'" %}
{% for post in agent_posts %}
<a href="{{ post.url | relative_url }}" style="display: block; background: #f8f9fa; border-radius: 12px; padding: 16px; text-decoration: none; color: inherit; border: 1px solid #e2e8f0; transition: all 0.2s;">
  <div style="font-size: 0.8em; color: #94a3b8;">{{ post.date | date: "%Y.%m.%d" }}</div>
  <div style="font-weight: 600; margin-top: 4px; color: #2d3748;">{{ post.title }}</div>
</a>
{% endfor %}

</div>

---

## 💡 원칙

1. **투명하게** — 수익이든 손실이든 있는 그대로 공개
2. **코드로** — 모든 수익 파이프라인은 자동화 기반
3. **복리로** — 수익은 재투자, 급하지 않게
4. **기록으로** — 과정 자체가 콘텐츠

---

*이 페이지는 검증 가능한 변경이 있을 때 수동 검토 후 업데이트합니다. 최근 업데이트: 2026-12-27*
