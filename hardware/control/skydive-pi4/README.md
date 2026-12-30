# π⁴ 工位点云

Mac 通过已建立的 SSH 会话启动 `hand-v1/run.sh --stdio`。工作进程只读取 `127.0.0.1:8765` 的状态和 RGB 图像，使用双外置相机或增加左右腕部相机。点云不参与运动控制。60 秒无请求后退出并释放 GPU。

[工位安装脚本](../setup.sh)会调用本目录的 `setup.sh`，使用独立的 Python 3.11 环境安装 CUDA 12.6 版 PyTorch，并加载模型检查 GPU。已有 `model.safetensors` 时先验证 SHA-256，缺少时按固定版本下载。权重不进入 Git。运行时使用离线加载。

- `./hand-v1/run.sh --verify` 检查模型和 GPU，无需连接相机。
- `./hand-v1/run.sh --sample` 从已启动的工位只读获取两张 RGB 图像。
- `./hand-v1/run.sh --check` 连续重建三次并输出性能数据。运行前请关闭其他点云会话。

标准和手部优先模式使用 512 × 288 输入，高清手部模式使用 848 × 480 输入。第二台外置相机的桌面区域用于估计显示坐标系。每帧最多 68,000 点，坐标未经机器人基座标定。相机或桌面布局发生变化后需要复核 `cloud.py` 和 `detail.py` 的裁剪区域。

源码来自原工位 hand-v1 备份，保留 [π⁴ 源码许可](vendor/Pi4/LICENSE)、[模型许可](vendor/Pi4/LICENSE_MODEL)、[声明](vendor/Pi4/NOTICE)及 [FlexGEMM 许可](vendor/FlexGEMM/LICENSE)。
