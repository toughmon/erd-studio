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

echo "ERD Studio 내려받는 중…"
curl -fL --progress-bar "$URL" -o "$work/erd-studio.dmg"

hdiutil attach "$work/erd-studio.dmg" -nobrowse -readonly -quiet -mountpoint "$mount"
if [ ! -d "$mount/$APP" ]; then
  echo "내려받은 파일에 $APP 이(가) 없습니다" >&2
  exit 1
fi

# 실행 중이면 먼저 닫는다 (저장하지 않은 내용이 있으면 앱이 물어본다)
if pgrep -f "$DEST/Contents/MacOS/" >/dev/null; then
  echo "실행 중인 ERD Studio를 닫는 중…"
  osascript -e 'quit app "ERD Studio"' || true
  for _ in $(seq 1 30); do
    pgrep -f "$DEST/Contents/MacOS/" >/dev/null || break
    sleep 1
  done
  if pgrep -f "$DEST/Contents/MacOS/" >/dev/null; then
    echo "ERD Studio가 아직 실행 중입니다. 앱을 닫고 다시 실행하세요" >&2
    exit 1
  fi
fi

rm -rf "$DEST"
ditto "$mount/$APP" "$DEST"
echo "설치했습니다: $DEST"
open "$DEST"
