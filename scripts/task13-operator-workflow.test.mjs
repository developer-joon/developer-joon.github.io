#!/usr/bin/env node

import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const helper = path.join(repoRoot, 'scripts/task13-operator-workflow.py')
const python = '/usr/bin/python3.12'
const cleanEnv = (home, tmp) => ({ HOME: home, TMPDIR: tmp, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' })

function run(args, { cwd, env, input } = {}) {
  return spawnSync('/usr/bin/env', ['-i', ...Object.entries(env).map(([key, value]) => `${key}=${value}`), python, helper, ...args], {
    cwd,
    encoding: 'utf8',
    input,
  })
}

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'task13-workflow-'))
  const repo = path.join(root, 'repo')
  const custody = path.join(root, 'custody')
  const home = path.join(root, 'home')
  const scratch = path.join(root, 'scratch')
  await Promise.all([repo, custody, home, scratch].map((directory) => mkdir(directory, { mode: 0o700 })))
  for (const [key, value] of [['user.email', 'task13@example.invalid'], ['user.name', 'Task13 Test']]) {
    assert.equal(spawnSync('/usr/bin/git', ['config', '--global', key, value], { env: { HOME: home } }).status, 0)
  }
  assert.equal(spawnSync('/usr/bin/git', ['init', '-q'], { cwd: repo, env: { HOME: home } }).status, 0)
  await writeFile(path.join(repo, 'tracked'), 'clean\n')
  assert.equal(spawnSync('/usr/bin/git', ['add', 'tracked'], { cwd: repo, env: { HOME: home } }).status, 0)
  assert.equal(spawnSync('/usr/bin/git', ['-c', 'user.email=task13@example.invalid', '-c', 'user.name=Task13', 'commit', '-qm', 'fixture'], { cwd: repo, env: { HOME: home } }).status, 0)
  const head = spawnSync('/usr/bin/git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8', env: { HOME: home } }).stdout.trim()
  const headEvidence = path.join(custody, 'head.evidence')
  const authority = path.join(custody, 'authority.json')
  await writeFile(headEvidence, 'external review\n', { mode: 0o600 })
  await writeFile(authority, '{"authority":true}\n', { mode: 0o600 })
  await chmod(headEvidence, 0o600)
  await chmod(authority, 0o600)
  return { root, repo, custody, home, scratch, head, headEvidence, authority, env: cleanEnv(home, scratch) }
}

function baseOpts(f, verificationId = 'operation-1') {
  return ['--repo-root', f.repo, '--custody-root', f.custody,
    '--run-id', 'run-0001', '--reviewed-head', f.head, '--head-evidence', f.headEvidence,
    '--authority', `manifest=${f.authority}`, '--tool', `python=${python}`, '--verification-id', verificationId]
}

function baseArgs(f, mode, verificationId = mode === 'new' ? 'new-1' : 'resume-1') {
  return ['namespace', '--mode', mode, ...baseOpts(f, verificationId)]
}

async function writeVerifier(f, name, expected, artifact, sentinel = '') {
  const script = path.join(f.custody, `${name}.py`)
  const command = path.join(f.custody, `${name}.command.json`)
  await writeFile(script, `import pathlib,sys\np=pathlib.Path(sys.argv[1])\nassert p.read_text()==${JSON.stringify(expected)}\n${sentinel}\nprint('private verifier output')\n`, { mode: 0o600 })
  await writeFile(command, `${JSON.stringify({ argv: [python, script, artifact] })}\n`, { mode: 0o600 })
  await chmod(script, 0o600); await chmod(command, 0o600)
  return command
}

async function recordSyntheticStages(f, runRoot) {
  for (const [index, stage] of ['candidate', 'review', 'import'].entries()) {
    const locations = ['candidates/candidate', 'reviews/receipt', 'imports/bundle']
    const artifact = path.join(runRoot, locations[index])
    const content = `${stage}-v1\n`
    await writeFile(artifact, content, { mode: 0o600 }); await chmod(artifact, 0o600)
    const verifier = await writeVerifier(f, stage, content, artifact)
    const recorded = run(['record-stage', ...baseOpts(f, `record-${stage}`), '--stage', stage, '--artifact', artifact, '--verifier-command', verifier], { cwd: f.repo, env: f.env })
    assert.equal(recorded.status, 0, recorded.stderr)
  }
}

test('new namespace, verified resume, earliest boundary, and tamper rejection are executable', async () => {
  const f = await fixture()
  try {
    const created = run(baseArgs(f, 'new'), { cwd: f.repo, env: f.env })
    assert.equal(created.status, 0, created.stderr)
    assert.equal(created.stdout, 'stage:candidate\n')
    const runRoot = path.join(f.custody, 'runs/run-0001')
    assert.equal((await stat(runRoot)).mode & 0o777, 0o700)
    assert.equal((await stat(path.join(runRoot, 'run-metadata.json'))).mode & 0o777, 0o600)

    const candidate = path.join(runRoot, 'candidates/candidate')
    await writeFile(candidate, 'candidate-v1\n', { mode: 0o600 }); await chmod(candidate, 0o600)
    const candidateVerifier = await writeVerifier(f, 'candidate', 'candidate-v1\n', candidate)
    let recorded = run(['record-stage', ...baseOpts(f, 'record-candidate'), '--stage', 'candidate', '--artifact', candidate, '--verifier-command', candidateVerifier], { cwd: f.repo, env: f.env })
    assert.equal(recorded.status, 0, recorded.stderr)
    assert.equal(recorded.stdout, 'stage-recorded:candidate\n')

    const resumed = run(baseArgs(f, 'resume', 'resume-2'), { cwd: f.repo, env: f.env })
    assert.equal(resumed.status, 0, resumed.stderr)
    assert.equal(resumed.stdout, 'stage:review\n')
    assert.doesNotMatch(`${resumed.stdout}${resumed.stderr}`, /private verifier output|candidate-v1|task13-workflow-/)

    await writeFile(candidate, 'tampered private candidate\n')
    const rejected = run(baseArgs(f, 'resume', 'resume-3'), { cwd: f.repo, env: f.env })
    assert.notEqual(rejected.status, 0)
    assert.equal(rejected.stderr, 'resume:rejected\n')
    assert.doesNotMatch(`${rejected.stdout}${rejected.stderr}`, /tampered|candidate|task13-workflow-/)
  } finally { await rm(f.root, { recursive: true, force: true }) }
})

test('dry-run cannot fall through and only a fresh separate approval invocation applies', async () => {
  const f = await fixture()
  try {
    assert.equal(run(baseArgs(f, 'new'), { cwd: f.repo, env: f.env }).status, 0)
    const runRoot = path.join(f.custody, 'runs/run-0001')
    await recordSyntheticStages(f, runRoot)
    const dryEvidence = path.join(runRoot, 'evidence/local-dry-run.log')
    await writeFile(dryEvidence, 'verified rollback\n', { mode: 0o600 }); await chmod(dryEvidence, 0o600)
    const sealed = run(['seal-dry-run', ...baseOpts(f, 'seal-dry-run'), '--evidence', dryEvidence, '--status', 'verified-rollback'], { cwd: f.repo, env: f.env })
    assert.equal(sealed.status, 0, sealed.stderr)
    assert.equal(sealed.stdout, 'dry-run:sealed-stop\n')

    const sentinel = path.join(f.custody, 'apply-sentinel')
    const applyScript = path.join(f.custody, 'apply.py')
    const applyCommand = path.join(f.custody, 'apply.command.json')
    await writeFile(applyScript, `from pathlib import Path\nPath(${JSON.stringify(sentinel)}).write_text('applied')\nprint('private apply result')\n`, { mode: 0o600 })
    await writeFile(applyCommand, `${JSON.stringify({ argv: [python, applyScript] })}\n`, { mode: 0o600 })
    await chmod(applyScript, 0o600); await chmod(applyCommand, 0o600)

    const inherited = run(['run-apply', ...baseOpts(f, 'apply-old'), '--command', applyCommand, '--confirmation-file', path.join(f.custody, 'absent'), '--evidence', path.join(runRoot, 'evidence/local-apply.log')], {
      cwd: f.repo,
      env: { ...f.env, LOCAL_IMPORT_APPLY_CONFIRMATION: 'pre-set-old-confirmation' },
    })
    assert.notEqual(inherited.status, 0)
    await assert.rejects(readFile(sentinel))

    const seal = JSON.parse(await readFile(path.join(runRoot, 'dry-run-seal.json'), 'utf8'))
    const approval = path.join(f.custody, 'fresh-apply.approval')
    await writeFile(approval, `APPLY run-0001 ${seal.evidence_sha256}\n`, { mode: 0o600 }); await chmod(approval, 0o600)
    const applied = run(['run-apply', ...baseOpts(f, 'apply-fresh'), '--command', applyCommand, '--confirmation-file', approval, '--evidence', path.join(runRoot, 'evidence/local-apply.log')], { cwd: f.repo, env: f.env })
    assert.equal(applied.status, 0, applied.stderr)
    assert.equal(applied.stdout, 'apply:verified\n')
    assert.equal(await readFile(sentinel, 'utf8'), 'applied')
    await assert.rejects(readFile(approval), 'approval must be consumed before apply dispatch')
  } finally { await rm(f.root, { recursive: true, force: true }) }
})

test('captured children receive only the fixed allowlist and failures remain private', async () => {
  const f = await fixture()
  try {
    assert.equal(run(baseArgs(f, 'new'), { cwd: f.repo, env: f.env }).status, 0)
    const runRoot = path.join(f.custody, 'runs/run-0001')
    const child = path.join(f.custody, 'inspect-env.py')
    const command = path.join(f.custody, 'inspect-env.command.json')
    await writeFile(child, `import os,sys\nprint('PRIVATE_CHILD_SENTINEL')\nprint('\\n'.join(sorted(os.environ)))\nsys.exit(19)\n`, { mode: 0o600 })
    await writeFile(command, `${JSON.stringify({ argv: [python, child] })}\n`, { mode: 0o600 })
    await chmod(child, 0o600); await chmod(command, 0o600)
    const evidence = path.join(runRoot, 'evidence/cleanup-stop.log')
    const result = run(['run-captured', ...baseOpts(f, 'cleanup-stop'), '--command', command, '--evidence', evidence, '--category', 'cleanup-stop'], { cwd: f.repo, env: f.env })
    assert.equal(result.status, 19)
    assert.equal(result.stderr, 'cleanup-stop:rejected\n')
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /PRIVATE_CHILD_SENTINEL|Traceback|task13-workflow-/)
    const privateOutput = await readFile(evidence, 'utf8')
    assert.match(privateOutput, /PRIVATE_CHILD_SENTINEL/)
    assert.deepEqual(privateOutput.trim().split('\n').slice(1).sort(), ['GIT_CONFIG_NOSYSTEM', 'HOME', 'LANG', 'LC_ALL', 'PATH', 'TMPDIR'])
  } finally { await rm(f.root, { recursive: true, force: true }) }
})

test('clean bootstrap rejects hostile environment and redacts helper and child failures', async () => {
  const f = await fixture()
  try {
    const hostile = spawnSync(python, [helper, ...baseArgs(f, 'new')], {
      cwd: f.repo,
      encoding: 'utf8',
      env: { ...process.env, HOME: f.home, TMPDIR: f.scratch, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'alias.status', GIT_CONFIG_VALUE_0: '!echo PRIVATE_SENTINEL', NODE_OPTIONS: '--trace-warnings', PRIVATE_SENTINEL: 'never-print-me' },
    })
    assert.notEqual(hostile.status, 0)
    assert.equal(hostile.stderr, 'environment:rejected\n')
    assert.doesNotMatch(`${hostile.stdout}${hostile.stderr}`, /PRIVATE_SENTINEL|never-print-me|Traceback|task13-workflow-/)

    const malformed = run(['namespace', '--private-sentinel-argument', 'never-print-this'], { cwd: f.repo, env: f.env })
    assert.notEqual(malformed.status, 0)
    assert.match(malformed.stderr, /^[a-z-]+:rejected\n$/)
    assert.doesNotMatch(`${malformed.stdout}${malformed.stderr}`, /private-sentinel|never-print-this|usage:|Traceback/)

    const invalid = run(['namespace', '--mode', 'new', '--repo-root', `${f.repo}/missing-private-sentinel`, '--custody-root', f.custody, '--run-id', 'run-0002', '--reviewed-head', f.head, '--head-evidence', f.headEvidence, '--authority', `manifest=${f.authority}`, '--tool', 'python=/usr/bin/python3', '--verification-id', 'failure'], { cwd: f.repo, env: f.env })
    assert.notEqual(invalid.status, 0)
    assert.match(invalid.stderr, /^[a-z-]+:rejected\n$/)
    assert.doesNotMatch(`${invalid.stdout}${invalid.stderr}`, /missing-private-sentinel|Traceback|task13-workflow-/)
  } finally { await rm(f.root, { recursive: true, force: true }) }
})
