---
title: cron 표현식 해석기
subtitle: cron 스케줄을 한국어로 풀고 다음 실행 시각 10개를 KST·UTC로 표시
summary: cron 표현식을 한국어 문장으로 풀고 다음 실행 시각 10개를 한국 시간과 UTC로 보여 줌
description: 5필드 표준 cron과 초를 포함한 6필드 cron을 한국어로 설명하고 다음 실행 시각 10개를 KST와 UTC로 계산합니다. 범위, 간격, 목록, JAN·MON 같은 이름, @daily 매크로를 지원합니다.
category: dev
order: 130
featured_image: 'https://picsum.photos/seed/tools-cron/1600/900'
scripts:
  - /js/tools/cron.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">
<link rel="stylesheet" href="/css/tools/cron.css">

<div class="tool-app">
<label for="cron-input">cron 표현식</label>
<input type="text" id="cron-input" class="cron-input" spellcheck="false" autocomplete="off" placeholder="분 시 일 월 요일">
<div class="cron-presets" aria-label="예시">
<button type="button" class="tool-btn tool-btn--ghost" data-cron="*/5 * * * *">5분마다</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="0 * * * *">매시 정각</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="0 9 * * 1-5">평일 09:00</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="30 2 * * SUN">일요일 02:30</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="0 0 1 * *">매월 1일</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="0 0 13 * 5">13일 또는 금요일</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="0 */10 * * * *">10분마다(6필드)</button>
<button type="button" class="tool-btn tool-btn--ghost" data-cron="@daily">@daily</button>
</div>
<div class="tool-row">
<label class="devplus-inline">스케줄 기준 시간대
<select id="cron-zone">
<option value="KST">KST (Asia/Seoul, UTC+9)</option>
<option value="UTC">UTC</option>
</select>
</label>
</div>
<p id="cron-status" class="tool-muted" aria-live="polite"></p>
<div id="cron-result" class="cron-result">
<p id="cron-desc" class="cron-desc"></p>
<h3>필드별 해석</h3>
<div class="devplus-scroll">
<table class="tool-table" id="cron-fields">
<thead><tr><th>필드</th><th>입력</th><th>실행하는 값</th></tr></thead>
<tbody></tbody>
</table>
</div>
<h3>다음 실행 시각 10개</h3>
<div class="devplus-scroll">
<table class="tool-table" id="cron-runs">
<thead><tr><th>#</th><th>한국 시간 (KST)</th><th>UTC</th><th>남은 시간</th></tr></thead>
<tbody></tbody>
</table>
</div>
</div>
</div>

## 사용법

1. cron 표현식을 입력하면 바로 해석합니다. 위의 예시 버튼으로 자주 쓰는 형태를 넣어 볼 수 있습니다.
2. **스케줄 기준 시간대**는 cron이 돌아가는 서버의 시간대입니다. 서버가 UTC로 설정되어 있으면(대부분의 클라우드 서버, GitHub Actions 등) UTC를 고르세요. 같은 `0 9 * * *`이라도 UTC 기준이면 한국 시간 18:00에 실행됩니다.
3. 결과에는 한국어 설명, 필드별로 실제 실행되는 값 목록, 다음 실행 시각 10개(KST와 UTC 동시 표시)가 나옵니다.

## 지원하는 문법

| 필드 | 범위 | 이름 |
|---|---|---|
| 초 (6필드일 때 맨 앞) | 0–59 | |
| 분 | 0–59 | |
| 시 | 0–23 | |
| 일 | 1–31 | |
| 월 | 1–12 | JAN–DEC |
| 요일 | 0–7 (0과 7은 일요일) | SUN–SAT |

- `*` 전체, `1-5` 범위, `1,15` 목록, `*/15` 간격, `0-30/10` 범위 안 간격, `10/20`(10부터 끝까지 20 간격)을 지원합니다.
- 이름은 대소문자를 가리지 않습니다. 이 도구는 이름을 범위와 목록에도 쓸 수 있게 했지만(`MON-FRI`), 원조 Vixie cron의 crontab(5) 설명서는 이름으로 된 범위·목록을 허용하지 않는다고 적고 있으니, 오래된 시스템에서는 숫자를 쓰는 편이 안전합니다.
- 매크로: `@yearly`(`@annually`) = `0 0 1 1 *`, `@monthly` = `0 0 1 * *`, `@weekly` = `0 0 * * 0`, `@daily`(`@midnight`) = `0 0 * * *`, `@hourly` = `0 * * * *`. `@reboot`는 시각이 없어서 계산하지 않습니다.
- 필드가 6개면 맨 앞을 초로 봅니다(Spring `@Scheduled` 같은 초 포함 형식).

## 일(日)과 요일을 같이 쓰면: OR 규칙

표준 cron(Vixie cron, cronie)에서 가장 헷갈리는 부분입니다. 일 필드와 요일 필드가 **둘 다 `*`로 시작하지 않으면**, 둘 중 **하나만 맞아도** 실행합니다. 그래서 `0 0 13 * 5`는 "13일의 금요일"이 아니라 "매월 13일, 그리고 매주 금요일"에 실행됩니다.

둘 중 하나라도 `*`로 시작하면(`*`, `*/2` 등) 두 조건을 모두 만족해야 합니다(AND). 이 도구는 이 규칙을 그대로 따릅니다. "13일의 금요일"처럼 AND가 필요하면 cron은 `0 0 13 * *`로 두고 스크립트 안에서 요일을 확인하는 방법이 일반적입니다.

## Quartz, AWS, Kubernetes와 다른 점

- **Quartz(Java)**: 초부터 시작하는 6~7필드(마지막은 연도)이고, 요일이 1–7(1 = 일요일)입니다. 일과 요일 중 하나에 반드시 `?`(값 지정 안 함)를 넣어야 하고, `L`(마지막 날), `W`(가장 가까운 평일), `#`(N번째 요일) 같은 확장이 있습니다. 이 도구는 `?`, `L`, `W`, `#`가 보이면 해석하지 않고 어떤 문법인지 알려 줍니다.
- **AWS EventBridge 규칙**: `cron(분 시 일 월 요일 연도)` 6필드라서, 이 도구의 6필드(맨 앞이 초)와 자리가 다릅니다. Quartz처럼 일·요일 중 하나에 `?`가 필요하고 `L`, `W`, `#`를 지원합니다. EventBridge 규칙의 cron은 UTC 기준입니다.
- **Kubernetes CronJob**: 표준 5필드와 `@hourly` 같은 매크로를 씁니다. 초 필드는 없습니다. 시간대를 정하지 않으면 kube-controller-manager의 시간대를 따르고, `.spec.timeZone`으로 `Asia/Seoul` 같은 시간대를 지정할 수 있습니다.
- **GitHub Actions `schedule`**: 표준 5필드이고 항상 UTC 기준입니다. 한국 시간 오전 9시에 돌리려면 `0 0 * * *`처럼 9시간을 빼야 합니다.

## 동작 방식

파서와 다음 실행 시각 계산은 이 페이지의 JavaScript로 직접 구현했습니다. 각 필드를 실행할 값의 집합으로 펼친 다음, 지금 시각 직후부터 월 → 일 → 시 → 분 → (초) 순서로 맞지 않는 단위를 통째로 건너뛰며 다음 시각을 찾습니다. KST는 1988년 이후 서머타임이 없는 고정 UTC+9라서, 시간대 변환은 9시간을 더하고 빼는 것으로 정확하게 계산합니다. 2월 29일처럼 드문 날짜도 찾을 수 있게 최대 30년 뒤까지 검색합니다.

입력한 표현식과 시간대 선택은 다음에 다시 열었을 때 이어서 볼 수 있도록 이 브라우저의 로컬 저장소에만 저장합니다.

## 자주 묻는 질문

**`*/7`처럼 나누어떨어지지 않는 간격은 어떻게 되나요?**
범위의 처음부터 7씩 더한 값만 실행합니다. 분 필드의 `*/7`은 0, 7, 14, …, 56분이고, 56분 다음은 다음 시간의 0분이라 간격이 4분이 됩니다. 정확히 7분 간격이 필요하면 cron보다 타이머 기반 스케줄러가 맞습니다.

**서머타임이 있는 지역의 서버는요?**
이 도구는 KST와 UTC만 계산합니다. 서머타임이 있는 시간대에서는 시간이 건너뛰거나 겹치는 날에 cron 구현마다 동작이 달라서, 중요한 작업은 UTC로 등록하는 것을 권합니다.

**6필드 표현식이 AWS에서는 다르게 동작합니다.**
AWS EventBridge의 6필드는 맨 끝이 연도이고, 이 도구의 6필드는 맨 앞이 초입니다. AWS 표현식은 이 도구에서 해석하지 않습니다.
