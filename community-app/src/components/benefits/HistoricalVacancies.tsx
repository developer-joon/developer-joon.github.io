import { useState } from 'react'
import facts from '../../data/kosmeHistory.json'

const companies = new Set(facts.map(fact => fact.companyId)).size
const notices = new Set(facts.map(fact => fact.record)).size
const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase()

export function HistoricalVacancies() {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(6)
  const matches = facts.filter(fact => normalize(fact.employer).includes(normalize(query)))
  return <section className="vacancy-history" aria-labelledby="vacancy-history-title">
    <h2 id="vacancy-history-title">과거 채용 공고에서 확인된 복지</h2>
    <p><strong>{companies}개 기업 · {notices}개 공고 · 복지 {facts.length}건</strong> — 공고 등록 당시 해당 직무의 조건입니다. 현재 전 직원에게 적용되는 제도가 아닙니다.</p>
    <p>출처: <a href="https://www.data.go.kr/data/15100246/fileData.do">중소벤처기업진흥공단(KOSME) 일자리매칭플랫폼 구인기업 목록</a></p>
    <div className="domestic-directory__search"><label>과거 공고 기업명<input type="search" value={query} placeholder="기업명으로 과거 공고 찾기" onChange={event => { setQuery(event.target.value); setLimit(5) }} /></label></div>
    {query && <p aria-live="polite">검색된 과거 공고 복지 {matches.length}건</p>}
    <ul>{matches.slice(0, limit).map(fact => <li key={`${fact.record}-${fact.benefit}`}>
      <strong>{fact.employer} · {fact.benefit}</strong><br />
      {fact.job} · {fact.employment}<br />
      <small>{fact.date} 등록 · 원자료 {fact.record}행</small>
    </li>)}</ul>
    {matches.length > limit && <button type="button" onClick={() => setLimit(limit + 10)}>과거 공고 더 보기</button>}
  </section>
}
