#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
unset PYTHONPATH PYTHONHOME
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
py=../franka_joint_pos_control/.venv/bin/python
export LD_LIBRARY_PATH="$(cd ../franka_joint_pos_control && .venv/bin/python -c 'import os,yaml; print(":".join(os.path.abspath(os.path.expanduser(p)) for p in yaml.safe_load(open("config.yaml"))["sdk"]["libraries"]))')"
mkdir -p .web
if [[ ${1:-} == --test ]]; then exec "$py" -m unittest -v; fi
exec "$py" -u server.py "$@"
