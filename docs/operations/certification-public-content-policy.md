# Certification public-content policy

## Threat model

The certification finalizer, artifact verifier, publisher preflight, and installed active-service verifier all apply the same production-owned baseline policy. Caller-provided sentinels are additive only. The policy blocks recognizable credential transports, private pipeline evidence markers, local filesystem paths, unsafe control/bidirectional Unicode, and credential-bearing URL query/fragment fields in bounded public certification artifacts. It does not claim to detect arbitrary secrets or high-entropy values without a recognizable transport or marker.

## Public string and byte inventory

| Surface | String-bearing fields / bytes | Contract class |
| --- | --- | --- |
| Candidate descriptor, including installed `verification/candidate-v1.json` | service/version/time, four source IDs, decision-set digest, manifest/receipt paths and digests, complete file paths/digests | Exact strict schema; source IDs and operational paths are externally bound; file paths are certification allowlisted |
| `manifest.json` | scope text, coverage/exclusions, source IDs, schema IDs, file/page paths, record IDs, hashes, generator labels | Strict schema; service/source/schema/path labels are structural; scope/coverage/exclusions are bounded natural language |
| `verification/receipt.json` | service/version/time, verifier label, manifest hash | Strict schema; verifier label is bounded text; remaining strings are exact IDs/timestamps/digests |
| `verification/certification.json` | exact source IDs, exact six input labels, public file paths, hashes | Strict schema with no unknown keys; no `decisionPath` or private receipt content; four individual decision hashes are externally bound |
| `schemas/certification-v1.schema.json` | complete checked schema bytes, including `$id`, titles, property names, enums, comments | Exact checked-in bytes and certification schema filename |
| `search-index.json` | IDs, shard routes, labels, search tokens | Strict envelope; routes/IDs structural; labels/tokens bounded natural language |
| `shards/*.json` | complete certification records, source refs, names/grades/job fields, official URLs | Strict certification record schema; source/stage/state/unit IDs structural; names are bounded natural language; URLs are HTTPS plus leak-policy checks |
| `pages/*.html` | complete static HTML bytes, visible text, links, attributes, embedded serialized values | Hash-bound static bytes plus recursive byte policy |
| `active.json` | immutable manifest URLs, service/version IDs, hashes | Strict pointer schema with exact derived URLs; it references policy-verified installed versions |

Allowed certification candidate filenames are the exact operational/schema/index/projection names plus bounded shard filenames and either bounded flat test pages or `pages/certifications/<record-id>/index.html`. Unknown candidate file classes are rejected.

## Baseline grammar

The recursive scanner checks object keys, string values, filenames, and every UTF-8 public file byte surface. It rejects:

- separator-normalized credential names or assignments for API/service/access/secret keys, AWS access variables, authorization, bearer credentials, passwords, tokens/refresh tokens, client secrets, private keys, and credentials;
- PEM private-key block markers;
- POSIX home/system/temp paths, Windows drive/UNC paths, home-relative paths, and `file:///` URLs;
- custody, raw response/source capture, `decisionPath`, source-decision-set, and private evidence/receipt markers as pipeline tokens rather than arbitrary substrings;
- credential/signature query or fragment parameter names, URL userinfo, and AWS signed-query fields;
- unsafe C0/DEL controls, bidi overrides/isolates, BOM, and non-UTF-8 bytes.

Benign Korean/product text, SHA-256 values, official source IDs, synthetic fixture labels, harmless longer words containing substrings such as `tokenization`, and ordinary Q-Net query parameters remain accepted.

## Bounds and ingress

Inventory limits remain 10,000 files, 32 MiB per file, and 256 MiB aggregate. JSON structures remain bounded by existing schemas/canonicalization limits; the policy uses an iterative one-million-value graph walk. Publisher preflight sums file sizes before reading/materializing its independent file map. Failures continue to use the existing sanitized CLI errors.
