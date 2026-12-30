# Franka FR3 双臂关节位置面板

在 franka-gmlab 的 Ubuntu 图形桌面中运行。仅控制两台 FR3，不连接灵巧手或 Windows 客户端。

```bash
cd control/franka_joint_pos_control
./run.sh --sim
# 确认现场条件后单独运行真机模式
./run.sh --real
```

启动必须明确选择模式。模拟模式在本地插值，不访问设备。真机模式使用 config.yaml 的左右臂地址，连接后不自动发出关节运动指令。**原版 Franky 在创建 Robot 时就会调用 setCollisionBehavior，使用 SDK 的默认碰撞阈值，无需先激活控制。** 启动真机模式前，请自行确认没有其他控制客户端或面板实例正在使用双臂，核对实际左右臂、工具负载、TCP、FCI 状态、急停和双臂整个运动空间。没有双臂互避、环境碰撞规划或手部模型，单轴限位不能保证路径安全。仿真结果不能替代现场验证。

## 操作

- 双臂各自读取首次反馈作为初始目标。双臂均处于 Idle 且反馈有效时，直接点「激活控制」。激活本身不发运动命令。若激活前姿态变化超过 tolerance_deg，使用当前反馈，避免回拉。深色圆点和左列读数是实际角，蓝色圆点和右列是目标角。
- 点击 J1–J7 轨道指定绝对角度，精度 0.1°。每次点击向该侧提交一次七轴 Franky JointMotion，其他轴保留已有目标，运动期间只读该侧。另一侧仍可操作。没有拖动连续下发。点击可能产生大幅运动。
- 双臂空闲时可单独复位一侧，无需先激活。真机会先弹窗确认。复位会暂停双臂输入，另一侧不发运动指令，结束后需要手动重新激活。两侧共用 [libfranka 示例初始姿态](https://github.com/frankarobotics/libfranka/blob/main/examples/generate_joint_position_motion.cpp) 的 q_goal，即 [0, -45, 0, -135, 0, 90, 45]°，不执行示例后续往复动作。此姿态未经本工位双臂和末端工具实测。
- 暂停、Esc、停止运动、正常关闭会请求停止本程序发起的在途运动。遇到连接故障请查看终端，排查后重启；程序不自动恢复故障。网络中断、进程卡死或强杀时无法保证软件停止生效。软件停止不替代物理急停。

## 配置与移植

编辑 config.yaml 后重启。左右地址、复位角、动力学系数、监测周期、到位容差、超时、库搜索目录和回环模拟器路径均在此文件中。关节范围来自旧 backend.py 的 [FR3 矩形限制](https://frankarobotics.github.io/docs/robot_specifications.html)，单位为弧度，显示和下发范围向内收至 0.1°。Franky 接口使用弧度。每侧单独进程监测 FCI 时间戳，默认每 20 ms 采样，超时或异常时锁定控制。界面心跳超时会请求结束运动并退出工作进程。

安装脚本下载并校验固定版本的 Franky 和 Ruckig 源码。系统依赖、提交核验和从源码配置 .venv 的详细步骤见[工位安装说明](../README.md)。已有可用环境时跳过安装。

```bash
# 仅在全新工作区执行，起点为 franka_joint_pos_control/
./setup.sh
./run.sh --test
```

--test 使用 Qt 离屏窗口、模拟双臂和离线 SDK 指令构造。可选 --loopback-test 使用旧工程 .sim 和 sim_server.py 启动单臂 MuJoCo 回环测试，检查移动、复位和中途停止，不连接物理设备。
