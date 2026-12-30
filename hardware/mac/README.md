# LV-Skydive: Evaluating and Extending Skydive for Tactile-Aware Robotic Dexterous Manipulation.

Bilingual browser console for two Franka FR3 arms and two Sharpa Wave hands. The interface combines joint charts, a 3D pose viewer, RGB and depth views, fingertip heatmaps, and an optional π⁴ point cloud.

![LV-Skydive manipulation benchmarks, simulated vision and touch, and real robot grasping experiments](docs/images/skydive-overview-benchmarks.png)

## Connect to the hardware station

Follow the [deployment guide](../README.md) to start the Ubuntu service. Run the following from the repository root on a Mac with Python 3 and OpenSSH.

```sh
./hardware/mac/start.sh user@station
```

The launcher serves the console locally on 127.0.0.1:8766 and opens the [Chinese UI](http://127.0.0.1:8766/index.html?station=1). The [English UI](http://127.0.0.1:8766/index_en.html?station=1) uses the same connection. Use `--no-open` to skip opening a browser, `--port` to change the local port, or `--pi4-dir workspace/skydive-pi4` for the original GPU installation. The remote station listens on 127.0.0.1:8765.

| Same-origin endpoint | Interface |
| --- | --- |
| `/control` | WebSocket for device metadata, status, and user commands. The station reports its operating mode. |
| `/video` | WebSocket for JPEG frames. The first byte selects a channel in `info.channels`. A text frame ends a batch. |
| `/pi4/cloud` | POST endpoint for GPU reconstruction. The viewer supports two or four RGB inputs. |

**Live hardware** means controls can command physical devices. The digital twin displays joint feedback or the selected targets. **Pause input** does not cancel previously submitted commands. A disconnected station stays disconnected until it reconnects. There is no automatic switch to preview.

The π⁴ point cloud can use two external RGB cameras. The tactile heatmaps show relative fingertip deformation for both hands.

The station provides colorized depth images. **Zero R** estimates changes relative to a display baseline from 15 samples per right fingertip. **Restore R** returns to the incoming heatmaps. No calibration or motion commands are sent by these display tools. The point cloud is an uncalibrated estimate. **Pick** changes the region prioritized by the viewer.

The Mac gateway in `app/mac.py` serves only files under `app/web/`. Its `app/pi4_bridge.py` reuses the same authenticated SSH connection to request reconstruction on demand. Station credentials stay in the user's SSH configuration.

## Source guide

| File under `app/web/` | Responsibility |
| --- | --- |
| `app.js`, `runtime.js` | UI events, device state, mode selection and WebSocket setup |
| `joint-plot.js`, `tactile.js` | Joint charts and display-only tactile processing |
| `preview.js`, `hand/` | Kinematic preview, renderer, model data and meshes |
| `pi4.js` | Point cloud decoding, rendering and region selection |
| `index.html`, `index_en.html`, `lang.js`, `style.css` | Chinese and English interfaces |

With Node.js 20 or later, run `node --test` from `hardware/mac/` to check preview and connection behavior. The tests use local models and stubbed sockets.

## Licensing

See [LICENSE](LICENSE) for the application and [the bundled notices](app/web/licenses/) for third-party material. The Three.js files, Franka and Sharpa model data, and related notices retain their upstream attribution. The kinematics source cites the MuJoCo Menagerie model. Keep these files together when redistributing the client.
