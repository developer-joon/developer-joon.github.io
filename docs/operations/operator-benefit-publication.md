# Operator-reviewed benefit publication

This runbook operates the Task 3–12 pipeline. It does not authorize research, review, a database write, or a release. Real retained evidence and every generated directory stay in restricted custody outside Git. The tracked fixtures and the Task 12 verifier are synthetic proof only; they do not prove that Task 13 real data has been compiled, reviewed, imported, or released.

## Authority and data boundary

A public proposition has exactly one authority tier:

| Tier | Meaning | May be created by this pipeline? |
|---|---|---|
| `official_verified` | Existing official evidence authority | No |
| `official_source_reviewed` | Independently reviewed company/public-agency source | Yes, only from `official_source_candidate` after approval |
| `operator_reviewed` | Independently reviewed eligible third-party source | Yes, only from `operator_review_candidate` after approval |
| `community_confirmed` | Existing community consensus authority | No |

The source registry is candidate eligibility, not publication approval. Publish only an atomic, concrete employer-provided action and its stated eligibility, location, amount, duration, or condition. Use a rights-safe paraphrase. A category, source title, generic culture statement, copied quote, retained statement, or inferred affiliate/workforce scope is not a proposition.

Private retained statements, quotes, response bodies, paths, source pointers, producer/reviewer identities, decision details, and private identifiers remain outside Git and public release evidence. Public import artifacts may contain only their exact contract fields. Public URLs and public stable IDs are allowed only in the import and v3 projection fields that the implementation validates. Do not retain business numbers, representative names, opening dates, credential-bearing URLs, private IDs, raw request/response bodies, or private artifact paths in terminal logs. CLI failures must remain the fixed codes/messages emitted by the tools; do not add raw exception output.

## Approval state machine

Each arrow is a separate decision. Approval at one arrow never authorizes another.

1. complete retained custody and caller-owned digest pins;
2. candidate compile dry-run (read-only);
3. candidate compile and staged read-back;
4. independent reviewer decision-file approval;
5. review dry-run, receipt build, and receipt read-back;
6. public-only import dry-run, import build, and import read-back;
7. Task 12 synthetic release verifier;
8. local Supabase preflight;
9. local importer dry-run and rollback read-back;
10. local importer apply and fresh persisted read-back;
11. hosted migration dry-run;
12. hosted migration apply;
13. hosted import dry-run;
14. hosted import apply;
15. hosted public read-back;
16. remote push, PR creation, merge, Pages deployment, and production release.

Candidate generation, independent review, import build, local apply, hosted dry-run, hosted apply, and public read-back require distinct approvals. The current repository has an approved **local-only** importer. It has no hosted operator-benefit import command or hosted target binder. Do not adapt the local command, pass a hosted URL, call the SQL function manually, or imply hosted import is available.

## Restricted shell setup

Run from the repository root on the exact reviewed commit. Provision every private directory before starting: the custody root, retained root, decisions parent, and candidate/review/import output parents must be canonical absolute paths outside Git. Private directories are current-UID mode 0700; private files are current-UID mode 0600 with link count one. Do not print any path, value, or resolved path.

The bounded helper below accepts at most 32 paths as arguments, emits nothing on success, and emits only a fixed reason on rejection. For every existing path it applies the `realpath -e` contract with `os.path.realpath(raw, strict=True)`, requires the caller spelling itself to be canonical and absolute (so `..`, `.`, repeated separators, and ancestor-symlink aliases cannot pass), rejects either side of a repository overlap, and checks the final object with `lstat`. Every ancestor must be a real non-symbolic-link directory owned by the current UID or root and not group/world writable. Exact private endpoints must be current-UID directories at 0700 or single-link regular files at 0600. An absent output leaf is accepted only when its canonical, external, current-UID mode-0700 parent already exists and `lstat` proves that no directory entry, including a dangling symlink, occupies the leaf.

This preflight addresses accidental mutation and cooperating processes while the operator has exclusive custody. Re-run it immediately before every consuming pipeline CLI, stop other writers, and preserve any unexpected residue. Pathname checks are not a kernel transaction and do not protect against arbitrary same-UID interposition between validation and use; use a privilege-separated or descriptor-relative redesign if that actor enters scope.

```bash
set -euo pipefail
umask 077
REPO_ROOT="$(realpath -e -- "$(git rev-parse --show-toplevel)")"
test "$PWD" = "$REPO_ROOT"
test -z "$(git status --porcelain=v1)"

: "${OPERATOR_CUSTODY_ROOT:?canonical restricted root outside Git}"
: "${RETAINED_ROOT:?canonical complete retained root}"
: "${RETAINED_MANIFEST:?canonical retained-manifest.json}"
: "${RETAINED_BATCH_ID:?exact retained batch id}"
: "${PUBLIC_LEADS:?canonical public lead file}"
: "${COMPANY_INDEX:?canonical company index}"
: "${SOURCE_REGISTRY:?canonical reviewed source registry}"
: "${DECISIONS_PARENT:?canonical pre-existing private reviewer output parent}"

CANDIDATE_PARENT="$OPERATOR_CUSTODY_ROOT/candidates"
REVIEW_PARENT="$OPERATOR_CUSTODY_ROOT/reviews"
IMPORT_PARENT="$OPERATOR_CUSTODY_ROOT/imports"
DECISIONS_LEAF="decisions.json"
DECISIONS="$DECISIONS_PARENT/decisions.json"
CANDIDATE_DIR="$CANDIDATE_PARENT/candidate"
REVIEW_DIR="$REVIEW_PARENT/receipt"
IMPORT_DIR="$IMPORT_PARENT/bundle"
CANDIDATE_DRY_RUN="$OPERATOR_CUSTODY_ROOT/candidate-dry-run.json"
REVIEW_DRY_RUN="$OPERATOR_CUSTODY_ROOT/review-dry-run.json"
REVIEW_BUILD="$OPERATOR_CUSTODY_ROOT/review-build.json"
IMPORT_DRY_RUN="$OPERATOR_CUSTODY_ROOT/import-dry-run.json"
IMPORT_BUILD="$OPERATOR_CUSTODY_ROOT/import-build.json"

custody_preflight() {
  python3 - "$REPO_ROOT" "$@" <<'PY'
import os
import stat
import sys

MAX_PATHS = 32
MAX_PATH_BYTES = 4096


def reject():
    raise ValueError


def lexical(raw):
    if (not raw or len(os.fsencode(raw)) > MAX_PATH_BYTES
            or not os.path.isabs(raw) or os.path.abspath(raw) != raw
            or (raw.startswith("//") and raw != "/")):
        reject()


def canonical_existing(raw):
    lexical(raw)
    resolved = os.path.realpath(raw, strict=True)
    if not os.path.isabs(resolved) or resolved != raw:
        reject()
    return resolved


def outside_repository(resolved, repo):
    common = os.path.commonpath((resolved, repo))
    if common == resolved or common == repo:
        reject()


def safe_ancestors(raw, uid):
    ancestor = os.path.dirname(raw)
    while True:
        info = os.lstat(ancestor)
        if (stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode)
                or info.st_uid not in (0, uid) or stat.S_IMODE(info.st_mode) & 0o022):
            reject()
        parent = os.path.dirname(ancestor)
        if parent == ancestor:
            return
        ancestor = parent


def checked_info(raw, repo, uid):
    resolved = canonical_existing(raw)
    outside_repository(resolved, repo)
    safe_ancestors(raw, uid)
    info = os.lstat(raw)
    if stat.S_ISLNK(info.st_mode) or info.st_uid != uid:
        reject()
    return info


def check_directory(raw, repo, uid):
    info = checked_info(raw, repo, uid)
    if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700:
        reject()


def check_file(raw, repo, uid):
    info = checked_info(raw, repo, uid)
    if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600
            or info.st_nlink != 1):
        reject()


def check_absent(raw, repo, uid):
    lexical(raw)
    outside_repository(raw, repo)
    parent = os.path.dirname(raw)
    check_directory(parent, repo, uid)
    try:
        os.lstat(raw)
    except FileNotFoundError:
        return
    reject()


def main(arguments):
    if len(arguments) < 3 or (len(arguments) - 1) % 2 or (len(arguments) - 1) // 2 > MAX_PATHS:
        reject()
    repo = canonical_existing(arguments[0])
    repo_info = os.lstat(repo)
    if stat.S_ISLNK(repo_info.st_mode) or not stat.S_ISDIR(repo_info.st_mode):
        reject()
    uid = os.getuid()
    handlers = {"dir": check_directory, "file": check_file, "absent": check_absent}
    for index in range(1, len(arguments), 2):
        handler = handlers.get(arguments[index])
        if handler is None:
            reject()
        handler(arguments[index + 1], repo, uid)


try:
    main(sys.argv[1:])
except BaseException:
    print("custody-preflight:rejected", file=sys.stderr)
    raise SystemExit(1)
PY
}

preflight_authority() {
  custody_preflight \
    dir "$OPERATOR_CUSTODY_ROOT" \
    dir "$RETAINED_ROOT" \
    file "$RETAINED_MANIFEST" \
    file "$PUBLIC_LEADS" \
    file "$COMPANY_INDEX" \
    file "$SOURCE_REGISTRY"
}
preflight_file() { custody_preflight file "$1"; }
preflight_decision_output() {
  local proposed="$1" decision_parent decision_leaf
  decision_parent="${proposed%/*}"
  decision_leaf="${proposed##*/}"
  # DECISIONS_LEAF has a safe leaf grammar; exact parent equality forbids nesting.
  case "$decision_leaf" in
    ''|.*|*[!A-Za-z0-9._-]*) return 1 ;;
  esac
  test "$decision_parent" = "$DECISIONS_PARENT" || return 1
  test "$decision_leaf" = "$DECISIONS_LEAF" || return 1
  test "$proposed" = "$DECISIONS_PARENT/$DECISIONS_LEAF" || return 1
  custody_preflight dir "$DECISIONS_PARENT" absent "$DECISIONS"
}
run_to_new_private_file() {
  local destination="$1" descriptor status
  shift
  set -C
  if ! { exec {descriptor}>"$destination"; } 2>/dev/null; then
    set +C
    printf '%s\n' 'custody-output:rejected' >&2
    return 1
  fi
  set +C
  if "$@" >&"$descriptor"; then status=0; else status=$?; fi
  exec {descriptor}>&-
  return "$status"
}

# Contract probe: a decision path in another external mode-0700 directory
# rejects before any reviewer action or write, even though that directory is safe.
if preflight_decision_output "$REVIEW_PARENT/$DECISIONS_LEAF"; then
  printf '%s\n' 'decision-output:wrong-parent-accepted' >&2
  exit 1
fi
test ! -e "$DECISIONS"
preflight_decision_output "$DECISIONS"

# First fail-closed gate: no pipeline CLI has run and every output leaf is absent.
preflight_authority
custody_preflight \
  dir "$DECISIONS_PARENT" \
  dir "$CANDIDATE_PARENT" dir "$REVIEW_PARENT" dir "$IMPORT_PARENT" \
  absent "$DECISIONS" absent "$CANDIDATE_DIR" absent "$REVIEW_DIR" absent "$IMPORT_DIR" \
  absent "$CANDIDATE_DRY_RUN" absent "$REVIEW_DRY_RUN" absent "$REVIEW_BUILD" \
  absent "$IMPORT_DRY_RUN" absent "$IMPORT_BUILD"

sha_file() { sha256sum -- "$1" 2>/dev/null | cut -d' ' -f1; }
RETAINED_MANIFEST_SHA256="$(sha_file "$RETAINED_MANIFEST")"
PUBLIC_LEADS_SHA256="$(sha_file "$PUBLIC_LEADS")"
COMPANY_INDEX_SHA256="$(sha_file "$COMPANY_INDEX")"
SOURCE_REGISTRY_SHA256="$(sha_file "$SOURCE_REGISTRY")"

authority_args=(
  --retained-root "$RETAINED_ROOT"
  --retained-manifest "$RETAINED_MANIFEST"
  --retained-batch-id "$RETAINED_BATCH_ID"
  --public-leads "$PUBLIC_LEADS"
  --company-index "$COMPANY_INDEX"
  --source-registry "$SOURCE_REGISTRY"
  --retained-manifest-sha256 "$RETAINED_MANIFEST_SHA256"
  --public-leads-sha256 "$PUBLIC_LEADS_SHA256"
  --company-index-sha256 "$COMPANY_INDEX_SHA256"
  --source-registry-sha256 "$SOURCE_REGISTRY_SHA256"
)
```

The preflight checks path custody, not content authority. The compiler and downstream verifiers still reopen, pin, and validate exact bytes. Record only aggregate counts by authority/category/outcome and exclusion/duplicate reason. Keep tool-emitted digests and reviewer fields only in the restricted revision-bound handoff, never in public logs.

## 1. Complete retained inventory gate

The authoritative manifest and caller-owned pins are independent inputs. Before parsing observations, the compiler requires the manifest file at the expected retained layout, checks every descriptor path, type, size and SHA-256, rejects symlinks/special files, rejects undeclared files or empty directories, and rechecks opened file identities. The public leads, company index, and source registry must also match their caller-owned pins.

The current CLI accepts one complete retained root and one manifest; it does not merge several retained roots. If the controlling inventory declares several roots or batches, materialize the approved complete manifest/root with the reviewed upstream custody procedure first. If no approved complete representation exists, stop. Never run a known-good subset such as `domestic-10`, and never remove a missing descriptor to refresh a manifest.

A missing root, file, lead, company, registry binding, source digest, or pin fails the whole publication. Custody drift after a read is a stop. Preserve the last verified public state and the ambiguous input/output residue for reconciliation.

## 2. Candidate dry-run, build, and read-back

The candidate, review, and import CLIs accept optional `--output-parent` and `--output-leaf` arguments with `--dry-run`, but dry-run ignores them and performs no writes. The recommended dry-run commands below omit output arguments; a tracked test may include them intentionally only to prove the no-write contract. Candidate dry-run stdout is one nonempty canonical JSON object with exactly `schema_version`, `status`, `counts`, `reason_counts`, and `digests`; this aggregate review surface contains no private values. Capture it only in restricted evidence. The no-clobber redirect and mode check below prevent replacement or permissive storage, while the compiler test snapshots the complete tracked synthetic fixture/output parent and proves the real CLI leaves both unchanged.

```bash
preflight_authority
custody_preflight dir "$OPERATOR_CUSTODY_ROOT" absent "$CANDIDATE_DRY_RUN"
run_to_new_private_file "$CANDIDATE_DRY_RUN" \
  python3 scripts/compile-operator-benefit-candidates.py \
  "${authority_args[@]}" \
  --dry-run
preflight_file "$CANDIDATE_DRY_RUN"

preflight_authority
custody_preflight \
  dir "$CANDIDATE_PARENT" \
  absent "$CANDIDATE_DIR"
python3 scripts/compile-operator-benefit-candidates.py \
  "${authority_args[@]}" \
  --output-parent "$CANDIDATE_PARENT" \
  --output-leaf candidate
```

The normal compiler validates exact staged bytes before its no-replace rename and parent-directory sync. Its exact output inventory is:

- `candidate.json`
- `operator-publications.jsonl`
- `operator-publication-sources.jsonl`
- `source-registry.jsonl`
- `exclusions.json`
- `SHA256SUMS` (sorted complete inventory excluding itself)

The next review command reopens the candidate and deterministically recomputes it from all pinned inputs; that is the independent candidate read-back. Candidate status remains `pending_independent_review`.

## 3. Independent decision and receipt

The reviewer must be a different actor from the producer and must receive the immutable candidate inventory plus permitted retained evidence, not only a sanitized summary. The independently authored decision file has exactly one decision for every candidate and binds the candidate/source digests. Approval requires entailment, exact entity scope, a safe paraphrase, reviewed category/currentness, and the exact limitation matrix. Rejection remains in the receipt but never enters public publication rows. `REVIEWED_AT` must be strictly later than every bound source observation/check.

Narrative approval is invalid. Changing any candidate byte, decision byte, registry binding, or pin requires a new candidate and fresh independent review. The decision output is not an independently supplied path: it is the fixed safe leaf `decisions.json` derived directly under the already canonical `DECISIONS_PARENT`. Before the reviewer creates anything, require exact dirname equality, no nested path, and an absent leaf under that preflighted external private parent.

```bash
preflight_authority
preflight_decision_output "$DECISIONS"
custody_preflight dir "$CANDIDATE_DIR"
```

The independent reviewer must author and seal the candidate-specific decision file at exactly `$DECISIONS`. A path in a different external 0700 directory, a nested path, a different leaf, or a pre-existing entry rejects before reviewer action. Only after creation, preflight that same exact path as a current-UID mode-0600, single-link regular file before hashing or consumption, then construct the review arguments:

```bash
: "${PRODUCER_ID:?bounded producer id}"
: "${REVIEWER_ID:?different bounded reviewer id}"
: "${REVIEWED_AT:?canonical UTC RFC 3339 instant}"
test "$PRODUCER_ID" != "$REVIEWER_ID"
preflight_file "$DECISIONS"
DECISIONS_SHA256="$(sha_file "$DECISIONS")"
review_args=(
  --candidate-dir "$CANDIDATE_DIR"
  "${authority_args[@]}"
  --decisions "$DECISIONS"
  --decisions-sha256 "$DECISIONS_SHA256"
  --producer-id "$PRODUCER_ID"
  --reviewer-id "$REVIEWER_ID"
  --reviewed-at "$REVIEWED_AT"
)

preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_PARENT" \
  absent "$REVIEW_DRY_RUN"
run_to_new_private_file "$REVIEW_DRY_RUN" \
  python3 scripts/review-operator-benefit-candidates.py \
  "${review_args[@]}" \
  --dry-run
preflight_file "$REVIEW_DRY_RUN"

preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_PARENT" \
  absent "$REVIEW_DIR" absent "$REVIEW_BUILD"
run_to_new_private_file "$REVIEW_BUILD" \
  python3 scripts/review-operator-benefit-candidates.py \
  "${review_args[@]}" \
  --output-parent "$REVIEW_PARENT" \
  --output-leaf receipt
preflight_file "$REVIEW_BUILD"
custody_preflight dir "$REVIEW_DIR"
```

Exact review inventory: `reviewed-decisions.jsonl`, `reviewer-receipt.json`, and `SHA256SUMS`. The normal build verifies the stage before publication; the import builder reopens and verifies the receipt again.

## 4. Public-only import dry-run, build, and read-back

```bash
preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" \
  dir "$OPERATOR_CUSTODY_ROOT" absent "$IMPORT_DRY_RUN"
run_to_new_private_file "$IMPORT_DRY_RUN" \
  python3 scripts/build-operator-benefit-import.py \
  "${review_args[@]}" \
  --receipt-dir "$REVIEW_DIR" \
  --dry-run
preflight_file "$IMPORT_DRY_RUN"

preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" dir "$IMPORT_PARENT" \
  absent "$IMPORT_DIR" absent "$IMPORT_BUILD"
run_to_new_private_file "$IMPORT_BUILD" \
  python3 scripts/build-operator-benefit-import.py \
  "${review_args[@]}" \
  --receipt-dir "$REVIEW_DIR" \
  --output-parent "$IMPORT_PARENT" \
  --output-leaf bundle
preflight_file "$IMPORT_BUILD"
custody_preflight dir "$IMPORT_DIR"
```

Exact import inventory: `import-batch.json`, `reviewed-items.jsonl`, `operator-publications.jsonl`, `operator-publication-sources.jsonl`, and `SHA256SUMS`. It contains approved rows only and maps only `official_source_candidate → official_source_reviewed` and `operator_review_candidate → operator_reviewed`. It forbids retained quote/body/private-origin/path and business-identity fields. The normal build validates staged output; the local importer reopens the candidate, receipt, and import directories independently and verifies them before and after the transaction.

## 5. Task 12 and local Supabase preflight

Task 12 builds and verifies its own immutable synthetic candidate → receipt → import → database fixture → actual v3 decoder chain. It does **not** consume the real directories above or prove a real database apply.

```bash
node scripts/verify-operator-benefit-release.mjs
npm --prefix community-app run db:start
npm --prefix community-app run db:reset
npm --prefix community-app run db:test:operator-task5-compatibility
npm --prefix community-app run db:test:operator-benefit-importer
npm --prefix community-app run db:test
npm --prefix community-app run db:lint
```

The importer refuses all `DATABASE_URL`, `DB_URL`, and libpq `PG*` target authority (except harmless `PGDATA`). It resolves only this repository's `supabase/config.toml`, repository-pinned Supabase CLI, `/usr/bin/docker`, the exact `supabase_db_developer-joon-community-design` container, loopback port `54322`, project/workdir labels, PostgreSQL 17 identity, and the pinned migration/catalog hashes. Do not export a database URL or call `psql` directly.

## 6. Local dry-run, apply, and full read-back

Create fresh public UUID/request namespaces in restricted evidence; never reuse a request key for different bytes. The CLI currently constructs only `approve` transitions. Use an external mode-0700 `TMPDIR` that is neither inside nor an ancestor of the repository or any input directory.

```bash
: "${LOCAL_IMPORT_APPROVAL:?separate approval for local data apply}"
: "${REQUEST_KEY:?unique bounded request key}"
: "${BATCH_ID:?canonical UUID}"
: "${REVIEWED_ITEM_NAMESPACE:?UUID first four groups}"
: "${PUBLICATION_NAMESPACE:?UUID first four groups}"
: "${OPERATOR_IMPORT_TMPDIR:?canonical private scratch outside inputs and repository}"
custody_preflight dir "$OPERATOR_IMPORT_TMPDIR"

unset DATABASE_URL DB_URL
while IFS='=' read -r name _; do
  case "$name" in PGDATA) ;; PG*) unset "$name" ;; esac
done < <(env)

apply_args=(
  --candidate-dir "$CANDIDATE_DIR"
  --review-dir "$REVIEW_DIR"
  --import-dir "$IMPORT_DIR"
  "${authority_args[@]}"
  --decisions "$DECISIONS"
  --decisions-sha256 "$DECISIONS_SHA256"
  --producer-id "$PRODUCER_ID"
  --reviewer-id "$REVIEWER_ID"
  --reviewed-at "$REVIEWED_AT"
  --request-key "$REQUEST_KEY"
  --batch-id "$BATCH_ID"
  --reviewed-item-namespace "$REVIEWED_ITEM_NAMESPACE"
  --publication-namespace "$PUBLICATION_NAMESPACE"
)

preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" dir "$IMPORT_DIR" \
  dir "$OPERATOR_IMPORT_TMPDIR"
TMPDIR="$OPERATOR_IMPORT_TMPDIR" \
  node scripts/apply-operator-benefit-import.mjs "${apply_args[@]}" --dry-run
printf '%s\n' 'STOP: verify rollback, unchanged full snapshot, and zero owned scratch residue'

: "${LOCAL_IMPORT_APPLY_CONFIRMATION:?fresh confirmation after dry-run review}"
preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" dir "$IMPORT_DIR" \
  dir "$OPERATOR_IMPORT_TMPDIR"
TMPDIR="$OPERATOR_IMPORT_TMPDIR" \
  node scripts/apply-operator-benefit-import.mjs "${apply_args[@]}" --apply
```

Dry-run executes the complete RPC and exact in-transaction read-back, rolls back, then compares a full operator-publication snapshot with the baseline. Apply compares all request-owned rows in both directions before commit, requires an explicit commit marker, resolves the same local identity/catalog again, and performs a fresh persisted receipt/batch/item/publication/source/event read-back. Success prints only request/batch IDs, aggregate counts, and request digest; retain that line only in restricted evidence.

Interpret outcomes exactly:

| Exit | State | Required response |
|---:|---|---|
| `0` | dry-run rolled back and verified, or apply committed and fresh read-back verified | Continue only to the separately approved next state. |
| `1` | definite precommit/tool/custody rejection | Prior public state is authoritative; fix inputs and rerun from the affected stage. |
| `2` | commit outcome indeterminate | Stop; perform read-only reconciliation by request key. Do not retry with new IDs. |
| `3` | committed but fresh verification failed | Treat as possibly committed; reconcile read-only. |
| `4` | committed and verified, cleanup residue | Preserve DB state; clean only importer-owned residue after inspection. |
| `5` | no verified commit, cleanup residue | Preserve residue; do not claim rollback plus clean state. |
| `6` | committed-unverified plus residue | Reconcile DB first, then owned residue. |
| `7` | indeterminate plus residue | Preserve all ambiguity; reconcile DB and residue. |
| `130/143` | interrupted | Do not infer rollback from a signal; reconcile if dispatch may have occurred. |

Never delete an unknown stage, foreign replacement, database receipt, event, or publication to make a retry pass.

## 7. Replace, withdraw, and rollback

The SQL contract supports append-only `approve`, `replace`, and `withdraw` actions. Replacement must point to the active adjacent predecessor, retain the same reviewed item/company/candidate/category/authority and exact approved batch/import bindings, mark the predecessor `superseded`, insert revision `n + 1`, copy one to eight exact sources, and append one `replaced` event. Withdrawal changes only the active publication to `withdrawn` and appends one `withdrawn` event. Immutable reviewed fields, source rows, receipts, and events are never edited or deleted.

However, `scripts/operator_benefits/apply_envelope.py` currently rejects every action except `approve`, and `apply-operator-benefit-import.mjs` always requests `approve`. Therefore **replace and withdraw are unavailable operationally**. Stop and obtain a reviewed CLI/envelope/read-back implementation plus new approval. Do not call `apply_operator_benefit_import_v1` by hand and do not manually update tables; either bypasses the importer custody/read-back and ledger boundary.

There is no destructive database rollback. Before commit, transaction failure preserves the prior verified state. After an indeterminate or committed-unverified result, preserve the last verified public state as the comparison baseline and reconcile the exact request receipt and revision/event lineage read-only. After a verified but incorrect commit, disable cutover/writes as applicable, preserve evidence, and forward-fix through a newly compiled candidate, new bytes, fresh independent review, and a supported audited transition. Candidate-byte changes never inherit an old review.

## 8. Cleanup and release handoff

```bash
npm --prefix community-app run db:stop
if /usr/bin/docker ps \
  --filter 'name=^/supabase_db_developer-joon-community-design$' \
  --format '{{.Names}}' | grep -Fxq 'supabase_db_developer-joon-community-design'; then
  printf '%s\n' 'local Supabase database container still running' >&2
  exit 1
fi
for port in 54321 54322 54323 54324; do
  if ss -H -ltn "sport = :$port" | grep -q .; then
    printf 'local Supabase port still listening: %s\n' "$port" >&2
    exit 1
  fi
done
```

Do not remove ambiguous or foreign residue. Remove only an invocation-owned scratch directory after the command proves clean completion and its expected owner marker/inventory is intact.

Task 14 freezes an exact committed HEAD. The external handoff records that HEAD, base, migration hashes, restricted artifact digests, aggregate counts, exact commands, local dry-run/apply/read-back state, and every unexecuted layer as `NOT RUN`. No tracked commit may follow without rerunning revision-bound verification on the new HEAD.

If browser, local HTTP server, hosted target, NTS canary, production canary, or sentinel execution is outside authorization, run only authorized constituent verifiers. Mark the composite release gate **NOT RUN / NO-GO**; constituent success is not composite success.

## Approval matrix

| Layer | Separate recorded approval | Current command/status |
|---|---|---|
| candidate generation | yes | three Python CLIs above; local restricted custody |
| independent review decision/receipt | yes, different reviewer | review CLI above |
| public import build | yes | import builder above; no DB write |
| local verification | yes | Task 12, DB suites, frontend/release constituents |
| local data apply | yes, plus post-dry-run confirmation | local importer only |
| remote branch push | yes | not performed by this runbook |
| PR creation | yes | not performed by this runbook |
| merge | yes | not performed by this runbook |
| hosted migration dry-run/apply | separate target-specific approvals | use the community release procedure, not the local importer |
| NTS canary | separate consent/identity/terms approval | not authorized by benefit publication approval |
| hosted operator import dry-run/apply | separate approvals | **unavailable: no approved hosted command** |
| hosted public read-back | separate target-specific approval | bounded public RPC procedure only after an authorized import |
| Pages deploy | separate exact-SHA approval | `.github/workflows/jekyll.yml` only |
| production release/canary | separate approvals | community release runbook; absent sentinel remains no-go |

An owner approval at any row authorizes only that row.