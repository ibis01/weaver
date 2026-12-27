#!/usr/bin/env bash
# A single review candidate. No force push, main write, or timestamped refs.
set -euo pipefail
BRANCH=bot/news-snapshot
REF=refs/heads/$BRANCH
REPO=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}
ALLOWED='^(data/news\.json|js/data/news-snapshot\.js|dist/bundle\.js|dist/bundle\.min\.js|docs/status-ledger\.yml|docs/security/evidence/gitleaks-changeset-scan\.json)$'
open_pr() {
  gh pr list --repo "$REPO" --base main --head "$BRANCH" --state open --json number --jq length
}
create_pr() {
  if ! gh pr create --repo "$REPO" --title 'chore(data): refresh news snapshot' \
      --body 'Validated, source-built snapshot. Review exact-head CI before merging; no automatic merge.' \
      --base main --head "$BRANCH"; then
    echo "::error::News snapshot is retained on $BRANCH; PR creation failed. Check Actions pull-request permissions. No new branch was created for a retry."
    return 1
  fi
}
inspect_pending() {
  local sha=$1 base
  base=$(git merge-base HEAD "$sha")
  if git log --format=%ae "$base..$sha" | grep -vxF 'bot@users.noreply.github.com'; then
    echo "::error::$BRANCH has non-bot commits; refusing to manage it."
    return 1
  fi
  if git diff --name-only "$base" "$sha" | grep -vE "$ALLOWED"; then
    echo "::error::$BRANCH contains unrelated changes; refusing to manage it."
    return 1
  fi
}
case ${1:-} in
  gate)
    : "${GITHUB_OUTPUT:?GITHUB_OUTPUT is required}"
    remote=$(git ls-remote --heads origin "$REF")
    if [ -n "$remote" ]; then
      git fetch --no-tags origin "$REF"
      sha=$(git rev-parse FETCH_HEAD)
      if ! git merge-base --is-ancestor "$sha" HEAD; then
        inspect_pending "$sha"
        # Never replace a review in flight (and never race its CI).
        count=$(open_pr)
        [[ "$count" =~ ^[0-9]+$ ]] || exit 1
        if [ "$count" = 0 ]; then
          closed=$(gh pr list --repo "$REPO" --base main --head "$BRANCH" --state closed --json headRefOid,mergedAt --jq "[.[] | select(.headRefOid == \"$sha\" and .mergedAt == null)] | length")
          [[ "$closed" =~ ^[0-9]+$ ]] || exit 1
          if [ "$closed" = 0 ]; then
            create_pr
          else
            echo "::warning::Owner closed the pending snapshot; it will not be reopened automatically."
          fi
        fi
        echo "refresh=false" >> "$GITHUB_OUTPUT"
        echo "Existing rolling snapshot awaits review."
        exit 0
      fi
    fi
    echo "refresh=true" >> "$GITHUB_OUTPUT"
    ;;
  publish)
    if git diff --name-only HEAD | grep -vE "$ALLOWED"; then
      echo "::error::Refusing to publish unrelated changes."
      exit 1
    fi
    git add data/news.json js/data/news-snapshot.js dist/bundle.js dist/bundle.min.js \
      docs/status-ledger.yml docs/security/evidence/gitleaks-changeset-scan.json
    if git diff --cached --quiet; then echo 'No changes to publish.'; exit 0; fi
    git -c user.name=weaver-bot -c user.email=bot@users.noreply.github.com commit -m 'chore(data): refresh news snapshot'
    # A non-fast-forward rejection is a real ownership/race conflict. No force.
    git push origin "HEAD:$REF"
    count=$(open_pr)
    [[ "$count" =~ ^[0-9]+$ ]] || exit 1
    if [ "$count" = 0 ]; then create_pr; fi
    ;;
  *) echo 'Usage: news-snapshot-branch.sh gate|publish' >&2; exit 2;;
esac
