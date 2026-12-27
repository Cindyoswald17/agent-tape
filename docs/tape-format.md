# Tape format v1

UTF-8 JSONL, `.tape.jsonl`, one record per line, terminal newline required:

1. Header: `{"type":"header","version":1,"snapshotId":null}`. Optional snapshot binding is a string instead of null. No cloud calls or snapshot restoration.
2. Zero or more call records with contiguous zero-based `seq`, `kind`, exact `name`, `input`, `inputHash`, `structuralHash`, and `outcome`.
3. Result: `{"type":"result","failure":null}` or a failure descriptor.
4. Seal: `{"type":"seal","algorithm":"sha256","digest":"…"}` over the exact preceding UTF-8 bytes, including their newlines.

Kinds: `llm`, `tool`, `mcp`, `shell`, `fs`, `git`. Outcomes are `{ ok: true, value: JSON }` or `{ ok: false, error: { name, message, failure } }`. New error envelopes may also include builtinType (one of Error, TypeError, RangeError, ReferenceError, SyntaxError, URIError, EvalError) and properties (a plain JSON object of safe enumerable error fields). The public error name may differ from its failure class. Legacy envelopes without these fields remain valid and retain their original generic Error replay. Reserved prototype/name/message/stack/cause fields are forbidden in properties. Failure descriptors contain `errorClass`, `span`, `routeSuffix`, nullable `assertionId` and `signature`. Signature is SHA-256 over canonical JSON of the first four fields. Input hash is SHA-256 over canonical input; structural hash includes kind/name and the normalized input documented in README.

Canonical serialization sorts object keys, preserves arrays, and rejects undefined, nonfinite numbers, negative zero, cycles, sparse arrays and non-JSON objects. Hashes do not replace stored inputs. Parsing verifies seal, schema, call order, input hashes and failure signatures. TraceDiff reports the first changed header, boundary kind/name/input/outcome, missing call or final result.

The sealed tape is a complete-run artifact. In-memory `record()` buffers calls with no journal; a killed process has no guaranteed tape. Published v0.3.0 SDK `recordFile()` separately journals completed calls to `.tape.jsonl.journal` before final publication. Recovery preserves complete journal records, discards only an unterminated final line, and always writes `incomplete: true` in the recovered header, even if a result record was present. Recovery is inspection-only and cannot certify fixes or resume effects. Writes sync a mode-0600 temporary file, then atomically publish through an exclusive hard link, refusing existing files and symlinks. Destination filesystems must support hard links. Process death can leave an orphan .agenttape-\*.tmp file; it is never treated as a completed tape. Directory metadata durability across power loss is filesystem-dependent. In-memory readers default to 64 MiB; streaming operations default to 512 MiB with a 64 MiB line cap. Calls are limited to 100000 and JSON nesting to 100. File-backed replay bounds memory by the largest record and user-retained data; compact run summaries are not complete tapes. Readers reject invalid UTF-8, non-files, excessive size and invalid schemas. Read only trusted local files. Format version changes require explicit compatibility handling.

A seal detects accidental changes. It is not a keyed authenticator, digital signature, attestation or proof of trusted capture. Distribute artifacts over a trusted channel. Tapes intentionally omit timestamps by default; boundary timestamps remain part of strict inputs when supplied by the integration.

## v0.2.0 additions

See the [storage and inspection compatibility guide](upgrade-0.2.md) for APIs and commands, legacy compatibility, streaming limits, redaction restrictions and remaining design work.

The published CLI remains materialized. See [the source follow-up](upgrade-0.3.md) for opt-in file-backed CLI support and [security](../SECURITY.md) for platform-dependent symlink checks and trusted-directory requirements.
