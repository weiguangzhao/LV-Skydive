"""Skydive HTTP and WebSocket service, bound only to the SSH tunnel endpoint."""
import argparse
import asyncio
import json
import mimetypes
import signal
from urllib.parse import urlsplit
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from console import Console
from sensors import ROOT, CHANNELS

WEB = ROOT/".web"


async def page(ws, request):
    path = urlsplit(request.path).path
    host = request.headers.get("Host", "")
    if host.split(":")[0] != "127.0.0.1":
        return ws.respond(403, "Local tunnel only")
    if path in ("/control", "/video"):
        if request.headers.get("Origin") != "http://"+host:
            return ws.respond(403, "Invalid origin")
        return None
    target = (WEB/("index.html" if path == "/" else path.lstrip("/"))).resolve()
    if not target.is_relative_to(WEB.resolve()) or not target.is_file():
        return ws.respond(404, "Open the console through the Mac launcher")
    # Static mesh data can take several seconds to drain over the tunnel.
    ws.close_timeout = 30
    response = ws.respond(200, "")
    response.body = await asyncio.to_thread(target.read_bytes)
    del response.headers["Content-Type"]
    del response.headers["Content-Length"]
    response.headers["Content-Type"] = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    response.headers["Content-Length"] = str(len(response.body))
    response.headers["Cache-Control"] = "no-cache"
    return response


async def video(ws, sensors):
    sent = {}
    async for _ in ws:
        for i, name in enumerate(CHANNELS):
            item = sensors.frames.get(name)
            if item and sent.get(name) != item[0]:
                sent[name] = item[0]
                await ws.send(bytes([i])+item[1])
        await ws.send("end")


async def control(ws, console):
    session = {}
    await ws.send(json.dumps({"info":console.info()}))

    async def feedback():
        while True:
            await ws.send(json.dumps({"state":console.snapshot(session)}, ensure_ascii=False, allow_nan=False))
            await asyncio.sleep(.04)
    task = asyncio.create_task(feedback())
    try:
        async for payload in ws:
            try:
                console.dispatch(json.loads(payload), session)
            except (ValueError, KeyError, TypeError, OverflowError, OSError) as exc:
                await ws.send(json.dumps({"error":str(exc)}))
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def run(mode, port):
    console = Console(mode)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        loop.add_signal_handler(sig, stop.set)

    async def client(ws):
        try:
            if urlsplit(ws.request.path).path == "/video":
                await video(ws, console.sensors)
            else:
                await control(ws, console)
        except ConnectionClosed:
            pass

    async with serve(client, "127.0.0.1", port, process_request=page, compression=None,
                     close_timeout=1):
        try:
            console.start()
            print(f"Skydive FR3 + Wave | {mode} | 127.0.0.1:{port} | connect from Mac", flush=True)
            while not stop.is_set():
                console.poll()
                await asyncio.sleep(.01)
        finally:
            console.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["sim", "cameras", "real"], required=True)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    asyncio.run(run(args.mode, args.port))
