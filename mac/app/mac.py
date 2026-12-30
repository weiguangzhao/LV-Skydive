"""Mac gateway for an existing Skydive station. No device commands at startup."""
import argparse
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import select
import signal
import socket
import subprocess
import tempfile
import time
import webbrowser

import pi4_bridge as pi4

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
LOOP = '127.0.0.1'
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
         '.css': 'text/css; charset=utf-8', '.stl': 'model/stl', '.txt': 'text/plain; charset=utf-8'}
FILES = {'/' + p.relative_to(WEB).as_posix(): p for p in WEB.rglob('*')
         if p.suffix in TYPES and p.is_file() and WEB in p.resolve().parents}

STATION_PORT = 8765
DEFAULT_PI4_DIR = 'workspace/LV-Skydive/control/skydive-pi4'


@contextmanager
def station(server, host, pi4_dir):
    # A single SSH master carries both WebSockets and the lazy GPU process.
    with tempfile.TemporaryDirectory(prefix='skydive-', dir='/tmp') as temp:
        path = temp + '/ws'
        master = temp + '/master'
        command = [
            '/usr/bin/ssh', '-N', '-T', '-M', '-S', master,
            '-o', 'ExitOnForwardFailure=yes', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'ControlPersist=no',
            '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'ConnectTimeout=10',
            '-o', 'ServerAliveInterval=10', '-o', 'ServerAliveCountMax=3',
            '-L', f'{path}:{LOOP}:{STATION_PORT}', host,
        ]
        proc = subprocess.Popen(command)
        try:
            while not (Path(path).is_socket() and Path(master).is_socket()):
                if proc.poll() is not None:
                    raise SystemExit('SSH 隧道未建立，请检查目标地址、主机指纹和登录权限。')
                time.sleep(.15)
            server.upstream = path
            server.pi4 = pi4.Worker(master, host, pi4_dir)
            try:
                yield proc
            finally:
                server.pi4.close()
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


class Handler(BaseHTTPRequestHandler):
    rbufsize = 0
    timeout = 12

    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.path != '/pi4/cloud':
            return self.send_error(404)
        if (self.headers.get_all('Host') != [self.server.authority]
                or self.headers.get_all('Origin') != ['http://' + self.server.authority]
                or self.headers.get('X-Skydive-View') != 'pi4'
                or self.headers.get('Content-Length', '0') != '0' or 'Transfer-Encoding' in self.headers):
            return self.send_error(403)
        views = self.headers.get('X-Skydive-Cameras','2')
        quality = self.headers.get('X-Skydive-Quality','standard')
        if views not in ('2','4') or quality not in ('standard','hands','hd'):
            return self.send_error(400)
        focus = None
        if 'X-Skydive-Focus' in self.headers:
            ref = self.headers.get('X-Skydive-Focus')
            if quality=='standard' or len(ref)>64 or len(self.headers.get_all('X-Skydive-Focus'))!=1:
                return self.send_error(400)
            try:
                focus = tuple(float(v) for v in ref.split(','))
            except ValueError:
                return self.send_error(400)
            if len(focus)!=3 or not all(abs(v)<=1.25 for v in focus):
                return self.send_error(400)
        try:
            worker = getattr(self.server,'pi4',None)
            if not worker:
                raise pi4.CloudError('unavailable')
            data = worker.reconstruct(int(views),quality,focus)
        except pi4.CloudError as exc:
            return self.respond(str(exc).encode(), TYPES['.txt'], 503)
        return self.respond(data, 'application/octet-stream')

    def do_GET(self):
        if self.headers.get_all('Host') != [self.server.authority]:
            return self.send_error(403)
        path = self.path.split('?', 1)[0]
        if path in ('/control', '/video'):
            return self.bridge(path)
        if path == '/' or (path in ('/index.html', '/index_en.html') and '?' not in self.path):
            self.send_response(302)
            self.send_header('Location', ('/index.html' if path == '/' else path) + '?station=1')
            self.end_headers()
            return
        file = FILES.get(path)
        if file is None:
            return self.send_error(404)
        self.respond(file.read_bytes(), TYPES[file.suffix])

    def respond(self, data, content_type, status=200):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Content-Security-Policy',
                         "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "img-src 'self' blob: data:; base-uri 'none'; frame-ancestors 'none'; "
                         f"connect-src 'self' ws://{self.server.authority}")
        self.end_headers()
        try:
            self.wfile.write(data)
        except ConnectionError:
            pass

    def bridge(self, path):
        # Reject foreign web pages before opening an SSH forwarding channel.
        key = self.headers.get('Sec-WebSocket-Key', '')
        if (self.headers.get_all('Origin') != ['http://' + self.server.authority]
                or self.headers.get('Upgrade', '').lower() != 'websocket'
                or self.headers.get('Sec-WebSocket-Version') != '13'
                or not re.fullmatch('[A-Za-z0-9+/]{22}==', key)):
            return self.send_error(403)
        upstream = f'{LOOP}:{STATION_PORT}'
        request = (f'GET {path} HTTP/1.1\r\nHost: {upstream}\r\nOrigin: http://{upstream}\r\n'
                   'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n'
                   f'Sec-WebSocket-Key: {key}\r\n\r\n')
        self.close_connection = True
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
            peer.settimeout(10)
            try:
                peer.connect(self.server.upstream)
                peer.sendall(request.encode('ascii'))
                # Forward the handshake and both directions without generating any commands.
                ends = [self.connection, peer]
                while True:
                    for source in select.select(ends, [], [])[0]:
                        chunk = source.recv(131072)
                        if not chunk:
                            return
                        (peer if source is self.connection else self.connection).sendall(chunk)
            except OSError:
                return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('host', help='SSH 工位地址，如 user@station 或 ~/.ssh/config 中的别名')
    parser.add_argument('--port', type=int, default=8766, help='Mac 本地控制台端口')
    parser.add_argument('--pi4-dir', default=DEFAULT_PI4_DIR, help='工位上的点云目录，使用绝对路径或相对登录目录的路径')
    parser.add_argument('--no-open', action='store_true', help='只打印地址，不打开浏览器')
    args = parser.parse_args()
    if not args.host or args.host.startswith('-') or any(c.isspace() for c in args.host):
        parser.error('无效的 SSH 工位地址')
    if not 1 <= args.port <= 65535:
        parser.error('无效的本机端口')
    with ThreadingHTTPServer((LOOP, args.port), Handler) as server:
        server.authority = f'{LOOP}:{args.port}'
        server.timeout = .5
        with station(server, args.host, args.pi4_dir) as proc:
            url = f'http://{server.authority}/index.html?station=1'
            print('Mac 控制台', url, flush=True)
            print('请核对工位状态。关闭网页或隧道不会取消已发送的动作。', flush=True)
            if not args.no_open:
                webbrowser.open(url)
            while proc.poll() is None:
                server.handle_request()
            raise SystemExit('SSH 隧道已断开，本机控制台已关闭。')


if __name__ == '__main__':
    def shutdown(signum, frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGHUP, shutdown)
    signal.signal(signal.SIGTERM, shutdown)
    try:
        main()
    except KeyboardInterrupt:
        print('已关闭本机服务。')
