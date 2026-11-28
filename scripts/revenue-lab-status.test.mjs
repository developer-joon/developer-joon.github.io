import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const labPage = readFileSync(resolve(repositoryRoot, '_pages/lab.md'), 'utf8')
const dashboardStart = labPage.indexOf('<!-- 상태 대시보드 -->')
const dashboardEnd = labPage.indexOf('<!-- 과거 공개 스냅샷 -->')

assert.notEqual(dashboardStart, -1, 'lab page must contain the status dashboard marker')
assert.notEqual(dashboardEnd, -1, 'lab page must contain the snapshot marker')
assert.ok(dashboardStart < dashboardEnd, 'status dashboard must precede snapshot history')

const dashboard = labPage.slice(dashboardStart, dashboardEnd)

function extractCategoryCards() {
  return [...dashboard.matchAll(
    /<article\b[^>]*data-revenue-category="([^"]+)"[^>]*>[\s\S]*?<strong\b[^>]*data-revenue-status[^>]*>([^<]+)<\/strong>[\s\S]*?<\/article>/gu,
  )].map(([, category, status]) => ({ category, status: status.trim() }))
}

test('the long-term goal amount and honest progress value remain visible', () => {
  assert.match(dashboard, /₩10,000,000,000/u)
  assert.match(dashboard, /aria-valuenow="0\.03085757"/u)
  assert.match(dashboard, /2026-05-24 마지막 공개 스냅샷/u)
})

test('the dashboard shows exactly three revenue experiment categories and standard statuses', () => {
  assert.deepEqual(extractCategoryCards(), [
    { category: '자동매매', status: '중단' },
    { category: '블로그·콘텐츠', status: '진행 중' },
    { category: '모바일 앱', status: '개발 중' },
  ])
})

test('project details are not promoted to independent revenue category cards', () => {
  assert.doesNotMatch(dashboard, /data-revenue-category="포지션"/u)
  assert.doesNotMatch(dashboard, /data-revenue-category="꼬리노트"/u)
  assert.doesNotMatch(dashboard, /data-revenue-category="Nextick"/u)
})

test('goal motion is CSS-only and has a reduced-motion fallback', () => {
  assert.match(dashboard, /@keyframes revenue-progress-reveal/u)
  assert.match(dashboard, /@keyframes revenue-progress-shine/u)
  assert.match(dashboard, /@keyframes revenue-goal-glow/u)
  assert.match(dashboard, /@media\s*\(prefers-reduced-motion:\s*reduce\)/u)
  assert.match(dashboard, /\.revenue-goal-amount/u)
  assert.match(dashboard, /\.revenue-progress-fill/u)
  assert.match(dashboard, /\.revenue-progress-shine/u)
})
