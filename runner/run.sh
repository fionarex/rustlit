#!/bin/sh
set -e
mkdir -p /tmp/build
cd /tmp/build
printf '%s' "$RUSTLIT_CODE" > main.rs
unset RUSTLIT_CODE
rustc @/usr/local/share/rustlit/rustc-args -o main main.rs
exec ./main
