# Skydive · Franka FR3 双臂与 Sharpa Wave 双手控制

## 真机部署

本目录单独部署到 Ubuntu 工位。默认位置是 `~/workspace/LV-Skydive/control`，Mac 网关通过 SSH 连接本机回环端口 8765。安装和启动命令见[真机部署说明](../README.md)。

- 系统基线为 Ubuntu x86_64、Python 3.10、libfranka 0.18.2 和 Sharpa Wave SDK 5.0.11。下方列出编译依赖，另需安装 `python3-opencv`、Python 3.11 及其 venv 模块，并准备支持 CUDA 的 NVIDIA 驱动。
- 执行 `./setup.sh` 构建或复用 Franka 虚拟环境，检查双手 SDK，安装 RealSense 依赖并配置[π⁴](skydive-pi4/README.md)。Web 服务直接复用 Franka 环境运行双手控制代码。
- 执行 `./start.sh` 启动[真机 Web 服务](skydive-gui/README.md)。相机和双手触觉随服务启动，点云由 Mac 按需调用。

Ubuntu 桌面还提供两个独立的关节位置面板。两个面板均不使用设备文件锁。连接真机前，请确认没有其他程序或面板实例正在控制同一设备。

## Sharpa Wave 双手控制

[双手面板](sharpa_joint_pos_control/README.md) 通过 Sharpa Wave SDK 读取左右手各 22 个关节的实测角，并在轨道上同时显示实测角和目标角。SDK 路径、设备筛选和超时参数见 [config.yaml](sharpa_joint_pos_control/config.yaml)。

```bash
cd sharpa_joint_pos_control
./setup.sh  # 仅独立桌面面板首次安装时执行
```

- 双手反馈就绪后可直接激活，无需先复位。点击轨道只修改所选关节的目标角。
- 普通运动默认 2 秒未到位时，面板请求断开该手使能。确认后用最新实测角更新该手目标，保持界面激活，可继续操作。
- 左右手可分别复位至全零姿态。复位期间双手暂停输入，完成后需重新激活。复位超时由 `reset_timeout_s` 单独配置。

## Franka FR3 双臂控制

Ubuntu 桌面面板在 [franka_joint_pos_control](franka_joint_pos_control/README.md)。安装脚本使用 [Franky v2.1.0](https://github.com/TimSchneider42/franky/tree/b999fd036f83060475b5758384860224060fe0c7) 的固定源码包。

### 在当前工位运行

```bash
cd franka_joint_pos_control
./run.sh --test
```

启动脚本直接调用本目录的 `.venv/bin/python`，无需手动激活。**真机连接时，即使还未点击激活，原版 Franky 也会调用 `setCollisionBehavior`，将碰撞阈值设为 SDK 构造参数的默认值。** 详见 [Robot 构造函数](https://github.com/TimSchneider42/franky/blob/b999fd036f83060475b5758384860224060fe0c7/src/robot.cpp#L63) 和 [Python 参数](https://github.com/TimSchneider42/franky/blob/b999fd036f83060475b5758384860224060fe0c7/python/bind_robot.cpp#L225)。真机操作及复位限制见 [面板说明](franka_joint_pos_control/README.md)。

### 从源码重建 .venv

以下步骤适用于新检出的仓库。已有环境可直接运行；安装脚本会拒绝覆盖现有的 `.venv`。

#### 1. 准备系统依赖

当前基线为 Ubuntu x86_64、系统 Python 3.10.12、Eigen 3.4.0 和 libfranka 0.18.2。新机器可按需安装基础工具。

```bash
sudo apt install curl python3-opencv build-essential cmake libeigen3-dev \
    python3-dev python3-venv python3-yaml fonts-noto-cjk libxcb-cursor0
```

另需与机器人系统匹配的 libfranka 开发及运行环境，包括头文件、CMake 配置、共享库和相应的 ROS 依赖。脚本不安装或替换系统 libfranka。检查 [config.yaml](franka_joint_pos_control/config.yaml) 中的以下设置。

- `sdk.libfranka_prefix` 是 CMake 查找 libfranka 的安装前缀，当前为 `~/workspace/ros2_ws/install/libfranka`。
- `sdk.libraries` 是构建及运行时动态库搜索路径。改动前缀时同步修改对应的 lib 目录，保留 `.venv/lib` 供 Ruckig 使用。

#### 2. 构建 SDK 和面板环境

从 `control/` 执行以下命令。无需初始化 Git 子模块。

```bash
cd franka_joint_pos_control
./setup.sh
./run.sh --test
```

[setup.sh](franka_joint_pos_control/setup.sh) 的构建流程如下。

1. 下载 Franky 提交 `b999fd036f83060475b5758384860224060fe0c7` 的源码包，验证 SHA-256 后解压至 `build/sdk.*/franky`。
2. 用同样方式下载并校验 Ruckig v0.17.3 的源码，固定提交为 `cb99a04ce488f83701aaee6efd9c9f0d36a3d43b`。已有该提交的本地 Git 仓库可用下方命令代替上面的 `./setup.sh`，省去 Ruckig 下载。
3. 使用 `/usr/bin/python3 -m venv --system-site-packages .venv` 复用系统 PyYAML，安装 pip 25.3 和 [requirements.lock](franka_joint_pos_control/requirements.lock) 中固定的依赖，包括 NumPy 1.26.4、PySide6 Essentials 6.8.3 和 pybind11 3.0.4。需要可访问这些版本的 Python 包源或本地缓存。
4. 用 CMake 和 Ninja 以 Release 模式编译 Ruckig，安装到 `.venv`。通过 `CMAKE_PREFIX_PATH` 提供 Ruckig、libfranka 和 pybind11 的查找路径。在虚拟环境中用 pip 编译和安装原版 Franky，禁用构建隔离、Python 存根生成和跨过程优化。默认并行度为 8，内存较少时可用 `CMAKE_BUILD_PARALLEL_LEVEL=2 ./setup.sh`。
5. 检查 Python 模块加载，再由 `./run.sh --test` 验证离屏 GUI 和 SDK 指令构造。整个构建无需连接机器人。

```bash
# 当前工位可选的本地 Ruckig 源码路径
RUCKIG_REPO=/path/to/ruckig ./setup.sh
```

构建中断时，先在面板目录检查并备份不完整的 `.venv`，再重新执行脚本。更换 Franky 提交后需同步校验值并重新构建。

### 核验当前工位的构建

成功安装后，脚本将构建所用的 Franky 提交写入 `.venv/franky.commit`。在面板目录中核对以下两个值，应为同一提交。

```bash
grep '^ref=' setup.sh
cat .venv/franky.commit
```

日常运行不需要旧工程的 Python 环境。仅可选的 `./run.sh --loopback-test` 使用旧工程的 MuJoCo 模拟器，路径由 `loopback.simulator_dir` 指定。
