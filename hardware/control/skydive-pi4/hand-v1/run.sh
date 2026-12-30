#!/bin/bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
mkdir -p cache tmp
export XDG_CACHE_HOME="$PWD/cache" TRITON_CACHE_DIR="$PWD/cache/triton" CUDA_CACHE_PATH="$PWD/cache/cuda" TMPDIR="$PWD/tmp"
export HF_HOME="$PWD/cache/hf" HF_HUB_OFFLINE=1 PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
export FLEX_GEMM_USE_AUTOTUNE_CACHE=0 FLEX_GEMM_AUTOSAVE_AUTOTUNE_CACHE=0 FLEX_GEMM_AUTOTUNE_MODE=never
export FLEX_GEMM_AUTOTUNE_CACHE_PATH="$PWD/cache/autotune.json"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 MKL_NUM_THREADS=2
unset PYTHONPATH PYTHONHOME
# Only the Pi4 process uses the matching userspace libraries until the host driver changes.
if [[ -d vendor/driver-580.178.04/usr/lib/x86_64-linux-gnu ]] && grep -qF '580.178.04' /proc/driver/nvidia/version; then
    lib="$PWD/vendor/driver-580.178.04/usr/lib/x86_64-linux-gnu"
    export LD_LIBRARY_PATH="$lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" TRITON_LIBCUDA_PATH="$lib"
fi
exec nice -n 10 .venv/bin/python -IBu hand-v1/worker.py "$@"
