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

Run from the repository root on the exact reviewed commit. `REVIEWED_HEAD` is an independently supplied exact 40-character lowercase hexadecimal SHA; it must not be assigned from `git rev-parse HEAD`. A separate owner-only `REVIEWED_HEAD_EVIDENCE` file records the external review/handoff that supplied it. The clean-tree and exact-HEAD checks, tool preflight, and that evidence-file check all occur before candidate, decision, or output custody action. A wrong but clean HEAD is a fixed-category stop.

Provision the custody root and every authority input before starting. Each invocation receives a new `RUN_ID`; `RUN_ROOT=$OPERATOR_CUSTODY_ROOT/runs/$RUN_ID` is created once at mode 0700 with deterministic candidate, review, import, decision, temporary, and evidence children. Never derive a run ID from private input or reuse a namespace. Private directories are current-UID mode 0700; private files are current-UID mode 0600 with link count one. Do not print any path, value, resolved path, request ID, batch ID, or digest.

The tools preflight requires Bash 5+, `realpath`, `stat`, Git, Node, npm/npx, Python 3, `/usr/bin/docker`, the repository-pinned Supabase CLI, and `ss` before custody. Record versions only through `run_to_new_private_file` after the run namespace exists; report only `tools-preflight:rejected` outside private evidence. The local child wrapper uses an `env -i` allowlist, not a finite `env -u` denylist, so database/libpq carriers, hosted/project/approval variables, Python/Node/Git/shell injections, tokens/auth variables, and proxy variables are absent before Supabase startup as well as verifier/importer execution.

The bounded helper below accepts at most 32 paths as arguments, emits nothing on success, and emits only a fixed reason on rejection. Before `realpath`, hashing, or `lstat`, it rejects NUL (which an OS argument cannot carry), newline, carriage return, DEL, and every ASCII C0 control. For every existing path it applies the `realpath -e` contract with `os.path.realpath(raw, strict=True)`, requires the caller spelling itself to be canonical and absolute (so `..`, `.`, repeated separators, and ancestor-symlink aliases cannot pass), rejects either side of a repository overlap, and checks the final object with `lstat`. Every ancestor must be a real non-symbolic-link directory owned by the current UID or root and not group/world writable. Exact private endpoints must be current-UID directories at 0700 or single-link regular files at 0600. An absent output leaf is accepted only when its canonical, external, current-UID mode-0700 parent already exists and `lstat` proves that no directory entry, including a dangling symlink, occupies the leaf. The fd-bound digest helper accepts spaces without parsing a filename-bearing checksum line and prints only one lowercase SHA-256.

This preflight addresses accidental mutation and cooperating processes while the operator has exclusive custody. Re-run it immediately before every consuming pipeline CLI, stop other writers, and preserve any unexpected residue. Pathname checks are not a kernel transaction and do not protect against arbitrary same-UID interposition between validation and use; use a privilege-separated or descriptor-relative redesign if that actor enters scope.

```bash
# TASK13_WORKFLOW_CONTRACT_BEGIN
set +x +v
set -euo pipefail
umask 077

fixed_stop() { printf '%s\n' "$1" >&2; return 1; }
path_has_no_controls() {
  python3 - "$1" <<'PY'
import os, sys
raw = os.fsencode(sys.argv[1])
if not raw or b'\0' in raw or any(byte < 32 or byte == 127 for byte in raw):
    raise SystemExit(1)
PY
}
verify_exact_head() {
  case "${REVIEWED_HEAD:-}" in
    [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;;
    *) fixed_stop 'head-preflight:rejected'; return ;;
  esac
  test "$(git rev-parse HEAD 2>/dev/null)" = "$REVIEWED_HEAD" || { fixed_stop 'head-preflight:rejected'; return; }
  test -z "$(git status --porcelain=v1 2>/dev/null)" || { fixed_stop 'head-preflight:rejected'; return; }
}
init_run_namespace() {
  case "${RUN_ID:-}" in ''|.*|*[!A-Za-z0-9._-]*) fixed_stop 'run-namespace:rejected'; return ;; esac
  test "${#RUN_ID}" -le 64 || { fixed_stop 'run-namespace:rejected'; return; }
  RUN_ROOT="$OPERATOR_CUSTODY_ROOT/runs/$RUN_ID"
  RUN_EVIDENCE="$RUN_ROOT/evidence"
  CANDIDATE_PARENT="$RUN_ROOT/candidates"
  REVIEW_PARENT="$RUN_ROOT/reviews"
  IMPORT_PARENT="$RUN_ROOT/imports"
  DECISIONS_PARENT="$RUN_ROOT/decisions"
  LOCAL_PRIVATE_TMPDIR="$RUN_ROOT/tmp"
  LOCAL_PRIVATE_HOME="$RUN_ROOT/home"
  LOCAL_NPM_CACHE="$RUN_ROOT/npm-cache"
  if ! mkdir -m 700 -- "$OPERATOR_CUSTODY_ROOT/runs" 2>/dev/null; then
    test -d "$OPERATOR_CUSTODY_ROOT/runs" && test "$(stat -c %a -- "$OPERATOR_CUSTODY_ROOT/runs")" = 700 || {
      fixed_stop 'run-namespace:rejected'; return;
    }
  fi
  mkdir -m 700 -- "$RUN_ROOT" || { fixed_stop 'run-namespace:rejected'; return; }
  mkdir -m 700 -- "$RUN_EVIDENCE" "$CANDIDATE_PARENT" "$REVIEW_PARENT" \
    "$IMPORT_PARENT" "$DECISIONS_PARENT" "$LOCAL_PRIVATE_TMPDIR" \
    "$LOCAL_PRIVATE_HOME" "$LOCAL_NPM_CACHE" || {
      fixed_stop 'run-namespace:rejected'; return;
    }
}
sha_file() {
  path_has_no_controls "$1" || { fixed_stop 'digest:rejected'; return; }
  python3 - "$1" <<'PY'
import hashlib, os, stat, sys
path = sys.argv[1]
fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
try:
    before = os.fstat(fd)
    if not stat.S_ISREG(before.st_mode):
        raise ValueError
    digest = hashlib.sha256()
    while True:
        block = os.read(fd, 1024 * 1024)
        if not block:
            break
        digest.update(block)
    after = os.fstat(fd)
    if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) != \
       (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
        raise ValueError
    print(digest.hexdigest())
finally:
    os.close(fd)
PY
}
run_to_new_private_file() {
  local destination="$1" partial descriptor status publish_status
  shift
  path_has_no_controls "$destination" || { fixed_stop 'custody-output:rejected'; return; }
  partial="$destination.partial"
  set -C
  if ! { exec {descriptor}>"$partial"; } 2>/dev/null; then
    set +C
    fixed_stop 'custody-output:rejected'; return
  fi
  set +C
  if "$@" >&"$descriptor" 2>&1; then status=0; else status=$?; fi
  python3 - "$descriptor" <<'PY' || { exec {descriptor}>&-; fixed_stop 'custody-output:rejected'; return; }
import os, sys
os.fsync(int(sys.argv[1]))
PY
  exec {descriptor}>&-
  if python3 - "$partial" "$destination" <<'PY'
import os, sys
os.link(sys.argv[1], sys.argv[2], follow_symlinks=False)
os.unlink(sys.argv[1])
parent = os.open(os.path.dirname(sys.argv[2]), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
try:
    os.fsync(parent)
finally:
    os.close(parent)
PY
  then publish_status=0
  else publish_status=$?
  fi
  test "$publish_status" -eq 0 || { fixed_stop 'custody-output:rejected'; return; }
  return "$status"
}
run_local_child() { "${LOCAL_ENV[@]}" "$@"; }
classify_reconciliation() {
  local evidence="$1" status="$2" expected_request="$3" expected_batch="$4"
  if test "$status" -eq 0 && python3 - "$evidence" "$expected_request" "$expected_batch" <<'PY'
import re, sys
try:
    raw = open(sys.argv[1], 'rb').read(4097)
    if len(raw) > 4096:
        raise ValueError
    text = raw.decode('utf-8')
    pattern = (r'operator-benefit dry-run replayed: request=' + re.escape(sys.argv[2])
               + r' batch=' + re.escape(sys.argv[3])
               + r' items=[0-9]+ publications=[0-9]+ sources=[0-9]+'
               + r' request_sha256=[0-9a-f]{64}\n')
    if re.fullmatch(pattern, text) is None:
        raise ValueError
except BaseException:
    raise SystemExit(1)
PY
  then
    printf '%s\n' 'reconciliation:verified-existing-state'
  else
    printf '%s\n' 'reconciliation:still-ambiguous-stop'
  fi
}

custody_preflight() {
  python3 - "$REPO_ROOT" "$@" <<'PY'
import os
import stat
import sys
MAX_PATHS = 32
MAX_PATH_BYTES = 4096

def reject(): raise ValueError

def lexical(raw):
    encoded = os.fsencode(raw)
    if (not encoded or len(encoded) > MAX_PATH_BYTES or b'\0' in encoded
            or any(byte < 32 or byte == 127 for byte in encoded)
            or not os.path.isabs(raw) or os.path.abspath(raw) != raw
            or (raw.startswith("//") and raw != "/")):
        reject()

def canonical_existing(raw):
    lexical(raw)
    resolved = os.path.realpath(raw, strict=True)
    if not os.path.isabs(resolved) or resolved != raw: reject()
    return resolved

def outside_repository(resolved, repo):
    common = os.path.commonpath((resolved, repo))
    if common == resolved or common == repo: reject()

def safe_ancestors(raw, uid):
    ancestor = os.path.dirname(raw)
    while True:
        info = os.lstat(ancestor)
        if (stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode)
                or info.st_uid not in (0, uid) or stat.S_IMODE(info.st_mode) & 0o022): reject()
        parent = os.path.dirname(ancestor)
        if parent == ancestor: return
        ancestor = parent

def checked_info(raw, repo, uid):
    resolved = canonical_existing(raw)
    outside_repository(resolved, repo)
    safe_ancestors(raw, uid)
    info = os.lstat(raw)
    if stat.S_ISLNK(info.st_mode) or info.st_uid != uid: reject()
    return info

def check_directory(raw, repo, uid):
    info = checked_info(raw, repo, uid)
    if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700: reject()

def check_file(raw, repo, uid):
    info = checked_info(raw, repo, uid)
    if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600
            or info.st_nlink != 1): reject()

def check_absent(raw, repo, uid):
    lexical(raw)
    outside_repository(raw, repo)
    check_directory(os.path.dirname(raw), repo, uid)
    try: os.lstat(raw)
    except FileNotFoundError: return
    reject()

def main(arguments):
    if len(arguments) < 3 or (len(arguments) - 1) % 2 or (len(arguments) - 1) // 2 > MAX_PATHS: reject()
    repo = canonical_existing(arguments[0])
    repo_info = os.lstat(repo)
    if stat.S_ISLNK(repo_info.st_mode) or not stat.S_ISDIR(repo_info.st_mode): reject()
    uid = os.getuid()
    handlers = {"dir": check_directory, "file": check_file, "absent": check_absent}
    for index in range(1, len(arguments), 2):
        handler = handlers.get(arguments[index])
        if handler is None: reject()
        handler(arguments[index + 1], repo, uid)
try: main(sys.argv[1:])
except BaseException:
    print("custody-preflight:rejected", file=sys.stderr)
    raise SystemExit(1)
PY
}
preflight_authority() {
  custody_preflight dir "$OPERATOR_CUSTODY_ROOT" dir "$RETAINED_ROOT" \
    file "$RETAINED_MANIFEST" file "$PUBLIC_LEADS" file "$COMPANY_INDEX" file "$SOURCE_REGISTRY"
}
preflight_file() { custody_preflight file "$1"; }
preflight_decision_output() {
  local proposed="$1" decision_parent decision_leaf
  decision_parent="${proposed%/*}"; decision_leaf="${proposed##*/}"
  # DECISIONS_LEAF has a safe leaf grammar; exact parent equality forbids nesting.
  case "$decision_leaf" in ''|.*|*[!A-Za-z0-9._-]*) return 1 ;; esac
  test "$decision_parent" = "$DECISIONS_PARENT" || return 1
  test "$decision_leaf" = "$DECISIONS_LEAF" || return 1
  test "$proposed" = "$DECISIONS_PARENT/$DECISIONS_LEAF" || return 1
  custody_preflight dir "$DECISIONS_PARENT" absent "$DECISIONS"
}
preflight_tools() {
  test -n "${BASH_VERSION:-}" && test "${BASH_VERSINFO[0]}" -ge 5 || return 1
  for tool in realpath stat git node npm npx python3 ss; do command -v "$tool" >/dev/null 2>&1 || return 1; done
  test -x /usr/bin/docker || return 1
  test -x "$REPO_ROOT/community-app/node_modules/.bin/supabase" || return 1
  NODE_BIN="$(realpath -e -- "$(command -v node)")"
  NPM_BIN="$(realpath -e -- "$(command -v npm)")"
  NPX_BIN="$(realpath -e -- "$(command -v npx)")"
  PYTHON_BIN="$(realpath -e -- "$(command -v python3)")"
  SS_BIN="$(realpath -e -- "$(command -v ss)")"
  "$NODE_BIN" --version >/dev/null 2>&1 && "$NPM_BIN" --version >/dev/null 2>&1 \
    && "$NPX_BIN" --version >/dev/null 2>&1 && python3 --version >/dev/null 2>&1 \
    && git --version >/dev/null 2>&1 && realpath --version >/dev/null 2>&1 \
    && stat --version >/dev/null 2>&1 && /usr/bin/docker --version >/dev/null 2>&1 \
    && "$REPO_ROOT/community-app/node_modules/.bin/supabase" --version >/dev/null 2>&1 \
    && "$SS_BIN" -V >/dev/null 2>&1
}

if test "${TASK13_CONTRACT_LOAD_ONLY:-0}" != 1; then
  : "${REVIEWED_HEAD:?independently supplied exact lowercase 40-hex SHA}"
  : "${REVIEWED_HEAD_EVIDENCE:?external mode-0600 evidence that supplied REVIEWED_HEAD}"
  : "${OPERATOR_CUSTODY_ROOT:?canonical restricted root outside Git}"
  : "${RUN_ID:?new bounded invocation identifier}"
  : "${RETAINED_ROOT:?canonical complete retained root}"
  : "${RETAINED_MANIFEST:?canonical retained-manifest.json}"
  : "${RETAINED_BATCH_ID:?exact retained batch id}"
  : "${PUBLIC_LEADS:?canonical public lead file}"
  : "${COMPANY_INDEX:?canonical company index}"
  : "${SOURCE_REGISTRY:?canonical reviewed source registry}"
  REPO_ROOT="$(realpath -e -- "$(git rev-parse --show-toplevel)")"
  test "$PWD" = "$REPO_ROOT"
  verify_exact_head
  preflight_tools || { fixed_stop 'tools-preflight:rejected'; exit 1; }
  custody_preflight dir "$OPERATOR_CUSTODY_ROOT" file "$REVIEWED_HEAD_EVIDENCE"
  init_run_namespace

  DECISIONS_LEAF=decisions.json
  DECISIONS="$DECISIONS_PARENT/decisions.json"
  CANDIDATE_DIR="$CANDIDATE_PARENT/candidate"
  REVIEW_DIR="$REVIEW_PARENT/receipt"
  IMPORT_DIR="$IMPORT_PARENT/bundle"
  CANDIDATE_DRY_RUN="$RUN_EVIDENCE/candidate-dry-run.json"
  CANDIDATE_BUILD="$RUN_EVIDENCE/candidate-build.json"
  REVIEW_DRY_RUN="$RUN_EVIDENCE/review-dry-run.json"
  REVIEW_BUILD="$RUN_EVIDENCE/review-build.json"
  IMPORT_DRY_RUN="$RUN_EVIDENCE/import-dry-run.json"
  IMPORT_BUILD="$RUN_EVIDENCE/import-build.json"
  LOCAL_PREFLIGHT="$RUN_EVIDENCE/local-preflight.log"
  LOCAL_SUPABASE_START="$RUN_EVIDENCE/local-supabase-start.log"
  LOCAL_SUPABASE_RESET="$RUN_EVIDENCE/local-supabase-reset.log"
  LOCAL_TASK5_TEST="$RUN_EVIDENCE/local-task5-test.log"
  LOCAL_IMPORTER_TEST="$RUN_EVIDENCE/local-importer-test.log"
  LOCAL_DATABASE_TEST="$RUN_EVIDENCE/local-database-test.log"
  LOCAL_DATABASE_LINT="$RUN_EVIDENCE/local-database-lint.log"
  LOCAL_DRY_RUN="$RUN_EVIDENCE/local-dry-run.log"
  LOCAL_APPLY="$RUN_EVIDENCE/local-apply.log"
  LOCAL_RECONCILE="$RUN_EVIDENCE/local-reconcile.log"
  LOCAL_ENV=(/usr/bin/env -i HOME="$LOCAL_PRIVATE_HOME" \
    PATH="$(dirname "$NODE_BIN"):/usr/bin:/usr/sbin:/bin:$REPO_ROOT/community-app/node_modules/.bin" \
    LANG=C.UTF-8 LC_ALL=C.UTF-8 TMPDIR="$LOCAL_PRIVATE_TMPDIR" NPM_CONFIG_CACHE="$LOCAL_NPM_CACHE")

  # Contract probe: another external mode-0700 directory rejects before reviewer action.
  if preflight_decision_output "$REVIEW_PARENT/$DECISIONS_LEAF"; then exit 1; fi
  test ! -e "$DECISIONS"
  preflight_decision_output "$DECISIONS"
  preflight_authority
  custody_preflight dir "$DECISIONS_PARENT" dir "$CANDIDATE_PARENT" dir "$REVIEW_PARENT" dir "$IMPORT_PARENT" \
    absent "$DECISIONS" absent "$CANDIDATE_DIR" absent "$REVIEW_DIR" absent "$IMPORT_DIR" \
    absent "$CANDIDATE_DRY_RUN" absent "$CANDIDATE_BUILD" absent "$REVIEW_DRY_RUN" absent "$REVIEW_BUILD" \
    absent "$IMPORT_DRY_RUN" absent "$IMPORT_BUILD"

  RETAINED_MANIFEST_SHA256="$(sha_file "$RETAINED_MANIFEST")"
  PUBLIC_LEADS_SHA256="$(sha_file "$PUBLIC_LEADS")"
  COMPANY_INDEX_SHA256="$(sha_file "$COMPANY_INDEX")"
  SOURCE_REGISTRY_SHA256="$(sha_file "$SOURCE_REGISTRY")"
  authority_args=(
    --retained-root "$RETAINED_ROOT" --retained-manifest "$RETAINED_MANIFEST"
    --retained-batch-id "$RETAINED_BATCH_ID" --public-leads "$PUBLIC_LEADS"
    --company-index "$COMPANY_INDEX" --source-registry "$SOURCE_REGISTRY"
    --retained-manifest-sha256 "$RETAINED_MANIFEST_SHA256"
    --public-leads-sha256 "$PUBLIC_LEADS_SHA256" --company-index-sha256 "$COMPANY_INDEX_SHA256"
    --source-registry-sha256 "$SOURCE_REGISTRY_SHA256"
  )
fi
# TASK13_WORKFLOW_CONTRACT_END
```

The preflight checks path custody, not content authority. The compiler and downstream verifiers still reopen, pin, and validate exact bytes. Record only aggregate counts by authority/category/outcome and exclusion/duplicate reason. Keep tool-emitted digests and reviewer fields only in the restricted revision-bound handoff, never in public logs. `run_to_new_private_file` creates a fixed `.partial` leaf with noclobber, captures stdout and stderr together, fsyncs it, publishes it by no-clobber hard link, fsyncs the parent, and returns the child's original exit status. A collision or interrupted partial is evidence, not an invitation to overwrite or delete it.

### Invocation ledger, failure, and resume

Use this immutable stage ledger inside one `RUN_ROOT`:

| Stage | Fixed leaf | Successful publication proof | Resume rule |
|---|---|---|---|
| authority pins | private evidence fields | all fd-bound digests and exact authority arguments fixed | any authority-byte change requires a new run |
| candidate | `candidates/candidate` | normal compiler returned zero and published exact inventory | the production review CLI reopens and independently verifies it before a receipt |
| decision | `decisions/decisions.json` | independent reviewer sealed the absent fixed leaf | any decision-byte change requires a new run |
| review | `reviews/receipt` | normal review CLI returned zero and published exact inventory | the production import dry-run reopens and verifies candidate plus receipt |
| import | `imports/bundle` | normal import builder returned zero and published exact inventory | the production local importer dry-run reopens and verifies all three roots |
| local database | request/batch/digest-bound private log | importer reports verified rollback, verified commit, or exact replay | use the reconciliation rule below after uncertainty |

After failure, preserve all residue and evidence. For an existing successfully published candidate, review, or import, use the production verifier named in the table and resume downstream rather than overwrite that stage. If authority inputs, decisions, or candidate bytes change, allocate a new run namespace and restart candidate compilation through fresh independent review. The runbook has no approved cleanup tool for nonempty, published, partial, foreign, or ambiguous artifacts: retain them and STOP. An exact invocation-owned empty unpublished directory may be removed only by a separately reviewed cleanup tool; none is currently documented here, so retain it as well. Never use `rm -rf` or refresh a manifest to make a retry fit.

## 1. Complete retained inventory gate

The authoritative manifest and caller-owned pins are independent inputs. Before parsing observations, the compiler requires the manifest file at the expected retained layout, checks every descriptor path, type, size and SHA-256, rejects symlinks/special files, rejects undeclared files or empty directories, and rechecks opened file identities. The public leads, company index, and source registry must also match their caller-owned pins.

The current CLI accepts one complete retained root and one manifest; it does not merge several retained roots. If the controlling inventory declares several roots or batches, materialize the approved complete manifest/root with the reviewed upstream custody procedure first. If no approved complete representation exists, stop. Never run a known-good subset such as `domestic-10`, and never remove a missing descriptor to refresh a manifest.

A missing root, file, lead, company, registry binding, source digest, or pin fails the whole publication. Custody drift after a read is a stop. Preserve the last verified public state and the ambiguous input/output residue for reconciliation.

## 2. Candidate dry-run, build, and read-back

The candidate, review, and import CLIs accept optional `--output-parent` and `--output-leaf` arguments with `--dry-run`, but dry-run ignores them and performs no writes. The recommended dry-run commands below omit output arguments; a tracked test may include them intentionally only to prove the no-write contract. Candidate dry-run stdout is one nonempty canonical JSON object with exactly `schema_version`, `status`, `counts`, `reason_counts`, and `digests`; this aggregate review surface contains no private values. Capture it only in restricted evidence. The no-clobber redirect and mode check below prevent replacement or permissive storage, while the compiler test snapshots the complete tracked synthetic fixture/output parent and proves the real CLI leaves both unchanged.

```bash
preflight_authority
custody_preflight dir "$OPERATOR_CUSTODY_ROOT" absent "$CANDIDATE_DRY_RUN"
run_to_new_private_file "$CANDIDATE_DRY_RUN" run_local_child \
  "$PYTHON_BIN" scripts/compile-operator-benefit-candidates.py \
  "${authority_args[@]}" \
  --dry-run
preflight_file "$CANDIDATE_DRY_RUN"

preflight_authority
custody_preflight \
  dir "$CANDIDATE_PARENT" \
  absent "$CANDIDATE_DIR"
custody_preflight dir "$RUN_EVIDENCE" absent "$CANDIDATE_BUILD"
run_to_new_private_file "$CANDIDATE_BUILD" run_local_child \
  "$PYTHON_BIN" scripts/compile-operator-benefit-candidates.py \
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
run_to_new_private_file "$REVIEW_DRY_RUN" run_local_child \
  "$PYTHON_BIN" scripts/review-operator-benefit-candidates.py \
  "${review_args[@]}" \
  --dry-run
preflight_file "$REVIEW_DRY_RUN"

preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_PARENT" \
  absent "$REVIEW_DIR" absent "$REVIEW_BUILD"
run_to_new_private_file "$REVIEW_BUILD" run_local_child \
  "$PYTHON_BIN" scripts/review-operator-benefit-candidates.py \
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
run_to_new_private_file "$IMPORT_DRY_RUN" run_local_child \
  "$PYTHON_BIN" scripts/build-operator-benefit-import.py \
  "${review_args[@]}" \
  --receipt-dir "$REVIEW_DIR" \
  --dry-run
preflight_file "$IMPORT_DRY_RUN"

preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" dir "$IMPORT_PARENT" \
  absent "$IMPORT_DIR" absent "$IMPORT_BUILD"
run_to_new_private_file "$IMPORT_BUILD" run_local_child \
  "$PYTHON_BIN" scripts/build-operator-benefit-import.py \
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
run_to_new_private_file "$LOCAL_PREFLIGHT" run_local_child \
  "$NODE_BIN" scripts/verify-operator-benefit-release.mjs || {
    printf '%s\n' 'local-verifier:rejected' >&2; exit 1;
  }
run_to_new_private_file "$LOCAL_SUPABASE_START" run_local_child \
  "$NPX_BIN" --no-install --prefix "$REPO_ROOT/community-app" supabase start --workdir "$REPO_ROOT" || {
    printf '%s\n' 'local-supabase-start:rejected' >&2; exit 1;
  }
run_to_new_private_file "$LOCAL_SUPABASE_RESET" run_local_child \
  "$NPX_BIN" --no-install --prefix "$REPO_ROOT/community-app" supabase db reset --workdir "$REPO_ROOT" || {
    printf '%s\n' 'local-supabase-reset:rejected' >&2; exit 1;
  }
run_to_new_private_file "$LOCAL_TASK5_TEST" run_local_child \
  /usr/bin/bash "$REPO_ROOT/supabase/tests/operator_benefit_task5_compatibility.sh" || {
    printf '%s\n' 'local-task5-test:rejected' >&2; exit 1;
  }
run_to_new_private_file "$LOCAL_IMPORTER_TEST" run_local_child \
  /usr/bin/bash "$REPO_ROOT/supabase/tests/operator_benefit_importer_integration.sh" || {
    printf '%s\n' 'local-importer-test:rejected' >&2; exit 1;
  }
run_to_new_private_file "$LOCAL_DATABASE_TEST" run_local_child \
  "$NPX_BIN" --no-install --prefix "$REPO_ROOT/community-app" supabase test db --workdir "$REPO_ROOT" || {
    printf '%s\n' 'local-database-test:rejected' >&2; exit 1;
  }
run_to_new_private_file "$LOCAL_DATABASE_LINT" run_local_child \
  "$NPX_BIN" --no-install --prefix "$REPO_ROOT/community-app" supabase db lint --workdir "$REPO_ROOT" --level error || {
    printf '%s\n' 'local-database-lint:rejected' >&2; exit 1;
  }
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
custody_preflight dir "$LOCAL_PRIVATE_TMPDIR"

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
  dir "$LOCAL_PRIVATE_TMPDIR"
run_to_new_private_file "$LOCAL_DRY_RUN" run_local_child \
  "$NODE_BIN" scripts/apply-operator-benefit-import.mjs "${apply_args[@]}" --dry-run || {
    printf '%s\n' 'local-import-dry-run:rejected' >&2; exit 1;
  }
printf '%s\n' 'STOP: verify rollback, unchanged full snapshot, and zero owned scratch residue'

: "${LOCAL_IMPORT_APPLY_CONFIRMATION:?fresh confirmation after dry-run review}"
preflight_authority
preflight_file "$DECISIONS"
custody_preflight \
  dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" dir "$IMPORT_DIR" \
  dir "$LOCAL_PRIVATE_TMPDIR"
run_to_new_private_file "$LOCAL_APPLY" run_local_child \
  "$NODE_BIN" scripts/apply-operator-benefit-import.mjs "${apply_args[@]}" --apply || {
    status=$?; printf '%s\n' 'local-import-apply:stopped' >&2; exit "$status";
  }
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

### Exact read-only reconciliation after ambiguity

For exits 2/3/6/7 or a signal after dispatch may have begun, preserve the same immutable candidate, review, and import roots and the exact same `REQUEST_KEY`, `BATCH_ID`, namespaces, authority/decision digests, reviewed time/actors, and pinned catalog. Do not mint IDs, rebuild artifacts, reset the database, or retry `--apply`. The approved local-only read-only reconciliation is the production importer itself in `--dry-run` mode with the unchanged `apply_args`:

```bash
preflight_authority
preflight_file "$DECISIONS"
custody_preflight dir "$CANDIDATE_DIR" dir "$REVIEW_DIR" dir "$IMPORT_DIR" dir "$LOCAL_PRIVATE_TMPDIR" \
  absent "$LOCAL_RECONCILE"
set +e
run_to_new_private_file "$LOCAL_RECONCILE" run_local_child \
  "$NODE_BIN" scripts/apply-operator-benefit-import.mjs "${apply_args[@]}" --dry-run
reconcile_status=$?
set -e
reconcile_category="$(classify_reconciliation "$LOCAL_RECONCILE" "$reconcile_status" "$REQUEST_KEY" "$BATCH_ID")"
printf '%s\n' "$reconcile_category"
test "$reconcile_category" = 'reconciliation:verified-existing-state' || exit 1
```

This is not an inference from counts. `buildApplySql(..., mode='dry-run')` invokes the same idempotent apply RPC, accepts only `applied` or `replayed`, runs the full receipt/batch/reviewed-item/publication/source/event bidirectional read-back inside the transaction, and rolls back. `applyOperatorBenefitImport` then compares the complete operator-publication snapshot with its baseline. The importer tests prove dry-run uses `ROLLBACK` and no `COMMIT`, and the integration path exercises apply then replay. Therefore a zero exit with the private result status `replayed` distinguishes the exact verified persisted request-owned state. The public classifier reads that private file and reports only `reconciliation:verified-existing-state`.

Every other result—including dry-run status `applied` (the exact request was not found as persisted), nonzero, malformed/missing private output, catalog or identity drift, custody drift, or cleanup residue—is `reconciliation:still-ambiguous-stop`. Preserve the private result. There is no approved separate read-only reconciliation command and no approved manual SQL/`psql` path. Never retry apply until reconciliation is exact; a still-ambiguous outcome requires a reviewed importer/reconciliation change, not operator improvisation.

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