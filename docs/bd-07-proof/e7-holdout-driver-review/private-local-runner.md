# E7 private local runner (draft review; no live authorization)

The repository is public. Do **not** upload the user E6 trace, raw provider
response bodies, endpoint URLs, credentials, consent or local result directory
to a public repository, public GitHub Actions artifact, or chat. This alternative
uses the user's own Linux computer, temporary private source directory and
durable local state. No new paid service or GitHub workflow registration is
needed. The same immutable 10 holdouts and 100-call maximum apply. This is source
review only, with no owner live approval implied; no merge of #83 or #112.

The local mode is distinct from GitHub Actions; it does not fake its environment.
The ordinary guarded manual-workflow mode remains unchanged. The local CLI
defaults to help/refusal, and is never activated by a push. Verification requires
the exact reviewed clean checkout, the exact E4 ZIP, verified archive extraction
and verbatim E6 JSONL bytes. The local consent binds source SHA, plan, both raw
source SHA-256s, free-only attestation, one attempt, the caps, private retention,
and no classification or trading. Only a terminal owner confirmation can create
the private consent file through the CLI. Capture requires its exact SHA-256
and the same verified source; credentials are read only after consent and
preflight. The exclusive fsync'ed lock prevents any second attempt on this
machine/account/version even if a network request fails. Never delete or reset
the lock to retry. Stop at any missing, mismatched, denied or oversized input.

## Before any work

Obtain the exact owner-reviewed **local-runner revision** of PR #112 after
review, and the original evidence files. From the authorized Library workspace,
copy the E4 ZIP and E6 original JSONL to the user's own device by a private
transfer. No reserialization, recompression, remote file links or public upload.
E4 ZIP: 38,479,287 bytes, SHA-256
`a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580`.
E6 JSONL: 83,945,632 bytes, SHA-256
`b7fd124871f54ab02bb8774b7e53c7bd007e257433d8123a592e6e902af4eb7c`.
The plan SHA is
`55abd271fe8347f3d8b0010a9546bdf604d04bd4f52f6dde157e02e468eacbf5`.

Use a separate, clean clone of the public repository. Use Node 22 as pinned in
`.nvmrc` and Python 3. The offline modules use Node built-ins; no provider API
is needed for verification. Do not use a dirty existing checkout.

```bash
# No live capture here. Replace this placeholder with the reviewed exact SHA
# ONLY after it is provided by the reviewer; never substitute a moving branch.
REVIEWED_SHA='<reviewed exact local-runner SHA>'
git clone --no-checkout https://github.com/ibis01/weaver.git "$HOME/eritrace-e7-review"
cd "$HOME/eritrace-e7-review"
git fetch origin research/e7-ten-holdout-driver-review
git checkout --detach "$REVIEWED_SHA"
git status --porcelain=v1 --untracked-files=no
node --version
python3 --version

# Store the two exact input files outside Git's working tree.
umask 077
SOURCE_DIR="$HOME/.local/share/eritrace-e7-private-source"
mkdir -m 700 "$SOURCE_DIR"
# Put the authorized copies into these exact names:
#   $SOURCE_DIR/e4.zip
#   $SOURCE_DIR/e6-original.jsonl
chmod 600 "$SOURCE_DIR/e4.zip" "$SOURCE_DIR/e6-original.jsonl"
sha256sum "$SOURCE_DIR/e4.zip" "$SOURCE_DIR/e6-original.jsonl"
# Verify hash and size before extracting; existing destination must not exist.
python3 scripts/bd-07-proof/e5h-archive-gate-v1.py extract \
  "$SOURCE_DIR/e4.zip" "$SOURCE_DIR/e4-extracted"
node scripts/bd-07-proof/buyer-holdout-e7-local-v1.js \
  --verify "$SOURCE_DIR" "$REVIEWED_SHA"
```

Verification is offline and may take several minutes. Expected exact source
prerequisite: 1,756 archived E4 frames, 259 eligible structural universe, 10
independent receipt/header anchors, 104,533 E6 rows and 10 trace roots.
Any failure stops the procedure without a call. This step may be prepared now;
the consent and capture steps below remain **not authorized until owner approval**.

## Only after the separate explicit one-run approval

Use a private interactive terminal, not a recorded session. Disable shell
tracing before any provider values enter the process. The user must directly
confirm the plan, adequate unused free quota, disabled paid overages or billing
for both providers, and local private raw retention. Then run consent creation:
it writes an owner-private, mode 0600 consent file after the user types the exact
phrase. It prints only the consent digest, not credentials. Do not run this on
behalf of the owner.

```bash
set +x
unset NODE_OPTIONS
node scripts/bd-07-proof/buyer-holdout-e7-local-v1.js \
  --consent "$SOURCE_DIR" "$REVIEWED_SHA"
# Read the printed consentSha256; set only that public digest here.
CONSENT_SHA='<printed consent SHA-256>'
```

GitHub Actions secrets cannot be read back in plaintext. If your endpoints are
saved only as GitHub secrets, retrieve or create them through your own Infura
and Alchemy dashboards (or your existing private credential store). Do not
paste keys into AI chat, source files, shell commands, or history, and do not
rotate a key without understanding any existing service dependencies. Confirm
the providers' actual free-only settings before proceeding.

The following hidden shell prompts keep the values out of command history and
stdout. Enter the complete HTTPS endpoint URLs only at the prompts; the
allowlisted hosts are `mainnet.infura.io` and `eth-mainnet.g.alchemy.com`.
Do not use a shared terminal or leave keys exported, and disable screen recording.
Environment variables are available to the process and same-account local
administrators, not a community/public service. No keys are retained by the tool.

```bash
# Only after explicit confirmation of both free-tier budgets and one run.
# The subshell keeps credentials out of the parent shell, even on interruption.
(
  set +x
  unset NODE_OPTIONS BD07_PRIMARY_RPC_URL BD07_ALCHEMY_RPC_URL
  trap 'unset BD07_PRIMARY_RPC_URL BD07_ALCHEMY_RPC_URL' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  read -r -s -p 'Infura HTTPS endpoint URL: ' BD07_PRIMARY_RPC_URL || exit 1
  printf '\n'
  read -r -s -p 'Alchemy HTTPS endpoint URL: ' BD07_ALCHEMY_RPC_URL || exit 1
  printf '\n'
  export BD07_PRIMARY_RPC_URL BD07_ALCHEMY_RPC_URL
  node scripts/bd-07-proof/buyer-holdout-e7-local-v1.js \
    --capture "$SOURCE_DIR" "$REVIEWED_SHA" "$CONSENT_SHA"
)
```

Capture repeats all prerequisites, rechecks exact clean revision and consent
bytes, validates both endpoint syntaxes, then reserves **one durable attempt**
using an exclusive private lock. An interrupted, failed, blocked or completed
attempt is still consumed. The 100 logical/HTTP request cap, 50 per endpoint,
4,000 Infura credits and 1,180 Alchemy billing/throughput CU estimates, 512 KiB
per body, 50 MiB complete-response ceiling, 30 seconds/request, 55 minutes
total, 1.5/2-second pacing, no retry/fallback/substitution are unchanged.
Actual provider billing is independently unverified; never approve if paid
overages are possible. Keep the laptop awake, on power and internet; the
whole run must not be retried if interrupted.

## Private results and review

The durable local state directory is
`$HOME/.local/state/eritrace/bd07-e7-v1` (mode 0700).
Its `consent-v1.json` and `dispatch-v1.lock.json` are mode 0600. The
`results/` directory contains mode 0600 sanitized journal/result and the
private raw response frame subdirectory. Complete raw frame sizes/hashes,
exact request ordering and chained manifests are independently re-read before
the result can report network complete. Partial/oversize capture is not sealed
as complete. Failure is retained, not a negative label. Do not send raw bytes,
the source inputs, consent or lock to public GitHub. If only the sanitized
`results/capability-result.json` and `results/attempt-journal.jsonl` are requested
for review, first review them locally for intended audience, then share them
through the owner's private approved file channel; retain original private raw
frames for independent audit on that device. No account owner or economic
buyer acceptance, population, training, outcome or predictive claim occurs
automatically.

This runbook does not authorize executing a live request or registration on
main. The draft stacked PR targets #83 and receives no hosted main-only CI.
