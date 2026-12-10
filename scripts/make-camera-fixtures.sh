#!/usr/bin/env bash
# Builds fake-webcam .y4m clips from the generated (synthetic) hand photos for the
# model-in-the-loop e2e test. Requires ffmpeg. Output goes to .cache/media (gitignored).
set -euo pipefail
cd "$(dirname "$0")/.."
M=tests/fixtures/media
O=.cache/media
mkdir -p "$O"
# 1) two pinching hands for 2.5 s, then an empty wall for 1.5 s (hands lost -> draft must cancel)
ffmpeg -loglevel error -y \
  -loop 1 -t 2.5 -i "$M/hands_pinch.jpg" \
  -f lavfi -t 1.5 -i "color=c=0xc4c4c4:s=640x480:r=30" \
  -filter_complex "[0]scale=640:480,setsar=1,fps=30[a];[1]setsar=1[b];[a][b]concat=n=2:v=1[v]" \
  -map "[v]" -pix_fmt yuv420p "$O/pinch.y4m"
# 2) a pointing hand sweeping right->left across the frame and back (strums the sample harp)
ffmpeg -loglevel error -y \
  -f lavfi -t 4 -i "color=c=0xc4c4c4:s=640x480:r=30" \
  -loop 1 -t 4 -i "$M/hand_point.jpg" \
  -filter_complex "[1]scale=-1:420,crop=320:420:(iw-320)/2:0[h];[0][h]overlay=x='320+300*cos(2*PI*t/2)-160':y=200:shortest=1,format=yuv420p" \
  "$O/sweep.y4m"
ls -la "$O"
