#!/usr/bin/env bash
# 원본(leo-kling/herdr-director)의 최신 릴리스를 가져와 한국어 계층과 Windows 계층을 다시 연결하고 커밋한다. 푸시는 하지 않는다.
# 원본 파일은 병합하지 않고 통째로 새 버전으로 바꾸므로 충돌이 나지 않는다. 한국어판 파일은 원본에 없는 경로에만 있다.
# .github는 건드리지 않는다. GitHub Actions의 기본 토큰은 워크플로 파일을 푸시할 수 없다.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
upstream=${KO_UPSTREAM:-https://github.com/leo-kling/herdr-director.git}
[[ -z $(git status --porcelain) ]] || { echo "커밋하지 않은 변경이 있어 멈췄습니다." >&2; exit 1; }

tag=$(git ls-remote --tags --refs "$upstream" 'v*' | sed 's|.*refs/tags/||' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)
[[ -n $tag ]] || { echo "원본 릴리스를 찾지 못했습니다." >&2; exit 1; }
old=$(cat ko/UPSTREAM)
git fetch -q --no-tags "$upstream" "+refs/tags/$tag:refs/upstream/$tag"
new=$(git rev-parse "refs/upstream/$tag^{commit}")
[[ $new != "$old" ]] || { echo "이미 최신입니다: $tag"; exit 0; }
git merge-base --is-ancestor "$old" "$new" || { echo "원본 이력이 바뀌었습니다. $old와 $new를 직접 확인하십시오." >&2; exit 1; }

trap 'echo "반영하지 못했습니다. 작업 폴더를 되돌리려면 git reset --hard HEAD를 실행하십시오." >&2' ERR
keep=':(exclude).github'
git diff --name-only --no-renames --diff-filter=D -z "$old" "$new" -- . "$keep" |
  git rm -q -f --ignore-unmatch --pathspec-from-file=- --pathspec-file-nul 2>/dev/null || true
git checkout -q "$new" -- . "$keep"
echo "$new" > ko/UPSTREAM
node ko/apply.mjs
node win/apply.mjs
node --test ko/ko.test.mjs win/win.test.mjs
missing=$(git diff "$old" "$new" -- 'mods/director/*.js' | node ko/missing.mjs)

git add -A
git commit -q -m "ko: $tag 반영" -m "원본 커밋: $new"
git tag -f "$tag" >/dev/null
echo "$tag 반영을 마쳤습니다. 올리려면: git push --atomic origin HEAD:ko refs/tags/$tag"
if [[ -n $missing ]]; then printf '\n사전에 없는 새 문구(영어로 표시됨):\n%s\n' "$missing"; fi
