"""One private, lazy reconstruction job per Mac session. No external listener."""
import os
import math
import select
import shlex
import struct
import subprocess
import threading
import time
import zlib
from pathlib import Path

MAX_PACKET = 24 + 68000 * 9


class CloudError(Exception):
    pass


def worker_command(control, host, directory):
    # Attach only to the launcher's private master. Do not prompt or reconnect
    # on a separate unauthenticated channel if the tunnel has gone away.
    return ['/usr/bin/ssh', '-F', '/dev/null', '-S', control, '-T',
            '-o', 'BatchMode=yes', '-o', 'ProxyCommand=/usr/bin/false',
            '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
            host, f'cd {shlex.quote(directory)} && exec ./hand-v1/run.sh --stdio']


def decode_packet(data, expected, quality="standard"):
    # A bounded inflater prevents a malformed packet from allocating excessive memory.
    if len(data)<21:
        raise CloudError('geometry')
    magic,count,views,stamp=struct.unpack_from('<4sIId',data)
    if not math.isfinite(stamp):
        raise CloudError('geometry')
    detail=quality in ('hands','hd')
    offset,stride=(24,9) if detail else (20,8)
    if len(data)<=offset or magic!=(b'PI4D' if detail else b'PI4C') or not 1<=count<=68000 or views!=expected:
        raise CloudError('geometry')
    if detail and not .69<=struct.unpack_from('<f',data,20)[0]<=1.66:
        raise CloudError('geometry')
    decoder=zlib.decompressobj()
    try:
        planes=decoder.decompress(data[offset:],count*stride+1)
    except zlib.error as err:
        raise CloudError('geometry') from err
    if not decoder.eof or decoder.unused_data or len(planes)!=count*stride:
        raise CloudError('geometry')
    output=bytearray(offset+count*stride)
    output[:offset]=data[:offset]
    for i in range(stride):
        output[offset+i::stride]=planes[i*count:(i+1)*count]
    return bytes(output)


class Worker:
    def __init__(self, control, host, directory):
        self.command = worker_command(control, host, directory)
        self.control = control
        self.lock = threading.Lock()
        self.proc = None
        self.remaining = bytearray()
        self.closed = False

    def _stop(self):
        proc, self.proc = self.proc, None
        self.remaining.clear()
        if proc is None:
            return
        try:
            proc.stdin.close()
            proc.stdout.close()
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
        except OSError:
            pass

    def close(self):
        self.closed = True
        # Teardown must not wait on a slow frame or delay the existing launcher.
        if self.lock.acquire(False):
            try:
                self._stop()
            finally:
                self.lock.release()

    def _more(self, deadline):
        left = deadline - time.monotonic()
        if left <= 0 or not select.select([self.proc.stdout], [], [], left)[0]:
            raise CloudError('timeout')
        data = os.read(self.proc.stdout.fileno(), 65536)
        if not data:
            raise CloudError('unavailable')
        self.remaining.extend(data)

    def reconstruct(self, views=2, quality="standard", focus=None):
        if views not in (2,4):
            raise CloudError('cameras')
        if quality not in ('standard','hands','hd'):
            raise CloudError('geometry')
        command=f'{views} {quality}'
        if focus is not None:
            if quality=='standard' or len(focus)!=3 or not all(math.isfinite(x) and abs(x)<=1.25 for x in focus):
                raise CloudError('geometry')
            command+=' '+' '.join(f'{x:.5f}' for x in focus)
        if not self.lock.acquire(False):
            raise CloudError('busy')
        try:
            if self.closed or not Path(self.control).is_socket():
                raise CloudError('unavailable')
            if self.proc is None or self.proc.poll() is not None:
                self._stop()
                self.proc = subprocess.Popen(self.command, bufsize=0,
                                             stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            deadline = time.monotonic() + 110
            self.proc.stdin.write((command+'\n').encode('ascii'))
            while b'\n' not in self.remaining:
                if len(self.remaining) > 100:
                    raise CloudError('unavailable')
                self._more(deadline)
            header, _, self.remaining = self.remaining.partition(b'\n')
            if header.startswith(b'ERR '):
                reason = bytes(header[4:]).decode('ascii', errors='ignore')
                raise CloudError(reason if reason in ('model','geometry','memory','cameras','video','wrists','busy') else 'unavailable')
            if not header.startswith(b'Z1 ') or not header[3:].isdigit():
                raise CloudError('unavailable')
            size = int(header[3:])
            if not 20 < size <= MAX_PACKET + 1024:
                raise CloudError('geometry')
            while len(self.remaining) < size:
                self._more(deadline)
            data = bytes(self.remaining[:size])
            del self.remaining[:size]
            return decode_packet(data, views, quality)
        except CloudError as exc:
            if str(exc) not in ('video','cameras','wrists'):
                self._stop()
            raise
        except (OSError, ValueError) as exc:
            self._stop()
            raise CloudError('unavailable') from exc
        finally:
            if self.closed:
                self._stop()
            self.lock.release()
