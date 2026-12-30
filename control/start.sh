#!/usr/bin/env bash
# Start the real FR3 / Wave station. The Mac gateway connects separately.
set -euo pipefail
cd "$(dirname "$0")"
echo "启动真机工位。连接 Franky 会设置碰撞阈值，请确认现场已准备好。"
exec ./skydive-gui/run.sh --mode real
