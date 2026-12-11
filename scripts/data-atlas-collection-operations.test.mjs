#!/usr/bin/env node

import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workflowPath = path.join(repo, '.github/workflows/data-atlas-collect.yml')
const runbookPath = path.join(repo, 'docs/runbooks/data-atlas-operations.md')
const planPath = path.join(repo, 'docs/superpowers/plans/2026-12-05-data-atlas-implementation.md')
const registryPath = path.join(repo, 'data/data-atlas/sources.json')
const runnerPath = path.join(repo, 'scripts/run-data-atlas-collection-attempts.sh')
const preparePath = path.join(repo, 'scripts/prepare-data-atlas-run.sh')
const statusPath = path.join(repo, 'scripts/record-data-atlas-run-status.sh')

async function workflow() {
  const text = await readFile(workflowPath, 'utf8')
  // JSON is a strict YAML 1.2 subset, so this exercises a maintained production parser
  // rather than a handwritten YAML approximation.
  return { text, value: JSON.parse(text) }
}

function matrixRows(value) {
  const expression = value.jobs.collect.strategy.matrix.include
  return [...expression.matchAll(/fromJSON\('(\[[^']+\])'\)/g)].map(match => JSON.parse(match[1])[0])
}


test('workflow is manual-gated while encoding eventual service schedules', async () => {
  const { value } = await workflow()
  assert.deepEqual(value.on.schedule, [
    { cron: '17 2 * * *' },
    { cron: '31 3 * * 1' },
    { cron: '47 4 2 * *' },
  ])
  assert.deepEqual(Object.keys(value.jobs), ['collect'])
  assert.deepEqual(Object.keys(value.on.workflow_dispatch.inputs).sort(), ['observation_date', 'readiness_approved', 'service'])
  assert.equal(value.on.workflow_dispatch.inputs.readiness_approved.type, 'boolean')
  assert.equal(value.jobs.collect.if, "github.event_name == 'workflow_dispatch' && inputs.readiness_approved == true")
  assert.deepEqual(value.on.workflow_dispatch.inputs.service.options, ['certifications', 'apartments'])
  assert.deepEqual(matrixRows(value).map(item => item.service), ['certifications', 'apartments'])
  assert.ok(!matrixRows(value).some(item => ['company-employment', 'support-programs', 'medical-costs'].includes(item.service)))
})

test('workflow scopes one minimum secret to collection and uploads no raw responses', async () => {
  const { value } = await workflow()
  assert.deepEqual(value.permissions, { contents: 'read' })
  const rows = matrixRows(value)
  assert.deepEqual(rows.map(row => row.secret_name), ['DATA_GO_KR_SERVICE_KEY', 'DATA_GO_KR_SERVICE_KEY'])
  assert.equal(value.jobs.collect.env, undefined)
  const collect = value.jobs.collect.steps.find(step => step.id === 'collect')
  assert.deepEqual(collect.env, { SOURCE_API_KEY: '${{ secrets[matrix.secret_name] }}' })
  for (const step of value.jobs.collect.steps.filter(step => step !== collect)) assert.equal(step.env?.SOURCE_API_KEY, undefined)
  const upload = value.jobs.collect.steps.find(step => step.uses === 'actions/upload-artifact@v4')
  assert.ok(upload)
  assert.equal(upload.if, 'always()')
  assert.equal(upload.with['retention-days'], 30)
  assert.equal(upload.with['if-no-files-found'], 'error')
  assert.deepEqual(upload.with.path.split('\n'), [
    '${{ env.RUN_ROOT }}/attempts/*/candidates/**',
    '${{ env.RUN_ROOT }}/attempts/*/run/collection-receipt.json',
    '${{ env.RUN_ROOT }}/run-status.json',
  ])
  assert.doesNotMatch(upload.with.path, /raw|\/attempts\s*$/i)
})

test('collection workflow has no final-artifact verifier runtime or dependency install', async () => {
  const { text, value } = await workflow()
  assert.equal(value.jobs.collect.steps.some(step => step.uses === 'actions/setup-node@v4'), false)
  assert.equal(value.jobs.collect.steps.some(step => /npm ci/.test(step.run ?? '')), false)
  assert.doesNotMatch(text, /verify-data-atlas-artifacts|VERIFIER_COMMAND/)
})

test('workflow derives safe external paths and delegates isolated attempts without publication', async () => {
  const { text, value } = await workflow()
  const setup = value.jobs.collect.steps.find(step => step.id === 'setup')
  assert.match(setup.run, /scripts\/prepare-data-atlas-run\.sh/)
  const collect = value.jobs.collect.steps.find(step => step.id === 'collect')
  assert.match(collect.run, /scripts\/run-data-atlas-collection-attempts\.sh/)
  assert.doesNotMatch(text, /git\s+(?:add|commit|push)|publish-data-atlas|install-data-atlas|deploy-pages|pages-artifact|jekyll\.yml/i)
  assert.doesNotMatch(text, /RUN_ROOT[^\n]*GITHUB_WORKSPACE|RUN_ROOT[^\n]*\$\{\{ github\.workspace \}\}/)
})

test('invalid observation date still leaves canonical mode-0700 root and sanitized status evidence', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'atlas-invalid-date-'))
  const envFile = path.join(temp, 'github-env')
  await writeFile(envFile, '')
  try {
    const env = {
      ...process.env, RUNNER_TEMP: temp, GITHUB_RUN_ID: '12345', GITHUB_ENV: envFile,
      DATA_ATLAS_SERVICE: 'apartments', STALE_AFTER_DAYS: '35', OBSERVATION_DATE_INPUT: '2026-02-30',
    }
    const prepare = spawnSync('bash', [preparePath], { cwd: repo, env, encoding: 'utf8' })
    assert.notEqual(prepare.status, 0)
    const exported = Object.fromEntries((await readFile(envFile, 'utf8')).trim().split('\n').map(line => line.split('=', 2)))
    assert.equal(exported.RUN_ROOT, path.join(temp, 'data-atlas/12345/apartments'))
    assert.equal((await stat(exported.RUN_ROOT)).mode & 0o777, 0o700)
    const status = spawnSync('bash', [statusPath], {
      cwd: repo, encoding: 'utf8', env: { ...env, ...exported, COLLECTION_OUTCOME: 'skipped' },
    })
    assert.equal(status.status, 0, status.stderr)
    assert.deepEqual(JSON.parse(await readFile(path.join(exported.RUN_ROOT, 'run-status.json'), 'utf8')), {
      status: 'failed', staleAfterDays: 35, consecutiveFailureAlertAfter: 2,
    })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('production attempt runner executes collector parser with safe isolated fixture paths', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'atlas-workflow-paths-'))
  await chmod(root, 0o700)
  try {
    const result = spawnSync('bash', [runnerPath], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        RUN_ROOT: root,
        DATASET_VERSION: 'workflow-fixture-v1',
        DATA_ATLAS_SERVICE: 'apartments',
        COLLECTION_MODE: 'fixture',
        FIXTURE_INPUT: path.join(repo, 'scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json'),
        GENERATED_AT: '2026-12-01T00:00:00+09:00',
        MAX_ATTEMPTS: '1',
      },
    })
    assert.equal(result.status, 0, result.stderr)
    const candidate = path.join(root, 'attempts/1/candidates/workflow-fixture-v1')
    assert.equal(JSON.parse(await readFile(path.join(root, 'run-status.json'), 'utf8')).successfulAttempt, 1)
    assert.equal(JSON.parse(await readFile(path.join(root, 'attempts/1/run/collection-receipt.json'), 'utf8')).mode, 'fixture')
    assert.ok(JSON.parse(await readFile(path.join(candidate, 'shards/0000.json'), 'utf8')).records.length > 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('production attempt runner rejects company-employment before any collection', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'atlas-company-blocked-'))
  await chmod(root, 0o700)
  try {
    const result = spawnSync('bash', [runnerPath], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        RUN_ROOT: root,
        DATASET_VERSION: 'blocked-company-v1',
        DATA_ATLAS_SERVICE: 'company-employment',
        COLLECTION_MODE: 'live',
      },
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /invalid configuration/)
    assert.deepEqual(await readdir(root), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('manual readiness input cannot bypass live adapter code preflight', async () => {
  for (const service of ['certifications', 'apartments']) {
    const root = await mkdtemp(path.join(tmpdir(), `atlas-live-blocked-${service}-`))
    await chmod(root, 0o700)
    try {
      const result = spawnSync('bash', [runnerPath], {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          RUN_ROOT: root,
          DATASET_VERSION: 'blocked-live-v1',
          DATA_ATLAS_SERVICE: service,
          COLLECTION_MODE: 'live',
          DATA_GO_KR_SERVICE_KEY: 'not-used-before-preflight',
        },
      })
      assert.notEqual(result.status, 0)
      assert.deepEqual(JSON.parse(await readFile(path.join(root, 'run-status.json'), 'utf8')), {
        status: 'failed', attemptLimit: 3, successfulAttempt: null,
      })
      for (const attempt of ['1', '2', '3']) {
        assert.equal(await stat(path.join(root, 'attempts', attempt, 'run/collection-receipt.json')).then(() => true, () => false), false)
        assert.equal(await stat(path.join(root, 'attempts', attempt, 'candidates/blocked-live-v1')).then(() => true, () => false), false)
      }
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
})

test('retry isolates attempts and production collector rejects a mutated candidate-producing fixture', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'atlas-workflow-retry-'))
  const bin = path.join(root, 'bin')
  const trace = path.join(root, 'trace')
  await mkdir(bin)
  await chmod(root, 0o700)
  const python = spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim()
  await writeFile(path.join(bin, 'python3'), `#!/bin/sh\nprintf 'collector\\n' >> "$TRACE_FILE"\nexec ${JSON.stringify(python)} "$@"\n`)
  await chmod(path.join(bin, 'python3'), 0o700)
  const fixture = JSON.parse(await readFile(path.join(repo, 'scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json'), 'utf8'))
  fixture.freshnessContract.zone = 'UTC'
  const mutatedFixture = path.join(root, 'mutated-apartments.json')
  await writeFile(mutatedFixture, JSON.stringify(fixture))
  try {
    const result = spawnSync('bash', [runnerPath], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        TRACE_FILE: trace,
        RUN_ROOT: root,
        DATASET_VERSION: 'workflow-retry-v1',
        DATA_ATLAS_SERVICE: 'apartments',
        COLLECTION_MODE: 'fixture',
        FIXTURE_INPUT: mutatedFixture,
        GENERATED_AT: '2026-12-01T00:00:00+09:00',
      },
    })
    assert.notEqual(result.status, 0)
    assert.equal(await readFile(trace, 'utf8'), 'collector\ncollector\ncollector\n')
    assert.deepEqual(JSON.parse(await readFile(path.join(root, 'run-status.json'), 'utf8')), {
      status: 'failed', attemptLimit: 3, successfulAttempt: null,
    })
    for (const attempt of ['1', '2', '3']) {
      assert.equal(await stat(path.join(root, 'attempts', attempt)).then(() => true), true)
      assert.equal(await stat(path.join(root, 'attempts', attempt, 'run/collection-receipt.json')).then(() => true, () => false), false)
      assert.equal(await stat(path.join(root, 'attempts', attempt, 'candidates/workflow-retry-v1')).then(() => true, () => false), false)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('workflow records fail-closed stale and consecutive-failure alert semantics without third-party endpoints', async () => {
  const { text, value } = await workflow()
  const setup = value.jobs.collect.steps.find(step => step.id === 'setup').run
  assert.match(setup, /prepare-data-atlas-run/)
  const summary = value.jobs.collect.steps.find(step => step.name === 'Record operator status')
  assert.equal(summary.if, 'always()')
  assert.match(summary.run, /consecutiveFailureAlertAfter.*2/)
  assert.match(summary.run, /staleAfterDays/)
  assert.doesNotMatch(text, /slack|discord|pagerduty|webhook|curl\s|wget\s/i)
})

test('workflow artifact retention equals runnable source registry policy', async () => {
  const [{ value }, registryText] = await Promise.all([workflow(), readFile(registryPath, 'utf8')])
  const registry = JSON.parse(registryText)
  const scheduled = new Set(matrixRows(value).map(item => item.service))
  const days = new Set(registry.sources.filter(source => scheduled.has(source.service)).map(source => source.license.rawRetentionDays))
  assert.deepEqual([...days], [value.jobs.collect.steps.find(step => step.uses === 'actions/upload-artifact@v4').with['retention-days']])
})

test('runbook documents public-repository artifact custody, raw ephemerality, ledger blocker, and retention', async () => {
  const text = await readFile(runbookPath, 'utf8')
  for (const required of [
    'repository access', 'explicit approval', 'publish-data-atlas-artifact.mjs',
    'company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs',
    'OpenDART', 'HRDKorea', 'K-apt', 'provider-price', 'rights approval',
    'two consecutive failures', 'stale', 'three latest public versions', 'current', 'previous',
    '--apply', 'dry-run', 'OPENDART_API_KEY', 'DATA_GO_KR_SERVICE_KEY',
  ]) assert.match(text, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), `missing ${required}`)
  assert.match(text, /support-programs[^\n]*(?:not scheduled|must not be scheduled)/i)
  assert.match(text, /medical-costs[^\n]*(?:not scheduled|must not be scheduled)/i)
  assert.match(text, /credential[^\n]*provider-schema[^\n]*population closure/i)
  assert.match(text, /scheduled triggers[^\n]*do not[^\n]*live/i)
  assert.match(text, /company-employment[^\n]*(?:not selectable|not runnable|blocked)/i)
  assert.match(text, /identity ledger[^\n]*(?:private|owner-private)[^\n]*(?:digest|pin)/i)
  assert.match(text, /raw[^\n]*(?:ephemeral|runner workspace)[^\n]*(?:not uploaded|never uploaded)/i)
  assert.match(text, /durable raw retention[^\n]*disabled/i)
  assert.match(text, /external[^\n]*owner-private custody/i)
  assert.match(text, /no service[^\n]*operationally runnable/i)
  assert.match(text, /manual[^\n]*readiness[^\n]*cannot[^\n]*bypass[^\n]*code/i)
  assert.match(text, /code-level adapter readiness[^\n]*credential[^\n]*schema[^\n]*(?:population )?closure/i)
  assert.match(text, /manifest[^\n]*generatedAt[^\n]*datasetVersion[^\n]*tie/i)
  assert.match(text, /collector[^\n]*verify_staged_candidate[^\n]*before[^\n]*(?:commit|success)/i)
  assert.match(text, /final artifact verifier[^\n]*(?:not|never)[^\n]*pre-render/i)
  assert.doesNotMatch(text, /private GitHub Actions artifact/i)
})

test('Task 27 plan records the executable collection and retention contract', async () => {
  const text = await readFile(planPath, 'utf8')
  const task = text.slice(text.indexOf('### Task 27:'), text.indexOf('### Task 28:'))
  for (const required of [
    '--source-registry-sha256', '--output-parent', 'verify_staged_candidate',
    'candidate/receipt/status', 'owner-private custody', 'generatedAt', 'datasetVersion',
  ]) assert.match(task, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), `missing ${required}`)
  assert.match(task, /schedule[^\n]*(?:inert|실행하지)/i)
  assert.match(task, /certifications[^\n]*apartments[^\n]*(?:blocked|차단|runnable하지)/i)
  assert.match(task, /attempts\/N\/run\/raw/i)
  assert.doesNotMatch(task, /verify-data-atlas-artifacts\.mjs[^\n]*candidate/i)
  assert.doesNotMatch(task, /--candidate\s+"\$RUN_ROOT\/candidate"/)
})
