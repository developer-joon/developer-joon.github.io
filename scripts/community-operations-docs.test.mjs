#!/usr/bin/env node

import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const operationsRoot = path.join(repoRoot, 'docs/operations')
const verifier = path.join(repoRoot, 'scripts/verify-site.mjs')
const operationFiles = [
  'community-release-runbook.md',
  'community-backup-restore.md',
  'community-rollback.md',
  'community-release-checklist.md',
]

async function operationText(name) {
  return readFile(path.join(operationsRoot, name), 'utf8')
}

async function allOperationsText() {
  return (await Promise.all(operationFiles.map(operationText))).join('\n')
}

test('OpenDART runbook scopes lock cleanup to cooperating generators', async () => {
  const text = await operationText('opendart-benefit-directory-import.md')
  assertMatches(text, [
    /supported lock threat model.*cooperating concurrent generator/is,
    /lstat.*unlink.*not an atomic compare-and-unlink/is,
    /same UID.*out of scope/is,
    /privilege separation.*kernel-backed transaction redesign/is,
  ])
})

function assertMatches(text, patterns) {
  for (const pattern of patterns) assert.match(text, pattern)
}

function bashCommands(text) {
  return [...text.matchAll(/```bash\n([\s\S]*?)```/g)]
    .flatMap(([, block]) => block.replaceAll(/\\\n\s*/g, ' ').split('\n'))
    .map((line) => line.trim())
    .filter(Boolean)
}

async function put(root, relativePath, content = '') {
  const destination = path.join(root, relativePath)
  await mkdir(path.dirname(destination), { recursive: true })
  await writeFile(destination, content)
}

async function makeValidArtifact() {
  const root = await mkdtemp(path.join(tmpdir(), 'community-operations-docs-'))
  const routes = [
    ['index.html', '<title>Ria & Seoa PaPa – 수익실험실</title>', 'https://www.breadlab.ai/', '<a href="/community/">Community</a>'],
    ['blog/index.html', '<title>Blog – Ria & Seoa PaPa</title>', 'https://www.breadlab.ai/blog/', ''],
    ['lab/index.html', '<title>수익실험실 – Ria & Seoa PaPa</title>', 'https://www.breadlab.ai/lab/', ''],
    ['blog/ceph-cluster-install-with-helm.html', '<title>[Kubernets] Ceph Cluster install with helm – Ria & Seoa PaPa</title>', 'https://www.breadlab.ai/blog/ceph-cluster-install-with-helm', ''],
    ['404.html', '<title>Page Not Found – Ria & Seoa PaPa</title>', 'https://www.breadlab.ai/404.html', ''],
  ]
  for (const [relativePath, title, canonical, body] of routes) {
    await put(root, relativePath, `<!doctype html><html><head>${title}<link rel="canonical" href="${canonical}"></head><body>${body}</body></html>`)
  }
  const shellTitles = new Map([
    ['community/index.html', '<title>Breadlab 커뮤니티</title>'],
    ['community/write/index.html', '<title>글쓰기 | Breadlab 커뮤니티</title>'],
    ['community/post/index.html', '<title>게시글 | Breadlab 커뮤니티</title>'],
    ['community/edit/index.html', '<title>글 수정 | Breadlab 커뮤니티</title>'],
    ['community/admin/reports/index.html', '<title>신고 관리 | Breadlab 커뮤니티</title>'],
    ['community/auth/callback/index.html', '<title>로그인 처리 | Breadlab 커뮤니티</title>'],
  ])
  for (const [relativePath, title] of shellTitles) {
    await put(root, relativePath, `${title}<script type="module" src="/community/assets/main-Ab12Cd34.js"></script>`)
  }
  const snapshotId = '11111111-1111-4111-8111-111111111111'
  const snapshotUrl = `https://www.breadlab.ai/community/content/${snapshotId}/`
  await put(root, `community/content/${snapshotId}/index.html`, `<link rel="canonical" href="${snapshotUrl}"><meta property="og:type" content="article"><meta property="og:url" content="${snapshotUrl}"><script type="application/ld+json">{"@type":"BlogPosting"}</script>`)
  await put(root, 'privacy.html', '<title>개인정보처리방침 – Ria & Seoa PaPa</title><link rel="canonical" href="https://www.breadlab.ai/privacy">giscus 댓글은 GitHub 계정으로 인증됩니다. 커뮤니티 Google OAuth 로그인은 Supabase Auth를 사용합니다. 안정적인 provider subject는 인증 계층에서만 사용하고 공개 프로필에는 개인정보가 아닌 결정적 로그인 이름, 최대 120자의 Google 표시 이름, 최대 2,048자의 HTTPS 프로필 이미지 URL, 사용자 ID와 로그인 세션 정보를 처리합니다. 이메일과 provider access token 또는 refresh token은 공개 프로필에 저장하지 않습니다. 처리 완료 후 최대 3년')
  await put(root, 'CNAME', 'www.breadlab.ai\n')
  await put(root, 'robots.txt', 'User-agent: *\nAllow: /\nSitemap: https://www.breadlab.ai/sitemap.xml\n')
  await put(root, 'sitemap.xml', [
    'https://www.breadlab.ai/',
    'https://www.breadlab.ai/blog/',
    'https://www.breadlab.ai/lab/',
    'https://www.breadlab.ai/blog/ceph-cluster-install-with-helm',
    'https://www.breadlab.ai/privacy',
    snapshotUrl,
  ].map((location) => `<loc>${location}</loc>`).join('\n'))
  for (const relativePath of ['css/style.css', 'js/personal-min.js', 'images/favicon.ico', 'community/assets/main-Ab12Cd34.js']) {
    await put(root, relativePath)
  }
  return root
}

function verify(root) {
  return spawnSync(process.execPath, [verifier, root], { encoding: 'utf8' })
}

test('defines three isolated environments and exact OAuth boundaries', async () => {
  const text = await allOperationsText()
  const oauth = await operationText('community-oauth-setup.md')
  assertMatches(text, [
    /local Docker/i,
    /hosted development/i,
    /production/i,
    /distinct project ref/i,
    /separate Google OAuth client/i,
    /redirect allow-list/i,
    /separate (?:publishable )?keys/i,
    /separate Storage/i,
    /separate test identit/i,
  ])
  assert.doesNotMatch(oauth, /staging|스테이징/i)
  assertMatches(oauth, [
    /http:\/\/localhost:5173\/community\/auth\/callback\//,
    /https:\/\/www\.breadlab\.ai\/community\/auth\/callback\//,
    /https:\/\/\$\{DEVELOPMENT_PROJECT_REF\}\.supabase\.co\/auth\/v1\/callback/,
    /https:\/\/\$\{PRODUCTION_PROJECT_REF\}\.supabase\.co\/auth\/v1\/callback/,
    /Google is the only enabled community OAuth provider/i,
    /Kakao and GitHub.*(?:future|disabled)/i,
  ])
  assert.doesNotMatch(oauth, /GitHub OAuth App|initiate GitHub login/i)
})

test('production-facing OAuth docs require Google-only enablement and contain no GitHub recovery/configuration instructions', async () => {
  const oauth = await operationText('community-oauth-setup.md')
  const runbook = await operationText('community-release-runbook.md')
  const checklist = await operationText('community-release-checklist.md')
  const readme = await readFile(path.join(repoRoot, 'README.md'), 'utf8')
  const productionDocs = `${oauth}\n${runbook}\n${checklist}\n${readme}`

  assertMatches(productionDocs, [
    /Google is the only enabled community OAuth provider/i,
    /Kakao and GitHub.*(?:future|disabled)/i,
    /Google.*Supabase.*\/auth\/v1\/callback/is,
    /production.*https:\/\/www\.breadlab\.ai\/community\/auth\/callback\//is,
  ])
  assert.doesNotMatch(productionDocs, /GitHub OAuth App|GitHub provider with PKCE|initiate GitHub login|development GitHub OAuth/i)
})

test('documents Free Plan pause, capacity, quota, and backup constraints', async () => {
  const text = await allOperationsText()
  assertMatches(text, [
    /paused project/i,
    /Resume project/i,
    /never fall(?:s)? back to production/i,
    /no artificial keepalive/i,
    /Free Plan/i,
    /managed daily backups?.*(?:not available|unavailable)/is,
    /PITR.*(?:not available|unavailable|must not)/is,
    /managed restore-to-new-project.*(?:not available|unavailable|must not)/is,
    /project clone.*(?:not available|unavailable|must not)/is,
    /temporary (?:paid )?upgrade.*(?:not a fallback|must not)/is,
    /paid.overage.*(?:never|must not)/is,
    /pause development.*(?:clean recovery target|recovery project)/is,
    /never repurpose production as development/i,
    /pg_cron/i,
    /pg_net/i,
    /current Free Plan quotas/i,
    /low.frequency/i,
  ])
})

test('documents encrypted logical backup, inventory, and recovery objectives', async () => {
  const text = await allOperationsText()
  assertMatches(text, [
    /pre-production migration/i,
    /logical database backup/i,
    /encrypt/i,
    /SHA-256/i,
    /private Storage inventory/i,
    /outside (?:the )?repository/i,
    /chmod 700/,
    /chmod 600/,
    /RPO.*24 hours?/is,
    /target RTO.*4 hours?/is,
    /quarterly restore drill/i,
    /database backups?.*do not include.*Storage.*object/is,
  ])
})

test('backup and restore plaintext cleanup is fail-closed and ciphertext publication is atomic', async () => {
  const backup = await operationText('community-backup-restore.md')
  assertMatches(backup, [
    /mkdir -m 700 "\$WORK_DIR"[\s\S]{0,1200}trap [^\n]*EXIT[\s\S]{0,300}trap [^\n]*INT[\s\S]{0,300}trap [^\n]*TERM/,
    /unset [^\n]*SUPABASE_DB_PASSWORD[^\n]*SUPABASE_ACCESS_TOKEN[^\n]*PRODUCTION_BACKUP_APPROVAL/,
    /rm -rf -- "\$WORK_DIR"/,
    /ARCHIVE_TMP=.*\$BACKUP_ROOT/,
    /age [^\n]*--output "\$ARCHIVE_TMP"/,
    /chmod 600 "\$ARCHIVE_TMP"[\s\S]*mv -- "\$ARCHIVE_TMP" "\$ARCHIVE"/,
    /sha256sum "\$ARCHIVE_BASENAME"/,
    /secure erase.*(?:not guaranteed|cannot be guaranteed).*SSD/is,
    /RESTORE_WORK_DIR[\s\S]{0,1200}trap [^\n]*EXIT[\s\S]{0,300}trap [^\n]*INT[\s\S]{0,300}trap [^\n]*TERM/,
    /cleanup_restore[\s\S]*trap - EXIT INT TERM/,
    /non-sensitive drill evidence/i,
  ])
})

test('backup includes migration history and restores all SQL atomically', async () => {
  const backup = await operationText('community-backup-restore.md')
  assertMatches(backup, [
    /db dump --project-ref "\$PRODUCTION_PROJECT_REF" --schema supabase_migrations[\s\\]*--file "\$WORK_DIR\/history_schema\.sql"/,
    /db dump --project-ref "\$PRODUCTION_PROJECT_REF" --data-only --use-copy[\s\\]*--schema supabase_migrations[\s\\]*--file "\$WORK_DIR\/history_data\.sql"/,
    /--exclude storage\.buckets_vectors[\s\\]*--exclude storage\.vector_indexes/,
    /psql --single-transaction --variable ON_ERROR_STOP=1[\s\S]*--file "\$RESTORE_WORK_DIR\/roles\.sql"[\s\S]*--file "\$RESTORE_WORK_DIR\/schema\.sql"[\s\S]*--file "\$RESTORE_WORK_DIR\/data\.sql"[\s\S]*--file "\$RESTORE_WORK_DIR\/history_schema\.sql"[\s\S]*--file "\$RESTORE_WORK_DIR\/history_data\.sql"/,
    /one `psql` process/i,
    /clean(?:,| ) empty recovery target/i,
    /plain SQL.*not.*pg_restore/is,
  ])
})

test('database restore accepts only recovery-bound Supabase connection targets', async () => {
  const backup = await operationText('community-backup-restore.md')
  const definition = backup.match(/validate_recovery_database_target\(\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(definition, 'the documented recovery database validator must be executable')

  const runValidator = (overrides) => spawnSync('bash', ['-c', `set -euo pipefail\n${definition}\nvalidate_recovery_database_target`], {
    encoding: 'utf8',
    env: {
      ...process.env,
      RECOVERY_PROJECT_REF: 'recovery-ref',
      DEVELOPMENT_PROJECT_REF: 'development-ref',
      PRODUCTION_PROJECT_REF: 'production-ref',
      PGHOST: 'db.recovery-ref.supabase.co',
      PGPORT: '5432',
      PGDATABASE: 'postgres',
      PGUSER: 'postgres',
      ...overrides,
    },
  })

  for (const fixture of [
    {},
    { PGHOST: 'aws-0-region.pooler.supabase.com', PGPORT: '5432', PGUSER: 'postgres.recovery-ref' },
    { PGHOST: 'aws-0-region.pooler.supabase.com', PGPORT: '6543', PGUSER: 'postgres.recovery-ref' },
  ]) {
    const result = runValidator(fixture)
    assert.equal(result.status, 0, result.stderr)
  }

  for (const fixture of [
    { RECOVERY_PROJECT_REF: 'development-ref' },
    { RECOVERY_PROJECT_REF: 'production-ref' },
    { PGHOST: 'db.other-ref.supabase.co' },
    { PGHOST: 'database.example.com' },
    { PGUSER: 'postgres.other-ref', PGHOST: 'aws-0-region.pooler.supabase.com', PGPORT: '6543' },
    { PGUSER: 'admin' },
    { PGDATABASE: 'app' },
    { PGPORT: '6543' },
    { PGPORT: 'not-a-port' },
  ]) {
    const result = runValidator(fixture)
    assert.notEqual(result.status, 0, `unsafe database target unexpectedly accepted: ${JSON.stringify(fixture)}`)
  }

  const validation = backup.indexOf('validate_recovery_database_target')
  const passwordPrompt = backup.indexOf("read -rsp 'Recovery database password: '")
  const psql = backup.indexOf('psql --single-transaction')
  assert.ok(validation >= 0 && validation < passwordPrompt && passwordPrompt < psql, 'target validation must precede the password prompt and psql')
  assert.match(backup, /psql --single-transaction --variable ON_ERROR_STOP=1[\s\\]*--host "\$PGHOST" --port "\$PGPORT" --dbname "\$PGDATABASE" --username "\$PGUSER"/)

  const evidenceBlock = backup.match(/```bash\n(RESTORE_EVIDENCE_TMP="\$\(mktemp[\s\S]*?trap - EXIT INT TERM)\n```/)?.[1]
  assert.ok(evidenceBlock, 'restore evidence block must remain executable')
  assert.doesNotMatch(evidenceBlock, /PGHOST|PGPORT|PGDATABASE|PGUSER|RECOVERY_PROJECT_REF/)

  const restoreBlock = backup.match(/```bash\n(: "\$\{RECOVERY_RESTORE_APPROVAL[\s\S]*?unset PGPASSWORD)\n```/)?.[1]
  assert.ok(restoreBlock, 'the documented database restore block must be executable')
  const root = await mkdtemp(path.join(tmpdir(), 'community-database-target-'))
  try {
    const bin = path.join(root, 'bin')
    const marker = path.join(root, 'psql-argv')
    await mkdir(bin)
    await writeFile(path.join(bin, 'psql'), '#!/usr/bin/env bash\nprintf \'%s\\n\' "$@" > "$PSQL_MARKER"\n')
    await chmod(path.join(bin, 'psql'), 0o700)
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PSQL_MARKER: marker,
      RECOVERY_RESTORE_APPROVAL: 'approved',
      RECOVERY_PROJECT_REF: 'recovery-ref',
      DEVELOPMENT_PROJECT_REF: 'development-ref',
      PRODUCTION_PROJECT_REF: 'production-ref',
      PGHOST: 'db.recovery-ref.supabase.co',
      PGPORT: '5432',
      PGDATABASE: 'postgres',
      PGUSER: 'postgres',
      RESTORE_WORK_DIR: root,
    }
    const approved = spawnSync('bash', ['-c', `set -euo pipefail\n${restoreBlock}`], { encoding: 'utf8', env, input: 'secret\n' })
    assert.equal(approved.status, 0, approved.stderr)
    assert.equal(await readFile(marker, 'utf8'), [
      '--single-transaction', '--variable', 'ON_ERROR_STOP=1',
      '--host', env.PGHOST, '--port', env.PGPORT, '--dbname', env.PGDATABASE, '--username', env.PGUSER,
      '--file', path.join(root, 'roles.sql'), '--file', path.join(root, 'schema.sql'),
      '--command', "SET session_replication_role = 'replica';", '--file', path.join(root, 'data.sql'),
      '--file', path.join(root, 'history_schema.sql'), '--file', path.join(root, 'history_data.sql'), '',
    ].join('\n'))
    await rm(marker)
    const rejected = spawnSync('bash', ['-c', `set -euo pipefail\n${restoreBlock}`], {
      encoding: 'utf8',
      env: { ...env, PGHOST: 'database.example.com' },
    })
    assert.notEqual(rejected.status, 0, 'an arbitrary host must stop before prompting or invoking psql')
    await assert.rejects(readFile(marker), 'rejected targets must not invoke psql')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Storage copy commands use one verified local tree and explicit project targets', async () => {
  const backup = await operationText('community-backup-restore.md')
  assertMatches(backup, [
    /mkdir -m 700 "\$WORK_DIR\/storage-objects"[\s\S]*mkdir -m 700 "\$WORK_DIR\/storage-objects\/community-images"/,
    /storage cp --experimental --recursive --project-ref "\$PRODUCTION_PROJECT_REF"[\s\\]*ss:\/\/\/community-images\/ "\$WORK_DIR\/storage-objects"/,
    /test -d "\$WORK_DIR\/storage-objects\/community-images"/,
    /storage cp --experimental --recursive --project-ref "\$RECOVERY_PROJECT_REF"[\s\\]*"\$RESTORE_WORK_DIR\/storage-objects\/community-images" ss:\/\/\//,
  ])
})

test('Storage inventory is deterministic, counted, hashed, and compared to downloaded bytes', async () => {
  const backup = await operationText('community-backup-restore.md')
  assertMatches(backup, [
    /storage ls --experimental --recursive --project-ref "\$PRODUCTION_PROJECT_REF"[\s\\]*ss:\/\/\/community-images\/ \| normalize_storage_inventory > "\$WORK_DIR\/private-storage-inventory\.txt"/,
    /find "\$WORK_DIR\/storage-objects\/community-images" -type f -printf '%P\\n'[\s\\]*\| LC_ALL=C sort > "\$WORK_DIR\/downloaded-storage-paths\.txt"/,
    /diff --unified[^\n]*private-storage-inventory\.txt[^\n]*downloaded-storage-paths\.txt/,
    /STORAGE_OBJECT_COUNT="\$\(wc -l < "\$WORK_DIR\/private-storage-inventory\.txt"[^\n]*\)"/,
    /STORAGE_INVENTORY_SHA256="\$\(sha256sum "\$WORK_DIR\/private-storage-inventory\.txt"[^\n]*\)"/,
    /test "\$STORAGE_OBJECT_COUNT" = "\$\(wc -l < "\$WORK_DIR\/downloaded-storage-paths\.txt"[^\n]*\)"/,
    /find \. -type f[^\n]*-print0[\s\\]*\| LC_ALL=C sort -z \| xargs -0 sha256sum > payload-sha256\.txt/,
    /sha256sum --check payload-sha256\.txt/,
    /restored-storage-inventory\.txt/,
    /diff --unified[^\n]*private-storage-inventory\.txt[^\n]*restored-storage-inventory\.txt/,
    /RESTORED_STORAGE_OBJECT_COUNT="\$\(wc -l < "\$RESTORE_WORK_DIR\/restored-storage-inventory\.txt"[^\n]*\)"/,
    /RESTORED_STORAGE_INVENTORY_SHA256="\$\(sha256sum "\$RESTORE_WORK_DIR\/restored-storage-inventory\.txt"[^\n]*\)"/,
    /test "\$RESTORED_STORAGE_OBJECT_COUNT" = "\$\(sed -n 's\/\^storage_object_count=/,
    /test "\$RESTORED_STORAGE_INVENTORY_SHA256" = "\$\(sed -n 's\/\^storage_inventory_sha256=/,
    /no signed URLs?[^.]*no object bod(?:y|ies)/is,
  ])
})

test('Storage inventories strictly normalize safe CLI paths including Unicode and an empty bucket', async () => {
  const backup = await operationText('community-backup-restore.md')
  const definitions = [...backup.matchAll(/normalize_storage_inventory\(\) \{[\s\S]*?\n\}/g)].map((match) => match[0])
  assert.equal(definitions.length, 2, 'backup and target restore must each define the strict normalizer')
  assert.equal(definitions[1], definitions[0], 'target restore listing must use the same strict normalizer')
  const [definition] = definitions
  assert.ok(definition, 'the documented inventory normalizer must be executable')
  assert.match(backup, /storage ls --experimental --recursive --project-ref "\$PRODUCTION_PROJECT_REF"[\s\\]*ss:\/\/\/community-images\/ \| normalize_storage_inventory/)
  assert.match(backup, /find "\$WORK_DIR\/storage-objects\/community-images" -type f -printf '%P\\n'/)
  const emptyBucketRoot = backup.indexOf('mkdir -m 700 "$WORK_DIR/storage-objects/community-images"')
  const download = backup.indexOf('storage cp --experimental --recursive --project-ref "$PRODUCTION_PROJECT_REF"')
  assert.ok(emptyBucketRoot >= 0 && emptyBucketRoot < download, 'the local bucket root must exist before an empty recursive download')

  const runNormalizer = (input) => spawnSync('bash', ['-c', `${definition}\nnormalize_storage_inventory`], {
    encoding: 'utf8',
    input,
  })
  const populated = runNormalizer('/community-images/root file.txt\n/community-images/중첩/파일 이름.txt\n/community-images/nested/file.txt\n')
  assert.equal(populated.status, 0, populated.stderr)
  assert.equal(populated.stdout, 'nested/file.txt\nroot file.txt\n중첩/파일 이름.txt\n')
  const empty = runNormalizer('')
  assert.equal(empty.status, 0, empty.stderr)
  assert.equal(empty.stdout, '')
  for (const input of [
    'ss:///community-images/root.txt\n',
    '/community-images/../../escaped\n',
    '/community-images/./x\n',
    '/community-images/a//b\n',
    '/community-images/a\\b\n',
    '/community-images//leading\n',
    '/community-images/control\tkey\n',
    '/community-images/duplicate\n/community-images/duplicate\n',
  ]) {
    const malformed = runNormalizer(input)
    assert.notEqual(malformed.status, 0, `unsafe Storage inventory unexpectedly accepted: ${JSON.stringify(input)}`)
  }

  const failedProducer = spawnSync('bash', ['-c', `set -o pipefail\n${definition}\n{ printf '%s\\n' '/community-images/safe'; exit 23; } | normalize_storage_inventory`], { encoding: 'utf8' })
  assert.notEqual(failedProducer.status, 0, 'upstream Storage CLI failures must propagate through the normalizer pipeline')
  assert.doesNotMatch(definition, /sort\s+-u|\buniq\b/, 'duplicate keys must be rejected, not silently deduplicated')

  const storageBlock = backup.match(/```bash\n(normalize_storage_inventory\(\) \{[\s\S]*?chmod 600 "\$WORK_DIR"\/\*\.sql "\$WORK_DIR"\/\*\.txt)\n```/)?.[1]
  assert.ok(storageBlock, 'the documented Storage backup block must be executable')
  const root = await mkdtemp(path.join(tmpdir(), 'community-empty-storage-'))
  try {
    const cli = path.join(root, 'community-app/node_modules/.bin/supabase')
    const work = path.join(root, 'work')
    const marker = path.join(root, 'cp-called')
    await mkdir(path.dirname(cli), { recursive: true })
    await mkdir(work)
    await writeFile(path.join(work, 'dummy.sql'), '')
    await writeFile(cli, `#!/usr/bin/env bash\nif [[ " $* " == *" storage ls "* ]]; then exit 0; fi\nif [[ " $* " == *" storage cp "* ]]; then : > "$CP_MARKER"; exit 17; fi\nexit 99\n`)
    await chmod(cli, 0o700)
    const result = spawnSync('bash', ['-c', `set -euo pipefail\n${storageBlock}`], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, WORK_DIR: work, REPO_ROOT: root, PRODUCTION_PROJECT_REF: 'example-ref', CP_MARKER: marker },
    })
    assert.equal(result.status, 0, result.stderr)
    await assert.rejects(readFile(marker), 'an empty bucket must not invoke recursive storage cp')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('Storage restore uploads the downloaded bucket subtree exactly once and verifies target keys', async () => {
  const backup = await operationText('community-backup-restore.md')
  assert.match(backup, /storage cp --experimental --recursive --project-ref "\$RECOVERY_PROJECT_REF"[\s\\]*"\$RESTORE_WORK_DIR\/storage-objects\/community-images" ss:\/\/\/[\s\n]/)
  assert.doesNotMatch(backup, /"\$RESTORE_WORK_DIR\/storage-objects\/community-images" ss:\/\/\/community-images\/?/)
  assert.match(backup, /CLI 2\.118\.0[\s\S]*source basename `community-images`[\s\S]*exactly once[\s\S]*original object keys/i)
  assert.match(backup, /storage ls --experimental --recursive --project-ref "\$RECOVERY_PROJECT_REF"[\s\\]*ss:\/\/\/community-images\/ \| normalize_storage_inventory/)
  assert.match(backup, /diff --unified "\$RESTORE_WORK_DIR\/private-storage-inventory\.txt" "\$RESTORE_WORK_DIR\/restored-storage-inventory\.txt"/)
})

test('hosted Supabase procedures never persist a link and every remote command has an explicit target', async () => {
  const text = await allOperationsText()
  assert.doesNotMatch(text, /\bsupabase\b[^\n]*[\s\\]*\blink --project-ref|\bdb (?:dump|push) --linked\b/)
  const hostedCommands = bashCommands(text).filter((command) =>
    /\bsupabase\b/.test(command) && /\b(?:db (?:dump|push)|storage (?:ls|cp)|functions deploy)\b/.test(command))
  assert.ok(hostedCommands.length >= 15, 'expected all documented hosted CLI commands')
  for (const command of hostedCommands) {
    assert.match(command, /--project-ref "\$(?:DEVELOPMENT|PRODUCTION|RECOVERY|TARGET)_PROJECT_REF"/, `implicit hosted target: ${command}`)
    assert.doesNotMatch(command, /\s--linked(?:\s|$)/, `linked-state target: ${command}`)
  }
})

test('archive checksum stores a basename and verifies the relocated archive/checksum pair', async () => {
  const backup = await operationText('community-backup-restore.md')
  assert.doesNotMatch(backup, /sha256sum "\$ARCHIVE" > "\$CHECKSUM_TMP"/)
  assert.match(backup, /ARCHIVE_DIR="\$\(dirname -- "\$ARCHIVE"\)"[\s\S]*ARCHIVE_BASENAME="\$\(basename -- "\$ARCHIVE"\)"/)
  assert.match(backup, /cd "\$ARCHIVE_DIR"[\s\S]{0,200}sha256sum "\$ARCHIVE_BASENAME" > "\$CHECKSUM_TMP"/)
  assert.match(backup, /mv -- "\$CHECKSUM_TMP" "\$CHECKSUM"/)
  assert.match(backup, /cd "\$ARCHIVE_DIR"[\s\S]{0,200}sha256sum --check "\$CHECKSUM_BASENAME"/)
  assert.match(backup, /CHECKSUM="\$ARCHIVE_DIR\/\$ARCHIVE_BASENAME\.sha256"/)
  assert.match(backup, /EXPECTED_ARCHIVE_CHECKSUM_RECORD="\$\(sha256sum "\$ARCHIVE_BASENAME"\)"/)
  assert.match(backup, /test "\$\(cat -- "\$CHECKSUM_BASENAME"\)" = "\$EXPECTED_ARCHIVE_CHECKSUM_RECORD"/)

  const root = await mkdtemp(path.join(tmpdir(), 'community-checksum-binding-'))
  try {
    await writeFile(path.join(root, 'A.tar.age'), 'archive-a')
    await writeFile(path.join(root, 'B.tar.age'), 'archive-b')
    const wrong = spawnSync('bash', ['-c', 'cd "$1"; sha256sum B.tar.age > A.tar.age.sha256; EXPECTED_ARCHIVE_CHECKSUM_RECORD="$(sha256sum A.tar.age)"; test "$(cat -- A.tar.age.sha256)" = "$EXPECTED_ARCHIVE_CHECKSUM_RECORD"', 'bash', root], { encoding: 'utf8' })
    assert.notEqual(wrong.status, 0, 'a sidecar naming another valid archive must be rejected')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('restore path guards canonicalize external directories and publish evidence only after verified cleanup', async () => {
  const backup = await operationText('community-backup-restore.md')
  assertMatches(backup, [
    /RESTORE_ROOT="\$\(realpath -e -- "\$RESTORE_ROOT_INPUT"\)"/,
    /EVIDENCE_PARENT="\$\(realpath -e -- "\$EVIDENCE_PARENT_INPUT"\)"/,
    /"\$RESTORE_ROOT_INPUT" = "\$RESTORE_ROOT"/,
    /"\$EVIDENCE_PARENT_INPUT" = "\$EVIDENCE_PARENT"/,
    /\[ -d "\$RESTORE_ROOT" \] && \[ ! -L "\$RESTORE_ROOT" \]/,
    /\[ -d "\$EVIDENCE_PARENT" \] && \[ ! -L "\$EVIDENCE_PARENT" \]/,
    /case "\$RESTORE_DRILL_EVIDENCE_PATH" in "\$RESTORE_ROOT\/"\*\)/,
  ])
  const cleanup = backup.indexOf('cleanup_restore\ntest ! -e "$RESTORE_WORK_DIR"')
  const publish = backup.indexOf('mv -- "$RESTORE_EVIDENCE_TMP" "$RESTORE_DRILL_EVIDENCE_PATH"')
  assert.ok(cleanup >= 0, 'cleanup and an absence assertion must be adjacent')
  assert.ok(publish > cleanup, 'passed evidence must publish only after zero-residue verification')
  assert.match(backup, /restore_exit\(\)[\s\S]*if \[ "\$\{RESTORE_EVIDENCE_PUBLISHED:-0\}" -ne 1 \]; then[\s\S]*rm -f -- "\$\{RESTORE_EVIDENCE_TMP:-\}" "\$RESTORE_DRILL_EVIDENCE_PATH"/)

  const cleanupDefinition = backup.match(/cleanup_restore\(\) \{[\s\S]*?\n\}/)?.[0]
  const evidenceBlock = backup.match(/```bash\n(RESTORE_EVIDENCE_TMP="\$\(mktemp[\s\S]*?trap - EXIT INT TERM)\n```/)?.[1]
  assert.ok(cleanupDefinition && evidenceBlock, 'cleanup and evidence publication blocks must be executable')
  const root = await mkdtemp(path.join(tmpdir(), 'community-restore-evidence-'))
  try {
    const restoreWork = path.join(root, 'restore-work')
    const evidencePath = path.join(root, 'restore-evidence.txt')
    const checksum = path.join(root, 'archive.sha256')
    await mkdir(restoreWork)
    await writeFile(path.join(restoreWork, 'plaintext.sql'), 'sensitive')
    await writeFile(checksum, 'abc123  archive.tar.age\n')
    const result = spawnSync('bash', ['-c', `set -euo pipefail
RESTORE_WORK_DIR="$TEST_RESTORE_WORK"
RESTORE_DRILL_EVIDENCE_PATH="$TEST_EVIDENCE_PATH"
EVIDENCE_PARENT="$TEST_EVIDENCE_PARENT"
EVIDENCE_BASENAME="restore-evidence.txt"
CHECKSUM="$TEST_CHECKSUM"
RESTORED_STORAGE_OBJECT_COUNT=0
RESTORED_STORAGE_INVENTORY_SHA256=empty
RESTORE_EVIDENCE_TMP=''
RESTORE_EVIDENCE_PUBLISHED=0
${cleanupDefinition}
${evidenceBlock}`], {
      encoding: 'utf8',
      env: {
        ...process.env,
        TEST_RESTORE_WORK: restoreWork,
        TEST_EVIDENCE_PATH: evidencePath,
        TEST_EVIDENCE_PARENT: root,
        TEST_CHECKSUM: checksum,
      },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(await readFile(evidencePath, 'utf8'), /zero_plaintext_retained=true/)
    await assert.rejects(readFile(path.join(restoreWork, 'plaintext.sql')), 'plaintext must be absent before evidence publication')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('hosted seed import binds both calls to the reviewed target and requires post-dry-run confirmation', async () => {
  const runbook = await operationText('community-release-runbook.md')
  const checklist = await operationText('community-release-checklist.md')
  assert.match(runbook, /assert_seed_import_target\(\) \{[\s\S]*node scripts\/assert-benefit-seed-target\.mjs[\s\S]*\n\}/)
  const hostedBlock = runbook.indexOf('assert_seed_import_target()')
  const dryRun = runbook.indexOf('node scripts/apply-benefit-directory-seed.mjs --dry-run', hostedBlock)
  const apply = runbook.indexOf('node scripts/apply-benefit-directory-seed.mjs\n', dryRun + 1)
  assert.ok(dryRun > 0 && apply > dryRun)
  assert.ok(runbook.lastIndexOf('assert_seed_import_target', dryRun) > runbook.lastIndexOf('node scripts/verify-benefit-directory-seed.mjs', dryRun))
  assert.ok(runbook.lastIndexOf('assert_seed_import_target', apply) > dryRun)
  assert.ok(runbook.lastIndexOf('TARGET_SEED_APPLY_CONFIRMATION', apply) > dryRun)
  assertMatches(runbook, [
    /TARGET_PROJECT_REF.*lowercase.*20/i,
    /REVIEWED_HEAD/,
    /git status --porcelain/,
    /TARGET_SEED_IMPORT_EVIDENCE_REF/,
    /DATABASE_URL.*(?:never|must not).*(?:print|output|log)/is,
  ])
  assertMatches(checklist, [
    /target binding.*before.*--dry-run/is,
    /target binding.*before.*normal import/is,
    /mismatch.*NO-GO/is,
    /post-dry-run confirmation/i,
  ])
})

test('operator publication preflights canonical private custody before every pipeline CLI', async () => {
  const runbook = await operationText('operator-benefit-publication.md')
  const checklist = await operationText('community-release-checklist.md')
  const firstPreflight = runbook.indexOf('preflight_authority')
  const firstCompiler = runbook.indexOf('scripts/compile-operator-benefit-candidates.py')
  assert.ok(firstPreflight > 0 && firstCompiler > firstPreflight)
  assertMatches(runbook, [
    /os\.path\.realpath\(raw, strict=True\)/,
    /os\.path\.isabs\(raw\).*os\.path\.abspath\(raw\) != raw/s,
    /common == resolved.*common == repo/s,
    /stat\.S_ISDIR.*0o700.*stat\.S_ISREG.*0o600.*st_nlink != 1/s,
    /os\.getuid\(\)/,
    /os\.lstat\(raw\)/,
    /ancestor.*symbolic[- ]link.*group\/world writable/is,
    /bounded.*32.*path/is,
    /custody-preflight:rejected/,
    /DECISIONS_PARENT/,
    /DECISIONS="\$DECISIONS_PARENT\/decisions\.json"/,
    /DECISIONS_LEAF.*safe.*leaf.*grammar/is,
    /decision_parent.*DECISIONS_PARENT.*decision_leaf.*DECISIONS_LEAF/is,
    /custody_preflight dir "\$DECISIONS_PARENT" absent "\$DECISIONS"/,
    /another external mode-0700 directory.*rejects before.*action/is,
    /preflight_decision_output "\$REVIEW_PARENT\/\$DECISIONS_LEAF"/,
    /preflight.*decision.*parent.*before.*decision.*exist/is,
    /preflight_file "\$DECISIONS"/,
    /accept(?:s)? optional.*--output-parent.*--output-leaf.*--dry-run.*ignores.*no writes/is,
    /recommended dry-run.*omit.*output/is,
    /accidental.*cooperating/is,
    /do not protect.*same-UID/is,
    /stdout is one nonempty canonical JSON object.*schema_version.*status.*counts.*reason_counts.*digests/is,
    /snapshots.*tracked synthetic fixture\/output parent.*unchanged/is,
  ])

  const decisionPreflight = runbook.match(/preflight_decision_output\(\) \{[\s\S]*?\n\}/)?.[0]
  assert.ok(decisionPreflight, 'decision output preflight must be executable')
  const probeRoot = await mkdtemp(path.join(tmpdir(), 'operator-decision-custody-'))
  try {
    const decisionsParent = path.join(probeRoot, 'decisions')
    const otherParent = path.join(probeRoot, 'other')
    await mkdir(decisionsParent, { mode: 0o700 })
    await mkdir(otherParent, { mode: 0o700 })
    const probe = spawnSync('bash', ['-c', `set -euo pipefail
DECISIONS_PARENT="$TEST_DECISIONS_PARENT"
DECISIONS_LEAF=decisions.json
DECISIONS="$DECISIONS_PARENT/decisions.json"
PREFLIGHT_CALLED=0
custody_preflight() { PREFLIGHT_CALLED=1; }
${decisionPreflight}
if preflight_decision_output "$TEST_OTHER_PARENT/decisions.json"; then exit 31; fi
test "$PREFLIGHT_CALLED" = 0
test ! -e "$DECISIONS"
preflight_decision_output "$DECISIONS"
test "$PREFLIGHT_CALLED" = 1
test ! -e "$DECISIONS"`], {
      encoding: 'utf8',
      env: {
        ...process.env,
        TEST_DECISIONS_PARENT: decisionsParent,
        TEST_OTHER_PARENT: otherParent,
      },
    })
    assert.equal(probe.status, 0, probe.stderr)
  } finally {
    await rm(probeRoot, { recursive: true, force: true })
  }

  assertMatches(checklist, [
    /canonical.*realpath -e.*absolute.*outside.*repository/is,
    /current UID.*directory 0700.*file 0600/is,
    /file.*link count.*one/is,
    /decision.*parent.*before.*creation.*file.*after/is,
    /every.*output parent.*every output leaf.*absent/is,
    /before every.*CLI/is,
  ])
})

test('operator publication central workflow executes exact-head, private evidence, namespaces, digest, env, and reconciliation contracts', async () => {
  const runbook = await operationText('operator-benefit-publication.md')
  const contract = runbook.match(/# TASK13_WORKFLOW_CONTRACT_BEGIN\n([\s\S]*?)# TASK13_WORKFLOW_CONTRACT_END/)?.[1]
  assert.ok(contract, 'central Task13 workflow contract must be extractable')
  const syntax = spawnSync('bash', ['-n'], { input: contract, encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)

  const root = await mkdtemp(path.join(tmpdir(), 'operator-task13-contract-'))
  try {
    const repo = path.join(root, 'repo')
    const custody = path.join(root, 'custody')
    await mkdir(repo, { mode: 0o700 })
    await mkdir(custody, { mode: 0o700 })
    assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo }).status, 0)
    assert.equal(spawnSync('git', ['config', 'user.email', 'task13@example.invalid'], { cwd: repo }).status, 0)
    assert.equal(spawnSync('git', ['config', 'user.name', 'Task13 Contract'], { cwd: repo }).status, 0)
    await writeFile(path.join(repo, 'tracked'), 'clean\n')
    assert.equal(spawnSync('git', ['add', 'tracked'], { cwd: repo }).status, 0)
    assert.equal(spawnSync('git', ['commit', '-qm', 'fixture'], { cwd: repo }).status, 0)
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim()
    const script = `${contract}\n${String.raw`
cd "$TEST_REPO"
REPO_ROOT="$TEST_REPO"
OPERATOR_CUSTODY_ROOT="$TEST_CUSTODY"
RUN_ID=run-0001
REVIEWED_HEAD_EVIDENCE="$TEST_CUSTODY/head.evidence"
LOCAL_PRIVATE_TMPDIR="$TEST_CUSTODY/tmp"
mkdir -m 700 "$LOCAL_PRIVATE_TMPDIR"
LOCAL_ENV=(/usr/bin/env -i HOME="$HOME" PATH="/usr/bin:/bin" LANG=C.UTF-8 LC_ALL=C.UTF-8 TMPDIR="$LOCAL_PRIVATE_TMPDIR")

REVIEWED_HEAD="$TEST_HEAD"
verify_exact_head
printf '%s\n' external-review >"$REVIEWED_HEAD_EVIDENCE"
chmod 600 "$REVIEWED_HEAD_EVIDENCE"
init_run_namespace
first_run_root="$RUN_ROOT"
test "$(stat -c %a "$RUN_ROOT")" = 700
if init_run_namespace; then exit 31; fi
test "$RUN_ROOT" = "$first_run_root"

space_file="$TEST_CUSTODY/file with spaces"
printf 'digest bytes' >"$space_file"
chmod 600 "$space_file"
test "$(sha_file "$space_file")" = "$(printf 'digest bytes' | sha256sum | cut -d' ' -f1)"
control_path="$TEST_CUSTODY/bad
name"
if sha_file "$control_path" >/dev/null 2>&1; then exit 32; fi

private_log="$RUN_EVIDENCE/private.log"
set +e
run_to_new_private_file "$private_log" bash -c 'printf stdout; printf stderr >&2; exit 23'
private_status=$?
set -e
test "$private_status" = 23
test "$(stat -c %a "$private_log")" = 600
test "$(cat "$private_log")" = stdoutstderr
if run_to_new_private_file "$private_log" true; then exit 33; fi

for child in supabase-start supabase-reset verifier importer; do
  capture="$RUN_EVIDENCE/$child.env"
  DATABASE_URL=forbidden PGHOST=forbidden NODE_OPTIONS=forbidden GIT_CONFIG_COUNT=1 GH_TOKEN=forbidden HTTPS_PROXY=forbidden \
    run_to_new_private_file "$capture" run_local_child /usr/bin/env
  for carrier in DATABASE_URL PGHOST NODE_OPTIONS GIT_CONFIG_COUNT GH_TOKEN HTTPS_PROXY; do
    if grep -q "^$carrier=" "$capture"; then exit 34; fi
  done
done

request_key=task13-request
batch_id=81000000-0000-0000-0000-000000000013
request_digest=ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff
printf '%s\n' "operator-benefit dry-run replayed: request=$request_key batch=$batch_id items=1 publications=1 sources=1 request_sha256=$request_digest" >"$RUN_EVIDENCE/replayed"
printf '%s\n' "operator-benefit dry-run applied: request=$request_key batch=$batch_id items=1 publications=1 sources=1 request_sha256=$request_digest" >"$RUN_EVIDENCE/applied"
test "$(classify_reconciliation "$RUN_EVIDENCE/replayed" 0 "$request_key" "$batch_id")" = reconciliation:verified-existing-state
test "$(classify_reconciliation "$RUN_EVIDENCE/applied" 0 "$request_key" "$batch_id")" = reconciliation:still-ambiguous-stop
test "$(classify_reconciliation "$RUN_EVIDENCE/replayed" 3 "$request_key" "$batch_id")" = reconciliation:still-ambiguous-stop

REVIEWED_HEAD=0000000000000000000000000000000000000000
if verify_exact_head; then exit 35; fi
test ! -e "$TEST_CUSTODY/custody-action"
`}`
    const wrongHeadProbe = spawnSync('bash', ['-c', `${contract}\ncd "$TEST_REPO"
REPO_ROOT="$TEST_REPO"
REVIEWED_HEAD=0000000000000000000000000000000000000000
if verify_exact_head; then touch "$TEST_CUSTODY/custody-action"; fi
test ! -e "$TEST_CUSTODY/custody-action"`], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, TASK13_CONTRACT_LOAD_ONLY: '1', TEST_REPO: repo, TEST_CUSTODY: custody },
    })
    assert.equal(wrongHeadProbe.status, 0, wrongHeadProbe.stderr)

    const result = spawnSync('bash', ['-c', script], {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        TASK13_CONTRACT_LOAD_ONLY: '1',
        TEST_REPO: repo,
        TEST_CUSTODY: custody,
        TEST_HEAD: head,
      },
    })
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('operator publication documents one immutable retry ledger and exact dry-run reconciliation command', async () => {
  const runbook = await operationText('operator-benefit-publication.md')
  assertMatches(runbook, [
    /RUN_ID.*RUN_ROOT.*candidate.*review.*import/is,
    /existing.*candidate.*review.*import.*production verifier.*resume downstream/is,
    /inputs.*candidate bytes.*change.*new run namespace.*fresh independent review/is,
    /exit(?:s)? 2\/3\/6\/7.*signal.*same.*request.*batch.*digests.*catalog/is,
    /--dry-run[\s\S]*reconciliation:verified-existing-state/is,
    /reconciliation:still-ambiguous-stop/,
    /never retry.*apply.*reconciliation.*exact/is,
    /no approved.*manual SQL|do not.*psql/is,
    /set \+x \+v\nset -euo pipefail/,
    /preflight.*Bash.*realpath.*stat.*git.*Node.*npm.*Python.*Docker.*Supabase.*ss/is,
  ])
})

test('documents safe credentials and explicit project targeting', async () => {
  const text = await allOperationsText()
  assertMatches(text, [
    /read -rsp ['"]Production database password: ['"] SUPABASE_DB_PASSWORD/,
    /export SUPABASE_DB_PASSWORD/,
    /nonempty/i,
    /DEVELOPMENT_PROJECT_REF.*PRODUCTION_PROJECT_REF.*(?:must differ|distinct)/is,
    /--project-ref "\$DEVELOPMENT_PROJECT_REF"/,
    /--project-ref "\$PRODUCTION_PROJECT_REF"/,
    /publishable key.*public/is,
    /(?:service-role|privileged).*password.*OAuth secret.*(?:private|secret|must not)/is,
    /never.*(?:CLI literal|command-line literal)/is,
    /never.*repository.*evidence.*Pages/is,
    /manual approval/i,
    /release-gate\.mjs.*never (?:runs|invokes)/is,
  ])
})

test('documents development integration and exact zero-residue cleanup', async () => {
  const text = await allOperationsText()
  assertMatches(text, [
    /development migration/i,
    /Functions/i,
    /OAuth/i,
    /Storage integration/i,
    /operator-recorded fixture IDs/i,
    /zero-residue read-back/i,
  ])
})

test('documents exact promotion order and separates probes from canary writes', async () => {
  const checklist = await operationText('community-release-checklist.md')
  const ordered = [
    'local exhaustive',
    'Task 16 E2E',
    'development cloud integration',
    'production backup',
    'additive backend deployment',
    'production read-only probes',
    'Pages deployment',
    'separately approved bounded write canary',
    'exact cleanup/read-back',
    'snapshots re-enable/observe',
  ]
  let cursor = -1
  for (const phrase of ordered) {
    const next = checklist.indexOf(phrase)
    assert.ok(next > cursor, `${phrase} must occur in promotion order`)
    cursor = next
  }
  assertMatches(checklist, [
    /read-only production probe.*strictly separate.*approved write canary/is,
    /pause.*community-snapshots\.yml.*canary/is,
    /restore.*community-snapshots\.yml.*cleanup/is,
    /deterministic prefix.*UUID/is,
    /exact canary fixture IDs/i,
    /zero-residue read-back/i,
  ])
})

test('production canary is an exact fail-closed Task 16 command contract', async () => {
  const runbook = await operationText('community-release-runbook.md')
  const checklist = await operationText('community-release-checklist.md')
  assertMatches(runbook, [
    /scripts\/community-production-canary\.mjs/,
    /currently (?:absent|not implemented).*Task 16.*prerequisite.*production release remains blocked/is,
    /PRODUCTION_CANARY_APPROVAL/,
    /CANARY_RUN_ID=.*randomUUID/,
    /release-canary-\$\{CANARY_RUN_ID\}/,
    /PRODUCTION_CANARY_EVIDENCE_PATH.*absolute.*outside (?:the )?repository/is,
    /CANARY_MAX_POSTS=1[\s\S]*CANARY_MAX_COMMENTS=1[\s\S]*CANARY_MAX_REACTIONS=1[\s\S]*CANARY_MAX_REPORTS=1[\s\S]*CANARY_MAX_OBJECTS=1/,
    /post ID.*comment ID.*reaction ID.*report ID.*object (?:ID|path)/is,
    /exact-ID cleanup/i,
    /exit nonzero.*zero-residue read-back.*(?:finds|detects).*residue/is,
    /gh workflow disable community-snapshots\.yml[\s\S]*community-production-canary\.mjs[\s\S]*gh workflow enable community-snapshots\.yml/,
    /community-production-canary\.mjs[\s\\]*--cleanup-exact-ids[\s\\]*--assert-zero-residue/,
    /re-enable[^.]*only after[^.]*cleanup[^.]*zero-residue read-back/is,
  ])
  assertMatches(checklist, [
    /node scripts\/community-production-canary\.mjs/,
    /currently (?:absent|not implemented).*Task 16/is,
    /hard write limits/i,
    /post.*comment.*reaction.*report.*object IDs/is,
    /do not re-enable.*community-snapshots\.yml.*until.*zero-residue/is,
    /community-production-canary\.mjs[\s\\]*--cleanup-exact-ids[\s\\]*--assert-zero-residue/,
  ])
})

test('documents forward-only database and source-driven Pages rollback', async () => {
  const text = await allOperationsText()
  assertMatches(text, [
    /additive migration/i,
    /no destructive down migration/i,
    /write-disable/i,
    /forward-fix/i,
    /disable writes.*backend mutation surface.*rollback Pages.*known-good source commit.*workflow.*forward-fix/is,
    /no destructive rollback/i,
    /preserve.*backup.*evidence/is,
  ])
})

test('uses only official Supabase, Google, and GitHub documentation links', async () => {
  const text = await allOperationsText()
  assertMatches(text, [
    /https:\/\/supabase\.com\/docs\/guides\/local-development\/cli\/getting-started/,
    /https:\/\/supabase\.com\/docs\/guides\/platform\/migrating-within-supabase\/backup-restore/,
    /https:\/\/supabase\.com\/docs\/guides\/auth\/redirect-urls/,
    /https:\/\/supabase\.com\/docs\/guides\/storage\/management\/download-objects/,
    /https:\/\/supabase\.com\/docs\/guides\/functions\/deploy/,
    /https:\/\/supabase\.com\/docs\/guides\/functions\/schedule-functions/,
    /https:\/\/developers\.google\.com\/identity\/protocols\/oauth2\/web-server/,
    /https:\/\/docs\.github\.com\/en\/pages\/getting-started-with-github-pages\/using-custom-workflows-with-github-pages/,
  ])
  const documentationUrls = text.match(/https:\/\/(?:supabase\.com\/docs|docs\.github\.com|developers\.google\.com)\/[^\s)>]+/g) ?? []
  for (const url of documentationUrls) {
    assert.ok(url.startsWith('https://supabase.com/docs/') || url.startsWith('https://docs.github.com/') || url.startsWith('https://developers.google.com/'), `non-authoritative documentation URL: ${url}`)
  }
})

test('contains no unresolved markers or secret-looking examples', async () => {
  const oauth = await operationText('community-oauth-setup.md')
  assert.ok(oauth.trim().length > 0, 'OAuth setup must be nonempty')
  const text = `${await allOperationsText()}\n${oauth}\n${await readFile(path.join(repoRoot, 'README.md'), 'utf8')}`
  assert.ok(text.includes(oauth), 'OAuth setup path must be included in the safety scan')
  assert.doesNotMatch(text, /\b(?:TODO|TBD|CHANGEME)\b/)
  assert.doesNotMatch(text, /\bsb_secret_[A-Za-z0-9._-]+/)
  assert.doesNotMatch(text, /\b(?:gh[opusr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/)
  assert.doesNotMatch(text, /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/)
  assert.doesNotMatch(text, /postgres(?:ql)?:\/\/[^\s"'<>]+/i)
})

test('README links runbooks and states the non-deploying gate boundary', async () => {
  const readme = await readFile(path.join(repoRoot, 'README.md'), 'utf8')
  for (const name of operationFiles) assert.match(readme, new RegExp(`docs/operations/${name.replaceAll('.', '\\.')}`))
  assert.match(readme, /release gate.*(?:does not|never).*(?:deploy|hosted mutation)/is)
})

for (const leakedSource of operationFiles) {
  test(`verify-site rejects docs/operations/${leakedSource}`, async () => {
    const root = await makeValidArtifact()
    try {
      await put(root, `docs/operations/${leakedSource}`, 'operational source')
      const result = verify(root)
      assert.notEqual(result.status, 0, `verifier unexpectedly accepted ${leakedSource}`)
      assert.match(result.stderr, /implementation\/private path leaked/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
}

for (const leakedSource of operationFiles) {
  test(`verify-site rejects ${leakedSource} from an arbitrary publishable path`, async () => {
    const root = await makeValidArtifact()
    try {
      await put(root, `public-copy/${leakedSource}`, 'operational source')
      const result = verify(root)
      assert.notEqual(result.status, 0, `verifier unexpectedly accepted public-copy/${leakedSource}`)
      assert.match(result.stderr, /community operations source leaked/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
}
