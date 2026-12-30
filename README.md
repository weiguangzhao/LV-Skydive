# Dexterous hand

两台 Franka FR3、两只 Sharpa Wave 的真机控制台。Mac 显示关节反馈、数字孪生、RGB-D、十指触觉和 π⁴ 点云。Ubuntu 负责硬件控制、传感器采集和 GPU 推理。

| 目录 | 部署位置 | 入口 |
| --- | --- | --- |
| [mac/](mac/README.md) | Mac，Python 3 和 OpenSSH | `./mac/start.sh user@station` |
| [control/](control/README.md) | Ubuntu 工位 | `./control/start.sh` |

## 首次部署

从 Mac 仓库根目录执行。把 `user@station` 换成实际 SSH 地址或已配置的别名。首次登录先核对 SSH 主机指纹。只需上传 `control/`，Mac 网页和 Git 历史留在本地。

```sh
ssh user@station 'mkdir -p ~/workspace/LV-Skydive'
scp -r control user@station:workspace/LV-Skydive/
```

在 Ubuntu 上准备[系统依赖和 SDK](control/README.md)，核对三个目录里的 `config.yaml`，特别是双臂 IP、双手 SDK 路径和相机序列号。安装脚本会检查 π⁴ 权重和 CUDA，不连接设备。

```sh
cd ~/workspace/LV-Skydive
./control/setup.sh
```

## 日常启动

1. 在 Ubuntu 工位确认设备、负载、运动空间及急停状态，退出占用设备的其他程序，保持指尖空载。**启动会连接真机，Franky 会设置默认碰撞阈值。**

   ```sh
   cd ~/workspace/LV-Skydive
   ./control/start.sh
   ```

2. 在 Mac 仓库根目录运行，保持两端终端开启。

   ```sh
   ./mac/start.sh user@station
   ```

3. Mac 自动打开[中文控制台](http://127.0.0.1:8766/index.html?station=1)，也可使用 [English](http://127.0.0.1:8766/index_en.html?station=1)。确认显示「工位 · 真机」并核对实际反馈。选择「π⁴ 点云」时才启动工位上的重建进程。

Mac 网关通过同一条 SSH 连接转发 `/control` 和 `/video`，并为 `POST /pi4/cloud` 调用工位的 [π⁴ 推理程序](control/skydive-pi4/README.md)。无需对外开放 8765 或 8766 端口。暂停输入、关闭页面或断开隧道均不会撤销已发动作。

## 代码来源

前端的 [MIT 许可证](mac/LICENSE) 和[第三方声明](mac/app/web/licenses/)随前端保留。工位控制代码来自私有仓库 `LearnerSebM/Franka_Sharpa-Wave_WebControl` 的 `1ccb3da04ae554b42b6497656a1b7985f9cdbde7` 快照。Mac 网关和点云服务基于本地 Skydive 交接包。模型权重单独管理，第三方源码及许可见 [vendor](control/skydive-pi4/vendor/)。
