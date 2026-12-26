# LV-Skydive: Evaluating and Extending Skydive for Tactile-Aware Robotic Dexterous Manipulation.

Bilingual browser console for two Franka FR3 arms and two Sharpa Wave hands. The interface combines joint charts, a 3D pose viewer, RGB and depth views, fingertip heatmaps, and an optional π⁴ point cloud.

![π⁴ point cloud of the two arms and a plush toy alongside ten fingertip heatmaps with visible hotspots on the left thumb, index finger and little finger](docs/images/pi4-tactile.png)

**Live station recording.** Two external RGB cameras provide the views for the π⁴ point cloud. The heatmaps on the right show relative fingertip deformation for both hands.

<details>
<summary>View all four RGB and depth pairs from the same frame</summary>

![RGB and colorized depth views from two external cameras and both wrist cameras as the left hand touches the plush toy](docs/images/rgb-depth.png)

</details>

## Try the offline preview

Run the following command from the repository root with Python 3 installed. The browser loads local ES modules and model files directly. No build step or package installation is required.

```sh
python3 -m http.server 8000 --bind localhost --directory app/web
```

Open [English](http://localhost:8000/index_en.html) or [中文](http://localhost:8000/index.html) in a WebGL-capable browser. Select **Enable control** and click or drag across joint tracks to explore the model. Press **Esc** to cancel an unfinished drag.

Preview mode renders four virtual RGB/depth pairs from the same joint state. It models joint interpolation only. It opens no station sockets and has no physical contact model, tactile data, prerecorded point clouds or grasp scoring.

![Skydive UI offline preview showing two simulated FR3 arms, hand and arm joint charts, and four virtual RGB and depth camera pairs](docs/images/skydive-ui.png)

## Connect to a station

Serve `app/web` through a compatible, trusted station gateway. Append `?station=1` to the page URL to opt in. A host can force preview by setting `data-offline` on the HTML root. The static server above is for preview only.

| Same-origin endpoint | Interface |
| --- | --- |
| `/control` | WebSocket for device metadata, status, and user commands. The station reports its operating mode. |
| `/video` | WebSocket for JPEG frames. The first byte selects a channel in `info.channels`. A text frame ends a batch. |
| `/pi4/cloud` | Optional POST endpoint for cloud data. The viewer supports two or four RGB inputs. |

**Live hardware** means controls can command physical devices. The digital twin displays joint feedback or the selected targets. **Pause input** does not cancel previously submitted commands. A disconnected station stays disconnected until it reconnects. There is no automatic switch to preview.

The station provides colorized depth images. **Zero R** estimates changes relative to a display baseline from 15 samples per right fingertip. **Restore R** returns to the incoming heatmaps. No calibration or motion commands are sent by these display tools. The point cloud is an uncalibrated estimate. **Pick** changes the region prioritized by the viewer.

This repository contains the browser client. Supply the station backend, device drivers and point-cloud service separately. The client includes no video recorder or station credentials.

## Source guide

| File under `app/web/` | Responsibility |
| --- | --- |
| `app.js`, `runtime.js` | UI events, device state, mode selection and WebSocket setup |
| `joint-plot.js`, `tactile.js` | Joint charts and display-only tactile processing |
| `preview.js`, `hand/` | Kinematic preview, renderer, model data and meshes |
| `pi4.js` | Point cloud decoding, rendering and region selection |
| `index.html`, `index_en.html`, `lang.js`, `style.css` | Chinese and English interfaces |

With Node.js 20 or later, run `node --test` from the repository root to check preview and connection behavior. The tests use local models and stubbed sockets.

## Licensing

See [LICENSE](LICENSE) for the application and [the bundled notices](app/web/licenses/) for third-party material. The Three.js files, Franka and Sharpa model data, and related notices retain their upstream attribution. The kinematics source cites the MuJoCo Menagerie model. Keep these files together when redistributing the client.
