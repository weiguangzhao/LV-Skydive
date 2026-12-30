# Hardware deployment

The [Mac gateway](mac/README.md) serves the browser console locally. One SSH connection carries the control and video WebSockets and starts [π⁴ reconstruction](control/skydive-pi4/README.md) on demand. The Ubuntu station only needs the [control directory](control/README.md).

## First installation

On the Mac, run these commands from the repository root. Replace `user@station` with the SSH address or alias for the Ubuntu station. Verify the host fingerprint on first login.

```sh
ssh user@station 'mkdir -p ~/workspace/LV-Skydive'
scp -r hardware/control user@station:workspace/LV-Skydive/
```

On Ubuntu, install the [system dependencies and SDKs](control/README.md). Check the [arm addresses](control/franka_joint_pos_control/config.yaml), [hand SDK path](control/sharpa_joint_pos_control/config.yaml), and [camera serial numbers](control/skydive-gui/config.yaml). The setup script verifies the π⁴ checkpoint and CUDA without connecting to the devices.

```sh
cd ~/workspace/LV-Skydive
./control/setup.sh
```

## Startup

1. On Ubuntu, check the devices, tool loads, workspace, and emergency stop. Close other device controllers and keep the fingertips unloaded. **Starting the station connects to real hardware. Franky sets the default collision thresholds when it connects.**

   ```sh
   cd ~/workspace/LV-Skydive
   ./control/start.sh
   ```

2. On the Mac, run the launcher from the repository root. Keep both terminals open.

   ```sh
   ./hardware/mac/start.sh user@station
   ```

3. The launcher opens the [Chinese console](http://127.0.0.1:8766/index.html?station=1). The [English console](http://127.0.0.1:8766/index_en.html?station=1) uses the same connection. Check the live hardware indicator and the measured joint angles before enabling control. Select **π⁴ Cloud** to start reconstruction.

The Mac gateway forwards `/control` and `/video` and handles `POST /pi4/cloud`. Both ports, 8765 and 8766, stay on loopback. Pausing input, closing the page, or disconnecting SSH does not cancel submitted commands.

## Code and licenses

The frontend includes its [MIT license](mac/LICENSE) and [third-party notices](mac/app/web/licenses/). The station code comes from commit `1ccb3da04ae554b42b6497656a1b7985f9cdbde7` of the private repository `LearnerSebM/Franka_Sharpa-Wave_WebControl`. The Mac gateway and point cloud service were adapted from the local Skydive handover package. The π⁴ checkpoint is stored outside Git. See the [vendored dependencies](control/skydive-pi4/vendor/) for their licenses.
