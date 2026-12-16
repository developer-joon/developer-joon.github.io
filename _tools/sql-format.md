---
title: SQL 정리기
subtitle: 한 줄로 뭉친 SQL을 읽기 좋게 줄바꿈하고, 반대로 압축
summary: SQL을 절(clause) 단위로 줄바꿈·들여쓰기하거나 한 줄로 압축
description: 한 줄로 뭉친 SQL을 SELECT, FROM, WHERE, JOIN 같은 절 단위로 줄바꿈하고 들여쓰기합니다. 키워드 대소문자를 맞추고, 주석을 지운 한 줄 SQL로 압축할 수도 있습니다. 브라우저 안에서만 처리합니다.
category: dev
order: 180
featured_image: 'https://picsum.photos/seed/tools-sql-format/1600/900'
scripts:
  - /js/tools/sql-format.js
---

<link rel="stylesheet" href="/css/tools/devplus-common.css">

<div class="tool-app">
<label for="sql-input">SQL 입력</label>
<textarea id="sql-input" rows="10" spellcheck="false" placeholder="select id, name from users u join orders o on o.user_id = u.id where o.total > 100 order by id"></textarea>
<div class="tool-row">
<label class="devplus-inline">키워드
<select id="sql-case">
<option value="upper">대문자</option>
<option value="lower">소문자</option>
<option value="keep">입력 그대로</option>
</select>
</label>
<label class="devplus-inline">들여쓰기
<select id="sql-indent">
<option value="2">공백 2칸</option>
<option value="4">공백 4칸</option>
<option value="tab">탭</option>
</select>
</label>
<button type="button" class="tool-btn" id="sql-format">정리</button>
<button type="button" class="tool-btn tool-btn--ghost" id="sql-minify">압축</button>
<button type="button" class="tool-btn tool-btn--ghost" id="sql-copy">결과 복사</button>
</div>
<p id="sql-status" class="tool-muted" aria-live="polite">SQL을 넣고 정리 또는 압축을 누르세요. 입력 칸에서 Ctrl+Enter(⌘+Enter)로도 정리합니다.</p>
<pre class="tool-output" id="sql-output"></pre>
</div>

## 사용법

1. 로그나 ORM 출력에서 복사한 SQL을 붙여 넣고 **정리**를 누릅니다.
2. `SELECT`, `FROM`, `WHERE`, `JOIN`, `GROUP BY`, `ORDER BY` 같은 절마다 줄을 바꾸고, `SELECT` 목록은 열마다 한 줄씩, `WHERE`의 `AND`/`OR`는 한 단계 들여 씁니다. 서브쿼리는 괄호 안에서 한 단계 더 들여 씁니다.
3. **압축**은 주석과 불필요한 공백을 지워 한 줄로 만듭니다. 코드 안 문자열 상수에 SQL을 넣을 때 씁니다.
4. 세미콜론(`;`)으로 나뉜 여러 문장은 빈 줄을 두고 따로 정리합니다.

## 동작 방식

SQL 문법을 완전히 해석하는 파서가 아니라, 토큰 단위로 나눈 뒤 키워드 규칙으로 줄을 바꾸는 간단한 정리기입니다. 이 페이지용으로 직접 작성했습니다.

먼저 입력을 문자열(`'...'`, `''` 이스케이프 포함), 따옴표 식별자(`"..."`, `` `...` ``, `[...]`), PostgreSQL의 `$$...$$` 문자열, 주석(`--`, `/* */`), 숫자, 단어, 연산자로 나눕니다. 그래서 문자열이나 주석 안의 `select`, `;`, `--` 같은 글자는 건드리지 않습니다. 그다음 주요 절 키워드 앞에서 줄을 바꾸고, 괄호가 `SELECT`로 시작하면 서브쿼리로 보고 들여 씁니다. 함수 호출이나 `IN (...)` 목록 안은 한 줄로 둡니다. `CASE`는 `WHEN`/`ELSE`를 한 줄씩 나눕니다.

처음에는 오픈소스 라이브러리 sql-formatter(MIT)를 쓰려고 했습니다. 하지만 이 라이브러리의 ES 모듈 배포본은 다른 npm 패키지(nearley)를 불러오도록 되어 있어 번들러 없이 브라우저에서 바로 쓸 수 없었고, 이 사이트는 빌드 단계 없이 파일을 그대로 올리는 구조라서 직접 만든 정리기를 택했습니다. 그래서 데이터베이스 종류(방언) 선택은 없습니다.

입력한 SQL은 서버로 보내지 않습니다. 키워드 대소문자와 들여쓰기 설정만 이 브라우저의 로컬 저장소에 저장합니다.

## 한계

- SQL이 올바른지 검사하지 않습니다. 문법이 틀린 SQL도 그대로 줄만 바꿉니다.
- 키워드 대소문자 변환은 내장 키워드 목록 기준입니다. `name`, `date`처럼 키워드와 겹치지 않는 이름은 그대로 두지만, `key`, `view`처럼 키워드와 같은 이름의 컬럼은 대문자로 바뀔 수 있습니다. 걱정되면 **입력 그대로**를 고르세요.
- `CREATE TABLE`, 프로시저, 트리거 같은 DDL·절차형 코드는 보기 좋게 정리되지 않을 수 있습니다. 주로 `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `WITH`를 대상으로 만들었습니다.
- 압축은 모든 주석을 지웁니다. MySQL의 `/*! ... */` 실행 주석이나 옵티마이저 힌트(`/*+ ... */`)도 사라지니, 힌트가 있는 SQL은 압축하지 마세요.
- MySQL의 `#` 주석과 문자열 안의 백슬래시 이스케이프 규칙은 데이터베이스마다 달라서 완벽하게 다루지 못합니다.
- 원래 있던 빈 줄과 줄바꿈 위치는 유지하지 않고 새로 만듭니다.

## 자주 묻는 질문

**정리한 SQL의 실행 결과가 달라질 수 있나요?**
공백과 줄바꿈, 키워드 대소문자만 바꾸고 문자열과 식별자는 그대로 두므로 의미는 바뀌지 않도록 만들었습니다. 다만 위의 한계에 적은 특수한 경우가 있으니, 중요한 쿼리는 실행 전에 한 번 눈으로 확인하세요.

**운영 DB의 쿼리를 넣어도 되나요?**
SQL은 이 브라우저 안에서만 처리되고 어디로도 전송되지 않습니다.
