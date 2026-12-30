#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
py=../franka_joint_pos_control/.venv/bin/python
"$py" -B -c 'import numpy,yaml,websockets,cv2'
mkdir -p .web build/rs254 build/camera
"$py" -m pip install --no-deps --target build/camera --upgrade pyrealsense2==2.59.2.11152
"$py" -m pip install --no-deps --target build/rs254 --upgrade pyrealsense2==2.54.2.5684
