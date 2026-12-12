#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <git-revision>" >&2
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"
rev=$(git rev-parse --verify --end-of-options "$1^{commit}")
tmp=$(mktemp -d docs/diagrams/.refresh.XXXXXX)
trap 'rm -rf "$tmp"' EXIT HUP INT TERM

"${PROJECTIONS_BIN:-projections}" show "$rev" -p ci-jobs --definition-revision working-tree --theme dark --png "$tmp/ci-jobs-dark.png"
mv "$tmp/ci-jobs-dark.png" "docs/diagrams/ci-jobs-dark.png"
printf 'Rendered %s at %s\n' 'ci-jobs' "$rev"
