#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
unset PYTHONPATH PYTHONHOME
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
test ! -e .venv || { echo "已有 .venv，请在空环境中安装"; exit 1; }
/usr/bin/python3 -m venv --system-site-packages .venv
.venv/bin/python -m pip install PySide6-Essentials==6.8.3 PyYAML
.venv/bin/python -c 'import PySide6.QtWidgets; from control import configuration; from devices import sdk_module; print(sdk_module(configuration()).__file__)'
