#!/usr/bin/env bash
# Preserve the live runtime and original freeze records by preparing an
# isolated research checkout. No network calls or collection in this script.
set -euo pipefail
repo="$(git rev-parse --show-toplevel)"
mode="${1:---verify}"
profiler='js/intelligence/smart-money/wallet-profiler.js'
verifier='scripts/aw-nic-verify-v11.js'
price='data/prices/pepe-usd-daily-365d.json'
profiler_commit='d6b80ed2d85359ca9f43bc715d54e70622b8bc17'
verifier_commit='91e002e503b83f23aff5011e4b566a1b8c80a533'
profiler_sha='1c7ed0cb239693e17f119234649706c4fd49e44269e07e6407773f6bdf36de05'
verifier_sha='84bc0953e147169412c7d520bf99b6c6c3cd6f2ee8d8a7d8f95f26d90eef1c8e'
price_sha='ae47b4e74167259b75a6d6e589e30fc608d19e6bc30ae72c168c35dea5c0100c'

case "$mode" in
  --verify)
    [[ $# -le 1 ]] || { echo 'Unexpected arguments' >&2; exit 2; }
    target="$(mktemp -d)"
    trap 'rm -rf -- "$target"' EXIT
    ;;
  --prepare)
    [[ $# -eq 2 && -n "$2" ]] || { echo 'Supply a new absolute directory outside repository' >&2; exit 2; }
    [[ "$2" = /* && ! -e "$2" && ! -L "$2" ]] || { echo 'Target must be a new absolute directory' >&2; exit 2; }
    parent="$(realpath -- "$(dirname -- "$2")")"
    target="$parent/$(basename -- "$2")"
    [[ "$target" != "$repo" && "$target" != "$repo/"* ]] || { echo 'Target must be outside repository' >&2; exit 2; }
    mkdir -- "$target"
    ;;
  *) echo 'Usage: prepare-frozen-research.sh --verify | --prepare NEW_ABSOLUTE_DIRECTORY' >&2; exit 2 ;;
esac

head="$(git -C "$repo" rev-parse HEAD)"
# Archive the exact committed tree, not uncommitted changes. Missing
# historical objects fail closed; do not fetch or re-anchor automatically.
git -C "$repo" archive "$head" | tar -x -C "$target"
extract() {
  local commit="$1" file="$2" digest="$3" tmp
  [[ -f "$target/$file" && ! -L "$target/$file" ]] || { echo "Unsafe target: $file" >&2; exit 2; }
  tmp="$(mktemp "$target/$file.frozen.XXXXXX")"
  git -C "$repo" show "$commit:$file" > "$tmp"
  printf '%s  %s\n' "$digest" "$tmp" | sha256sum --check --status -
  mv -- "$tmp" "$target/$file"
}
extract "$profiler_commit" "$profiler" "$profiler_sha"
(
  cd "$target"
  # The original freeze record remains authoritative, unedited.
  sha256sum --strict -c data/prospective/freeze-hashes.txt
)
printf 'source_commit=%s\nprofiler_commit=%s\nprofiler_sha256=%s\n' "$head" "$profiler_commit" "$profiler_sha"
if [[ "$mode" = '--verify' ]]; then
  # Only the retrospective verifier uses the old price series. Never
  # substitute it for the rolling prospective price feed in --prepare.
  extract "$verifier_commit" "$verifier" "$verifier_sha"
  extract "$verifier_commit" "$price" "$price_sha"
  (cd "$target" && node scripts/aw-nic-verify-v12.js)
else
  printf 'Prepared isolated checkout: %s\n' "$target"
  echo 'No collection or scoring was run. Rolling price input remains unchanged.'
fi
