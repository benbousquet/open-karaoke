#!/bin/bash
# Takes the README's screenshots and demo clip again, into docs/media.
#
#   scripts/readme-media/run.sh
#
# It builds the app, makes a small library of traditional songs (synthesised,
# so nothing here belongs to anyone else), starts a copy of the app on that
# library with an empty settings folder, clicks through every page, and
# converts what it captured. Your own songs, scores and settings are not
# touched, and the real microphone is never opened. A window appears for
# about three minutes; it is silent. Needs `uv`, and the Python libraries
# already installed (`cd pipeline && uv sync`).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HERE=$ROOT/scripts/readme-media
WORK=${TMPDIR:-/tmp}/song-star-readme-media
ELECTRON=$ROOT/node_modules/.bin/electron

rm -rf "$WORK"
mkdir -p "$WORK/app" "$WORK/covers"
cp "$HERE"/app/* "$WORK/app/"
# The app looks for the phone remote's page beside itself. The song processor
# is left out on purpose: without it there are no YouTube suggestions, and so
# no one else's thumbnails in the pictures.
ln -s "$ROOT/resources" "$WORK/app/resources"

echo "Building the app…"
(cd "$ROOT" && bunx electron-vite build > /dev/null)

echo "Making the demo songs…"
FFMPEG=$(cd "$ROOT/pipeline" && uv run python -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())")
python3 "$HERE/make_covers.py" "$WORK/covers"
for svg in "$WORK"/covers/*.svg; do
  "$ELECTRON" "$HERE/render-svg" "$svg" "${svg%.svg}.png" 600 > /dev/null 2>&1
  "$FFMPEG" -hide_banner -loglevel error -y -i "${svg%.svg}.png" -q:v 3 "${svg%.svg}.jpg"
done
(cd "$ROOT/pipeline" && uv run python "$HERE/make_library.py" "$WORK/library" "$FFMPEG" "$WORK/covers")
python3 "$HERE/seed.py" "$WORK/profile"

echo "Starting the app…"
SONG_STAR_ROOT=$ROOT UTABAKO_LIBRARY=$WORK/library "$ELECTRON" "$WORK/app" \
  --user-data-dir="$WORK/profile" --remote-debugging-port=9341 > "$WORK/app.log" 2>&1 &
APP=$!
trap 'kill $APP 2> /dev/null || true' EXIT
sleep 6

echo "Taking the pictures…"
node "$HERE/capture.mjs" "$WORK/shots" "$WORK/library"

echo "Converting…"
node "$HERE/make-media.mjs" "$WORK/shots" "$FFMPEG" "$ROOT/docs/media"
echo "Done: $ROOT/docs/media"
