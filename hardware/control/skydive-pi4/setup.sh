#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p cache tmp
sha=fefacac1fb3d23d33c628c41f40d3ce3be98ca064c271948371805db7b5a0e69
if [[ ! -f model.safetensors ]]; then
    rev=85d14bbed019398a5841af5b1cec54fae1f5ca9e
    curl -fL --retry 3 "https://huggingface.co/yyfz233/Pi4/resolve/$rev/model.safetensors" \
        -o model.safetensors.part
    echo "$sha  model.safetensors.part" | sha256sum -c -
    mv model.safetensors.part model.safetensors
else
    echo "$sha  model.safetensors" | sha256sum -c -
fi
if [[ ! -x .venv/bin/python ]]; then
    python3.11 -m venv .venv
fi
.venv/bin/python -m pip install -r requirements.txt
./hand-v1/run.sh --verify
