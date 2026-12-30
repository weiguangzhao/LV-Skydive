#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
unset PYTHONPATH PYTHONHOME
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
PY=.venv/bin/python
libs=$("$PY" -c 'import os,yaml; print(":".join(os.path.abspath(os.path.expanduser(p)) for p in yaml.safe_load(open("config.yaml"))["sdk"]["libraries"]))')
export LD_LIBRARY_PATH="$libs"
if [[ "$#" == 1 && "$1" == --loopback-test ]]; then exec "$PY" test_loopback.py; fi
exec "$PY" main.py "$@"
