# 검색 발견·색인 운영 가이드

이 문서는 `www.breadlab.ai`의 새 글, 수정 글, 삭제·정정 URL을 검색 서비스에 **수동으로 알리는** 절차다. 제출은 크롤링 요청일 뿐 색인이나 순위를 보장하지 않는다. 작은 변경 URL 묶음만 명시적으로 다루며 sitemap 전체를 IndexNow 도구에 자동 입력하지 않는다.

## 1. 공통 사전 점검

1. 배포가 끝났고 공개 URL이 HTTPS에서 정상 응답하는지 확인한다.
2. URL이 `https://www.breadlab.ai/...` 형식의 대표(canonical) 공개 경로인지 확인한다. 쿼리 문자열과 fragment가 있는 URL은 이 도구로 제출하지 않는다.
3. 새 URL, 실제 내용이 바뀐 URL, 삭제 또는 정정된 URL만 작업 기록에 적는다.
4. 한 번에 작은 묶음으로 제출하고 제출 시각, URL 목록, 응답 상태를 기록한다.

## 2. IndexNow 키 수동 호스팅

IndexNow 공식 규격은 사이트 소유권 확인용 UTF-8 텍스트 키 파일을 호스트에 공개하도록 요구하며 루트 배치를 권장한다.[1]

1. 운영자 비밀 저장소에서 8~128자의 ASCII 영문자·숫자·하이픈으로 키를 생성한다.
2. 파일 이름과 내용이 모두 같은 키가 되도록 `{KEY}.txt`를 만든다. 내용에는 키 한 줄만 둔다.
3. Git 저장소나 CI 변수 파일에 키 또는 키 파일을 추가하지 않는다. 배포 제공자/CDN의 비공개 운영 절차로 파일을 직접 배치한다.
4. 이 사이트에서 허용하는 정확한 위치는 다음 하나뿐이다.

   ```text
   https://www.breadlab.ai/{KEY}.txt
   ```

5. 인증 없이 HTTPS로 위 파일을 읽을 수 있고, 응답 본문이 키와 정확히 같은지 운영자 로컬 환경에서 확인한다. 키 값이나 응답 본문을 이슈, 채팅, 로그에 붙이지 않는다.
6. 유출이 의심되면 기존 파일을 제거하고 새 키·새 파일로 교체한 뒤 이후 제출부터 새 값을 사용한다.

## 3. 안전한 수동 제출

`scripts/indexnow.mjs`는 호스트, 키 형식, 정확한 키 위치 및 명시된 URL 전체를 네트워크 요청 전에 검증한다. URL 쿼리·fragment·자격 증명·외부 호스트·비기본 포트·중복을 거부한다. 실제 제출은 `--submit`이 있을 때만 가능하다.

### 3.1 셸에 비밀을 노출하지 않고 설정

다음 명령의 프롬프트에 키를 붙여 넣는다. 키 자체를 명령행 인수, 셸 기록 또는 저장소 파일에 쓰지 않는다.

```bash
read -rsp 'INDEXNOW_KEY: ' INDEXNOW_KEY && printf '\n'
export INDEXNOW_KEY
export INDEXNOW_KEY_LOCATION="https://www.breadlab.ai/${INDEXNOW_KEY}.txt"
```

### 3.2 항상 dry-run 먼저 실행

변경된 URL만 `--url`로 반복해서 적는다. dry-run은 유효성만 검사하고 네트워크 요청을 만들지 않으며 키 위치의 파일명은 `[REDACTED].txt`로 표시한다.

```bash
node scripts/indexnow.mjs --dry-run \
  --url https://www.breadlab.ai/blog/changed-post \
  --url https://www.breadlab.ai/guides/seo/
```

출력의 호스트, URL 개수 및 URL 목록을 작업 기록과 대조한다. 키가 출력되면 제출하지 말고 즉시 키를 폐기한다.

### 3.3 명시적으로 제출

검토한 **같은 URL 목록**에만 `--submit`을 사용한다. 도구는 고정된 `https://api.indexnow.org/indexnow` 엔드포인트에 한 번만 요청하며 자동 재시도하지 않는다.

```bash
node scripts/indexnow.mjs --submit \
  --url https://www.breadlab.ai/blog/changed-post \
  --url https://www.breadlab.ai/guides/seo/
```

- HTTP 200 또는 202만 접수 성공으로 기록한다. 이는 색인·노출 성공이 아니다.
- 다른 상태나 전송 실패는 URL과 공개 페이지 상태를 다시 점검한 뒤 별도의 운영 판단으로 재실행한다. 스크립트가 자동 재시도하지 않게 둔다.
- 끝나면 `unset INDEXNOW_KEY INDEXNOW_KEY_LOCATION`을 실행한다.
- 정정, 삭제, canonical 변경도 공개 상태를 먼저 바로잡은 뒤 영향받은 URL만 다시 제출한다.

IndexNow 규격은 새 URL뿐 아니라 업데이트·삭제 URL 알림도 정의하지만, 수신 성공은 검색 결과 반영 약속이 아니다.[1]

## 4. 검색 서비스별 절차

### Google Search Console

1. `https://www.breadlab.ai` 속성 소유권과 `sitemap.xml` 처리 상태를 확인한다.
2. 다수 URL의 발견에는 sitemap을 제출하고, 소수의 중요한 변경 URL은 URL 검사에서 실제 공개본·canonical·크롤링 가능 여부를 확인한 뒤 색인 생성 요청을 사용한다. Google 공식 안내도 소수 URL에는 URL 검사, 다수 URL에는 sitemap을 구분한다.[2]
3. 일반 블로그 URL에는 **Google Indexing API를 사용하지 않는다.** 공식 API 대상은 `JobPosting` 또는 `VideoObject` 안의 `BroadcastEvent` 페이지로 제한된다.[3]
4. 색인된 페이지 수, 제외 사유, 노출수, 클릭수, CTR, 검색어와 해당 URL을 기록한다.

### Bing Webmaster Tools / IndexNow

1. 사이트 소유권과 sitemap 상태를 확인한다.
2. 이 문서의 dry-run → 명시적 submit 순서로 변경 URL만 알린다.
3. Bing Webmaster Tools의 IndexNow 보고서에서 제출 URL, 제출 시각·출처, 크롤링 상태, 색인 상태를 확인한다.[4]
4. CLI 응답 상태와 Bing의 크롤링·색인 상태를 각각 기록한다. 둘을 같은 지표로 취급하지 않는다.

### 네이버 서치어드바이저

1. 웹마스터도구에 사이트를 등록하고 소유확인을 완료한다.
2. sitemap과 `robots.txt`, 사이트 진단 결과를 확인하고 필요한 변경 URL의 수집 상태를 점검한다.
3. 수집 현황, 색인 반영 현황, 진단 리포트의 오류를 기록한다. 네이버 공식 안내는 소유확인 뒤 웹페이지 수집·색인·진단 리포트를 확인하도록 설명한다.[5]
4. 반복 요청보다 공개 페이지 품질, canonical, 내부 링크 및 차단 설정의 원인을 먼저 수정한다.

## 5. 주간 운영 주기와 측정

매주 같은 요일에 아래 표를 갱신한다. 긴급 정정·삭제는 주간 점검을 기다리지 않고 처리하되 다음 표에 사후 기록한다.

| 영역 | 매주 기록할 항목 |
| --- | --- |
| 사이트 | 새 URL, 수정 URL, 삭제·정정 URL, 배포 시각 |
| IndexNow | 제출 시각, URL 묶음, HTTP 응답 상태, 후속 확인 |
| Google | 색인된 페이지 수, 제외 사유, 노출수, 클릭수, CTR, 주요 검색어·URL |
| Bing | 제출 URL 수, 크롤링 상태, 색인 상태, 발견된 오류 |
| 네이버 | 수집 현황, 색인 반영 현황, 진단 오류 |

전주 대비 변화를 기록하되 단일 제출 직후의 순위 변화를 인과관계로 단정하지 않는다. 색인되지 않은 URL은 접근 상태, canonical, `robots.txt`, `noindex`, 내부 링크, sitemap 포함 여부부터 점검한다. 수정 후에는 Search Console/각 웹마스터 도구에서 재검사하고 필요한 변경 URL만 다시 제출한다.

## Sources

[1] https://www.indexnow.org/documentation — IndexNow Documentation
[2] https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl — Ask Google to recrawl your URLs
[3] https://developers.google.com/search/apis/indexing-api/v3/using-api — Using the Indexing API
[4] https://bing.com/webmasters/help/indexnow-0z209wby — IndexNow - Bing Webmaster Tools
[5] https://searchadvisor.naver.com/start — 네이버 웹마스터도구 시작하기
