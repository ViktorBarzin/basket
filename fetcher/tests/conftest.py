"""Test servers for the fetch sidecar: a local HTTPS upstream with a
self-signed certificate that records every request it gets, and the sidecar
itself on a free port. No test sends a request off this machine."""

from __future__ import annotations

import http.server
import json
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path

import pytest

import app


@dataclass
class Seen:
    method: str
    path: str
    headers: dict[str, str]
    body: bytes


@dataclass
class Upstream:
    base: str
    seen: list[Seen] = field(default_factory=list)
    # path -> (status, headers, body, delay seconds)
    routes: dict[str, tuple[int, dict[str, str], bytes, float]] = field(
        default_factory=dict
    )

    def route(
        self,
        path: str,
        status: int = 200,
        body: bytes = b"",
        headers: dict[str, str] | None = None,
        delay: float = 0.0,
    ) -> str:
        self.routes[path] = (status, headers or {}, body, delay)
        return self.base + path


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture(scope="session")
def cert(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, Path]:
    d = tmp_path_factory.mktemp("cert")
    crt, key = d / "cert.pem", d / "key.pem"
    subprocess.run(
        [
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", str(key), "-out", str(crt), "-days", "1",
            "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
        ],
        check=True,
        capture_output=True,
    )
    return crt, key


def _serve(server: http.server.HTTPServer) -> Callable[[], None]:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def stop() -> None:
        server.shutdown()
        server.server_close()

    return stop


@pytest.fixture
def upstream(cert: tuple[Path, Path]) -> Iterator[Upstream]:
    port = _free_port()
    up = Upstream(base=f"https://127.0.0.1:{port}")

    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: object) -> None:
            pass

        def _answer(self) -> None:
            length = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(length) if length else b""
            up.seen.append(
                Seen(
                    method=self.command,
                    path=self.path,
                    headers={k.lower(): v for k, v in self.headers.items()},
                    body=body,
                )
            )
            status, headers, out, delay = up.routes.get(
                self.path.split("?")[0], (404, {}, b"not found", 0.0)
            )
            if delay:
                time.sleep(delay)
            self.send_response(status)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("content-length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)

        do_GET = _answer
        do_POST = _answer
        do_PUT = _answer

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(str(cert[0]), str(cert[1]))
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    stop = _serve(server)
    yield up
    stop()


@dataclass
class Sidecar:
    base: str

    def post(self, path: str, payload: object) -> tuple[int, dict[str, object]]:
        req = urllib.request.Request(
            self.base + path,
            data=json.dumps(payload).encode(),
            headers={"content-type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as err:
            return err.code, json.loads(err.read())

    def get(self, path: str) -> tuple[int, bytes]:
        try:
            with urllib.request.urlopen(self.base + path, timeout=10) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as err:
            return err.code, err.read()


def start_sidecar(config: app.Config) -> tuple[Sidecar, Callable[[], None]]:
    server = app.create_server("127.0.0.1", 0, config)
    port = server.server_address[1]
    return Sidecar(base=f"http://127.0.0.1:{port}"), _serve(server)


@pytest.fixture
def sidecar(cert: tuple[Path, Path]) -> Iterator[Sidecar]:
    side, stop = start_sidecar(app.Config(ca_bundle=str(cert[0])))
    yield side
    stop()
