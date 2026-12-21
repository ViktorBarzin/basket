"""The fetch sidecar against contracts/fetch-sidecar.md (specs/001-prices).
Test names start with the requirement they prove where one applies."""

from __future__ import annotations

import base64
import hashlib
import io
import select
import socket
import socketserver
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest
from PIL import Image

import app
from conftest import Sidecar, Upstream, start_sidecar
from pdfs import two_page_pdf


def fetch(sidecar: Sidecar, **fields: object) -> tuple[int, dict[str, object]]:
    return sidecar.post("/fetch", fields)


def test_healthz_answers_200_ok(sidecar: Sidecar) -> None:
    status, body = sidecar.get("/healthz")
    assert status == 200
    assert body == b"ok"


def test_returns_the_upstream_answer(sidecar: Sidecar, upstream: Upstream) -> None:
    url = upstream.route(
        "/search",
        body=b'{"items":[1]}',
        headers={"content-type": "application/json", "x-trace": "abc"},
    )
    status, out = fetch(
        sidecar,
        url=url + "?q=milk",
        method="POST",
        headers={"x-apikey": "key-1", "accept": "application/json"},
        body='{"q":"milk"}',
    )
    assert status == 200
    assert out["status"] == 200
    assert base64.b64decode(str(out["body_base64"])) == b'{"items":[1]}'
    headers = out["headers"]
    assert isinstance(headers, dict)
    assert headers["content-type"] == "application/json"
    assert headers["x-trace"] == "abc"
    assert out["final_url"] == url + "?q=milk"
    assert isinstance(out["elapsed_ms"], int)
    [seen] = upstream.seen
    assert seen.method == "POST"
    assert seen.path == "/search?q=milk"
    assert seen.headers["x-apikey"] == "key-1"
    assert seen.body == b'{"q":"milk"}'


def test_impersonates_chrome_by_default(sidecar: Sidecar, upstream: Upstream) -> None:
    url = upstream.route("/ua")
    fetch(sidecar, url=url, method="GET")
    [seen] = upstream.seen
    assert "Chrome/" in seen.headers["user-agent"]


@pytest.mark.parametrize("code", [401, 403, 429, 500, 503])
def test_collect_one_attempt_per_run_every_status_comes_back_once(
    sidecar: Sidecar, upstream: Upstream, code: int
) -> None:
    url = upstream.route("/blocked", status=code, body=b"denied")
    status, out = fetch(sidecar, url=url, method="GET")
    assert status == 200
    assert out["status"] == code
    assert base64.b64decode(str(out["body_base64"])) == b"denied"
    assert len(upstream.seen) == 1


def test_sends_cookies(sidecar: Sidecar, upstream: Upstream) -> None:
    url = upstream.route("/plp")
    status, _ = fetch(
        sidecar, url=url, method="GET", cookies={"MS_FOOD_STORE": "919"}
    )
    assert status == 200
    [seen] = upstream.seen
    assert "MS_FOOD_STORE=919" in seen.headers["cookie"]


@pytest.mark.parametrize(
    "fields",
    [
        {"url": "http://127.0.0.1/plain"},
        {"url": "ftp://example.com/"},
        {"url": "https://x.test/", "timeout_s": 0},
        {"url": "https://x.test/", "timeout_s": 61},
        {"url": "https://x.test/", "timeout_s": "5"},
        {"url": "https://x.test/", "timeout_s": True},
        {"url": "https://x.test/", "method": "DELETE"},
        {"url": "https://x.test/", "egress": "paris"},
        {"url": "https://x.test/", "headers": {"a": 1}},
        {"url": "https://x.test/", "cookies": ["a"]},
        {"url": "https://x.test/", "body": 5},
        {"url": "https://x.test/", "impersonate": "netscape4"},
        {"method": "GET"},
    ],
)
def test_400_on_an_invalid_request(
    sidecar: Sidecar, fields: dict[str, object]
) -> None:
    status, out = fetch(sidecar, **fields)
    assert status == 400
    assert out["error"] == "invalid_request"


def test_400_on_a_body_that_is_not_json(sidecar: Sidecar) -> None:
    import urllib.error
    import urllib.request

    req = urllib.request.Request(
        sidecar.base + "/fetch", data=b"not json", method="POST"
    )
    with pytest.raises(urllib.error.HTTPError) as err:
        urllib.request.urlopen(req, timeout=10)
    assert err.value.code == 400


def test_collect_one_attempt_per_run_502_timeout_without_a_retry(
    sidecar: Sidecar, upstream: Upstream
) -> None:
    url = upstream.route("/slow", delay=2.5)
    status, out = fetch(sidecar, url=url, method="GET", timeout_s=1)
    assert status == 502
    assert out["error"] == "timeout"
    assert len(upstream.seen) == 1


def test_502_network_when_nothing_listens(sidecar: Sidecar) -> None:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    status, out = fetch(sidecar, url=f"https://127.0.0.1:{port}/", method="GET")
    assert status == 502
    assert out["error"] == "network"
    assert isinstance(out["detail"], str)


def test_collect_london_fallback_503_with_no_proxy_and_no_request(
    sidecar: Sidecar, upstream: Upstream
) -> None:
    url = upstream.route("/london")
    status, out = fetch(sidecar, url=url, method="GET", egress="london")
    assert status == 503
    assert out == {"error": "egress_unavailable"}
    assert upstream.seen == []


class _ConnectProxy:
    """An HTTP CONNECT proxy that counts tunnels and relays bytes."""

    def __init__(self) -> None:
        self.tunnels: list[str] = []
        proxy = self

        class Handler(socketserver.BaseRequestHandler):
            def handle(self) -> None:
                head = b""
                while b"\r\n\r\n" not in head:
                    chunk = self.request.recv(4096)
                    if not chunk:
                        return
                    head += chunk
                target = head.split(b" ")[1].decode()
                proxy.tunnels.append(target)
                host, port = target.rsplit(":", 1)
                with socket.create_connection((host, int(port))) as out:
                    self.request.sendall(b"HTTP/1.1 200 Connection established\r\n\r\n")
                    socks = [self.request, out]
                    while True:
                        ready, _, _ = select.select(socks, [], [], 5)
                        if not ready:
                            return
                        for s in ready:
                            data = s.recv(65536)
                            if not data:
                                return
                            (out if s is self.request else self.request).sendall(data)

        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def proxied(cert: tuple[Path, Path]) -> Iterator[tuple[Sidecar, _ConnectProxy]]:
    proxy = _ConnectProxy()
    side, stop = start_sidecar(
        app.Config(ca_bundle=str(cert[0]), london_proxy_url=proxy.url)
    )
    yield side, proxy
    stop()
    proxy.stop()


def test_collect_london_fallback_london_goes_through_the_proxy(
    proxied: tuple[Sidecar, _ConnectProxy], upstream: Upstream
) -> None:
    side, proxy = proxied
    url = upstream.route("/via-london", body=b"hi")
    status, out = fetch(side, url=url, method="GET", egress="london")
    assert status == 200
    assert out["status"] == 200
    assert len(proxy.tunnels) == 1
    assert len(upstream.seen) == 1


def test_collect_london_fallback_direct_skips_the_proxy(
    proxied: tuple[Sidecar, _ConnectProxy], upstream: Upstream
) -> None:
    side, proxy = proxied
    url = upstream.route("/direct", body=b"hi")
    status, out = fetch(side, url=url, method="GET", egress="direct")
    assert status == 200
    assert out["status"] == 200
    assert proxy.tunnels == []


def test_pdf_pages_gives_text_per_page_and_a_jpeg_only_without_text(
    sidecar: Sidecar, upstream: Upstream
) -> None:
    pdf = two_page_pdf("Milbona Semi Skimmed Milk 1.45")
    url = upstream.route(
        "/flyer.pdf", body=pdf, headers={"content-type": "application/pdf"}
    )
    status, out = sidecar.post("/pdf/pages", {"url": url, "egress": "direct"})
    assert status == 200
    assert out["status"] == 200
    assert out["sha256"] == hashlib.sha256(pdf).hexdigest()
    assert base64.b64decode(str(out["pdf_base64"])) == pdf
    pages = out["pages"]
    assert isinstance(pages, list)
    assert [p["index"] for p in pages] == [0, 1]
    assert "Milbona Semi Skimmed Milk 1.45" in pages[0]["text"]
    assert pages[0]["jpeg_base64"] is None
    assert pages[1]["text"].strip() == ""
    image = Image.open(io.BytesIO(base64.b64decode(pages[1]["jpeg_base64"])))
    assert image.format == "JPEG"
    assert max(image.size) == 1568
    assert len(upstream.seen) == 1


def test_pdf_pages_non_200_gives_no_pages(
    sidecar: Sidecar, upstream: Upstream
) -> None:
    url = upstream.route("/gone.pdf", status=403, body=b"denied")
    status, out = sidecar.post("/pdf/pages", {"url": url, "egress": "direct"})
    assert status == 200
    assert out["status"] == 403
    assert out["pages"] == []
    assert len(upstream.seen) == 1


def test_pdf_pages_422_when_the_body_is_not_a_pdf(
    sidecar: Sidecar, upstream: Upstream
) -> None:
    url = upstream.route("/fake.pdf", body=b"<html>not a pdf</html>")
    status, out = sidecar.post("/pdf/pages", {"url": url, "egress": "direct"})
    assert status == 422
    assert out["error"] == "not_pdf"


def test_pdf_pages_refuses_plain_http(sidecar: Sidecar) -> None:
    status, out = sidecar.post(
        "/pdf/pages", {"url": "http://127.0.0.1/x.pdf", "egress": "direct"}
    )
    assert status == 400
    assert out["error"] == "invalid_request"


def test_pdf_pages_london_without_proxy_is_503(
    sidecar: Sidecar, upstream: Upstream
) -> None:
    url = upstream.route("/flyer.pdf", body=b"%PDF")
    status, out = sidecar.post("/pdf/pages", {"url": url, "egress": "london"})
    assert status == 503
    assert out == {"error": "egress_unavailable"}
    assert upstream.seen == []


def test_unknown_path_is_404(sidecar: Sidecar) -> None:
    status, _ = sidecar.get("/nope")
    assert status == 404


def test_listens_on_loopback_by_default() -> None:
    assert app.HOST == "127.0.0.1"
    assert app.PORT == 8081
