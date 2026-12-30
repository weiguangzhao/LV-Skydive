#!/usr/bin/env bash
# Build pinned SDK releases without checking out another repository.
set -euo pipefail
cd "$(dirname "$0")"
unset PYTHONPATH PYTHONHOME
export PYTHONNOUSERSITE=1 PYTHONDONTWRITEBYTECODE=1
export TMPDIR="$PWD/build/tmp" XDG_CACHE_HOME="$PWD/.cache"
mkdir -p "$TMPDIR" "$XDG_CACHE_HOME"
venv="$PWD/.venv"
if [[ -e "$venv" ]]; then
    echo "已有 .venv，请先备份或在全新目录构建。" >&2
    exit 1
fi
ref=b999fd036f83060475b5758384860224060fe0c7
libdir=$(/usr/bin/python3 -c 'import os,yaml; print(os.path.abspath(os.path.expanduser(yaml.safe_load(open("config.yaml"))["sdk"]["libfranka_prefix"])))')
export LD_LIBRARY_PATH=$(/usr/bin/python3 -c 'import os,yaml; print(":".join(os.path.abspath(os.path.expanduser(p)) for p in yaml.safe_load(open("config.yaml"))["sdk"]["libraries"]))')
work=$(mktemp -d "$PWD/build/sdk.XXXXXXXX")
echo "Build directory: $work"
mkdir "$work/franky" "$work/ruckig"
download_source() {
    local repo=$1 commit=$2 sha256=$3 dest=$4
    local archive="$work/$dest.tar.gz"
    curl -fsSL --retry 3 "https://codeload.github.com/$repo/tar.gz/$commit" -o "$archive"
    printf '%s  %s\n' "$sha256" "$archive" | sha256sum -c -
    tar -xzf "$archive" --strip-components=1 -C "$work/$dest"
}
download_source TimSchneider42/franky "$ref" \
    f54e7dc01b00943557b2ab729b18ad8d75209f69989fbab5e430b2ba3c38efd7 franky
ruckig=cb99a04ce488f83701aaee6efd9c9f0d36a3d43b
if [[ -z ${RUCKIG_REPO:-} ]]; then
    download_source pantor/ruckig "$ruckig" \
        aefbfbf040fc90a03321e399f9304de50f8af12f79cd9b814f4468f1c2021191 ruckig
else
    git -C "$RUCKIG_REPO" archive "$ruckig" | tar -x -C "$work/ruckig"
fi

/usr/bin/python3 -m venv --system-site-packages "$venv"
export PATH="$venv/bin:$PATH"
python -m pip install --upgrade pip==25.3
python -m pip install -r requirements.lock
export CMAKE_BUILD_PARALLEL_LEVEL=${CMAKE_BUILD_PARALLEL_LEVEL:-8}
cmake -S "$work/ruckig" -B "$work/ruckig-build" -GNinja \
    -DCMAKE_INSTALL_PREFIX="$venv" -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_EXAMPLES=OFF -DBUILD_TESTS=OFF -DBUILD_PYTHON_MODULE=OFF -DBUILD_CLOUD_CLIENT=OFF
cmake --build "$work/ruckig-build"
cmake --install "$work/ruckig-build"
export CMAKE_PREFIX_PATH="$venv:$libdir:$(python -m pybind11 --cmakedir)"
python -m pip install --no-build-isolation --no-deps --force-reinstall -v "$work/franky" \
    --config-settings=build-dir="$work/franky-build" \
    --config-settings=cmake.define.BUILD_PYTHON_STUBS=OFF \
    --config-settings=cmake.define.CMAKE_INTERPROCEDURAL_OPTIMIZATION=OFF
python -c 'import franky, yaml, numpy, PySide6.QtWidgets; print(franky.__file__)'
printf "%s\n" "$ref" > "$venv/franky.commit"
