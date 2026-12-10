#!/bin/sh
# Fix ownership of the mounted data directory, then drop privileges.
set -e

DATA_DIR="${DATA_DIR:-/app/data}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R atlas:atlas "$DATA_DIR"
  exec su-exec atlas:atlas "$@"
fi

exec "$@"
