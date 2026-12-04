#!/bin/bash
# ERD Studio 최신 버전을 내려받아 /Applications에 설치한다.
#   curl -fsSL https://raw.githubusercontent.com/toughmon/red-studio/main/scripts/install-mac.sh | bash
#
# curl로 받은 파일에는 macOS의 "인터넷에서 받은 파일" 표시가 붙지 않아,
# Apple 공증이 없는 앱이어도 "열지 않음" 경고 없이 열린다.
# 이미 설치돼 있으면 새 버전으로 바꾼다 (만든 ERD 파일은 건드리지 않는다).
set -euo pipefail

URL="https://github.com/toughmon/red-studio/releases/download/latest/ERD-Studio-mac.dmg"
APP="ERD Studio.app"
DEST="/Applications/$APP"

work=$(mktemp -d)
mount="$work/mnt"
cleanup() {
  hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

# 실패는 눈에 띄게 알린다 (조용히 끝나면 예전 앱을 새 버전으로 착각한다)
fail() {
  echo "" >&2
  echo "==================================================" >&2
  echo " 설치하지 못했습니다: $1" >&2
  echo " 지금 쓰는 ERD Studio는 예전 버전 그대로입니다." >&2
  echo "==================================================" >&2
  exit 1
}
version_of() {
  /usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$1/Contents/Info.plist" 2>/dev/null || echo "?"
}

echo "ERD Studio 내려받는 중…"
curl -fL --progress-bar "$URL" -o "$work/erd-studio.dmg" || fail "내려받기 실패"

hdiutil attach "$work/erd-studio.dmg" -nobrowse -readonly -quiet -mountpoint "$mount" ||
  fail "내려받은 파일을 열 수 없습니다"
[ -d "$mount/$APP" ] || fail "내려받은 파일에 $APP 이(가) 없습니다"

new_version=$(version_of "$mount/$APP")
old_version=""
[ -d "$DEST" ] && old_version=$(version_of "$DEST")
if [ -n "$old_version" ]; then
  echo "설치된 버전: $old_version → 새 버전: $new_version"
else
  echo "새 버전: $new_version"
fi

# 실행 중이면 먼저 닫는다 (저장하지 않은 내용이 있으면 앱이 물어본다)
if pgrep -f "$DEST/Contents/MacOS/" >/dev/null; then
  echo "실행 중인 ERD Studio를 닫는 중…"
  osascript -e 'quit app "ERD Studio"' || true
  # 저장하지 않은 문서가 있으면 앱이 확인 창을 띄우므로 넉넉히 기다린다
  for i in $(seq 1 120); do
    pgrep -f "$DEST/Contents/MacOS/" >/dev/null || break
    [ "$i" -eq 5 ] && echo "ERD Studio에 저장 확인 창이 떠 있으면 답해 주세요 (2분까지 기다립니다)…"
    sleep 1
  done
  pgrep -f "$DEST/Contents/MacOS/" >/dev/null &&
    fail "ERD Studio가 아직 실행 중입니다. 앱을 닫은 뒤 설치 명령을 다시 실행하세요"
fi

rm -rf "$DEST"
ditto "$mount/$APP" "$DEST" || fail "복사하지 못했습니다"
installed=$(version_of "$DEST")
[ "$installed" = "$new_version" ] || fail "설치 뒤 버전이 다릅니다 ($installed, 기대 $new_version)"
echo ""
echo "설치했습니다: ERD Studio $installed"
echo "앱 아래 상태 표시줄 오른쪽에서 버전을 확인할 수 있습니다."
open "$DEST"
