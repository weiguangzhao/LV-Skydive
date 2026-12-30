#!/usr/bin/env bash
# Install the station dependencies without connecting to the robots.
set -euo pipefail
cd "$(dirname "$0")"
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || {
    echo "请在 Ubuntu x86_64 工位上运行此脚本。" >&2
    exit 1
}
unset PYTHONPATH PYTHONHOME
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
py="$PWD/franka_joint_pos_control/.venv/bin/python"
if [[ ! -x "$py" ]]; then
    ./franka_joint_pos_control/setup.sh
fi
# The web service and both device workers use the same Python interpreter.
(
    cd sharpa_joint_pos_control
    "$py" -c 'from control import configuration; from devices import sdk_module; print(sdk_module(configuration()).__file__)'
)
./skydive-gui/setup.sh
./skydive-pi4/setup.sh
echo "依赖已就绪。启动真机工位前请核对设备配置。"
