#!/usr/bin/env bash
# 打包 data/ 目录（知识库 + 会话 + 模型配置）。
#   ./scripts/backup.sh                 -> backups/atlas-YYYYmmdd-HHMMSS.tar.gz
#   ./scripts/backup.sh /path/out.tgz   -> 指定输出文件
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$ROOT/data}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${1:-$ROOT/backups/atlas-$STAMP.tar.gz}"

if [ ! -d "$DATA_DIR" ]; then
  echo "data directory not found: $DATA_DIR" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUT")"
tar -czf "$OUT" -C "$DATA_DIR" .
echo "backup -> $OUT"
echo "restore: tar -xzf $OUT -C /path/to/atlas/data"
