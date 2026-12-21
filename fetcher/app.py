"""Basket's fetch sidecar (specs/001-prices/contracts/fetch-sidecar.md).

A transport only: each call sends exactly one upstream request with a Chrome
TLS fingerprint (curl_cffi) and returns the answer, whatever its status. It
never retries and keeps no state between calls. Paging, parsing, the request
budget and the stop on 401, 403 or 429 stay in the TypeScript worker. It also
reads Lidl leaflet PDFs into per-page text with pypdfium2.

It listens on 127.0.0.1:8081 only; its one client is the worker container in
the same pod.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import os
import time
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Literal

import pypdfium2 as pdfium
from curl_cffi import requests as curl
from curl_cffi.requests.exceptions import ImpersonateError, RequestException, Timeout

HOST = "127.0.0.1"
PORT = 8081
METHODS = ("GET", "POST", "PUT")
DEFAULT_TIMEOUT_S = 30
PDF_TIMEOUT_S = 60
MAX_REDIRECTS = 5
JPEG_LONG_EDGE = 1568
MAX_REQUEST_BYTES = 1_000_000
# The body is returned decoded, so these no longer describe it.
DROPPED_HEADERS = frozenset({"content-encoding", "content-length", "transfer-encoding"})

log = logging.getLogger("basket-fetch")


@dataclass(frozen=True)
class Config:
    london_proxy_url: str | None = None
    # A CA bundle to verify upstreams with; None: curl_cffi's own (certifi).
    ca_bundle: str | None = None


class BadRequest(Exception):
    pass


class EgressUnavailable(Exception):
    pass


@dataclass(frozen=True)
class FetchRequest:
    url: str
    method: Literal["GET", "POST", "PUT"]
    headers: dict[str, str]
    body: str | None
    impersonate: str
    cookies: dict[str, str]
    egress: Literal["direct", "london"]
    timeout_s: int


def _https_url(value: object) -> str:
    if not isinstance(value, str) or not value.startswith("https://"):
        raise BadRequest("url must be an https:// URL")
    return value


def _str_map(value: object, name: str) -> dict[str, str]:
    if value is None:
        return {}
    if not isinstance(value, dict) or not all(
        isinstance(k, str) and isinstance(v, str) for k, v in value.items()
    ):
        raise BadRequest(f"{name} must be an object of strings")
    return dict(value)


def _egress(value: object) -> Literal["direct", "london"]:
    if value is None or value == "direct":
        return "direct"
    if value == "london":
        return "london"
    raise BadRequest("egress must be direct or london")


def _timeout(value: object, default: int) -> int:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 60:
        raise BadRequest("timeout_s must be an integer from 1 to 60")
    return value


def parse_fetch(payload: object) -> FetchRequest:
    if not isinstance(payload, dict):
        raise BadRequest("body must be a JSON object")
    method = payload.get("method", "GET")
    if method not in METHODS:
        raise BadRequest("method must be GET, POST or PUT")
    body = payload.get("body")
    if body is not None and not isinstance(body, str):
        raise BadRequest("body must be a string or null")
    impersonate = payload.get("impersonate", "chrome")
    if not isinstance(impersonate, str) or not impersonate:
        raise BadRequest("impersonate must be a curl_cffi target")
    return FetchRequest(
        url=_https_url(payload.get("url")),
        method=method,
        headers=_str_map(payload.get("headers"), "headers"),
        body=body,
        impersonate=impersonate,
        cookies=_str_map(payload.get("cookies"), "cookies"),
        egress=_egress(payload.get("egress")),
        timeout_s=_timeout(payload.get("timeout_s"), DEFAULT_TIMEOUT_S),
    )


@dataclass(frozen=True)
class Upstream:
    status: int
    headers: dict[str, str]
    body: bytes
    final_url: str
    elapsed_ms: int


class UpstreamFailed(Exception):
    def __init__(self, reason: Literal["timeout", "network"], detail: str) -> None:
        super().__init__(f"{reason}: {detail}")
        self.reason = reason
        self.detail = detail


def send_once(req: FetchRequest, config: Config) -> Upstream:
    """One upstream request. No retry: a failure raises UpstreamFailed."""
    proxy: str | None = None
    if req.egress == "london":
        if not config.london_proxy_url:
            raise EgressUnavailable()
        proxy = config.london_proxy_url
    started = time.monotonic()
    try:
        res = curl.request(
            req.method,
            req.url,
            headers=req.headers,
            cookies=req.cookies,
            data=req.body.encode() if req.body is not None else None,
            impersonate=req.impersonate,
            timeout=req.timeout_s,
            allow_redirects=True,
            max_redirects=MAX_REDIRECTS,
            proxy=proxy,
            verify=config.ca_bundle if config.ca_bundle else True,
        )
    except ImpersonateError as err:
        raise BadRequest(f"impersonate: {err}") from err
    except Timeout as err:
        raise UpstreamFailed("timeout", str(err)) from err
    except RequestException as err:
        raise UpstreamFailed("network", str(err)) from err
    headers: dict[str, str] = {}
    for key, value in res.headers.multi_items():
        name = key.lower()
        if name in DROPPED_HEADERS:
            continue
        headers[name] = f"{headers[name]}, {value}" if name in headers else value
    return Upstream(
        status=res.status_code,
        headers=headers,
        body=res.content,
        final_url=str(res.url),
        elapsed_ms=int((time.monotonic() - started) * 1000),
    )


def pdf_pages(pdf: bytes) -> list[dict[str, object]]:
    """Text per page; a JPEG (1568 px long edge) only for a page with no text."""
    doc = pdfium.PdfDocument(pdf)
    try:
        pages: list[dict[str, object]] = []
        for index in range(len(doc)):
            page = doc[index]
            try:
                textpage = page.get_textpage()
                try:
                    text = textpage.get_text_bounded()
                finally:
                    textpage.close()
                jpeg: str | None = None
                if not text.strip():
                    width, height = page.get_size()
                    scale = JPEG_LONG_EDGE / max(width, height)
                    bitmap = page.render(scale=scale)
                    image = bitmap.to_pil().convert("RGB")
                    if max(image.size) != JPEG_LONG_EDGE:
                        ratio = JPEG_LONG_EDGE / max(image.size)
                        image = image.resize(
                            (round(image.size[0] * ratio), round(image.size[1] * ratio))
                        )
                    out = io.BytesIO()
                    image.save(out, format="JPEG", quality=85)
                    jpeg = base64.b64encode(out.getvalue()).decode()
                pages.append({"index": index, "text": text, "jpeg_base64": jpeg})
            finally:
                page.close()
        return pages
    finally:
        doc.close()


class Handler(BaseHTTPRequestHandler):
    server: Server
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: object) -> None:
        log.info("%s %s", self.address_string(), format % args)

    def _send(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, payload: object) -> None:
        self._send(status, json.dumps(payload).encode(), "application/json")

    def _payload(self) -> object:
        length = int(self.headers.get("content-length") or 0)
        if length > MAX_REQUEST_BYTES:
            raise BadRequest("request too large")
        raw = self.rfile.read(length) if length else b""
        try:
            return json.loads(raw)
        except ValueError as err:
            raise BadRequest("body is not JSON") from err

    def do_GET(self) -> None:
        if self.path == "/healthz":
            self._send(200, b"ok", "text/plain; charset=utf-8")
        else:
            self._json(404, {"error": "not_found"})

    def do_POST(self) -> None:
        config = self.server.config
        try:
            if self.path == "/fetch":
                self._json(200, self._fetch(config))
            elif self.path == "/pdf/pages":
                status, payload = self._pdf(config)
                self._json(status, payload)
            else:
                self._json(404, {"error": "not_found"})
        except BadRequest as err:
            self._json(400, {"error": "invalid_request", "detail": str(err)})
        except EgressUnavailable:
            self._json(503, {"error": "egress_unavailable"})
        except UpstreamFailed as err:
            self._json(502, {"error": err.reason, "detail": err.detail})

    def _fetch(self, config: Config) -> dict[str, object]:
        up = send_once(parse_fetch(self._payload()), config)
        return {
            "status": up.status,
            "headers": up.headers,
            "body_base64": base64.b64encode(up.body).decode(),
            "final_url": up.final_url,
            "elapsed_ms": up.elapsed_ms,
        }

    def _pdf(self, config: Config) -> tuple[int, dict[str, object]]:
        payload = self._payload()
        if not isinstance(payload, dict):
            raise BadRequest("body must be a JSON object")
        req = FetchRequest(
            url=_https_url(payload.get("url")),
            method="GET",
            headers={"accept": "application/pdf,*/*"},
            body=None,
            impersonate="chrome",
            cookies={},
            egress=_egress(payload.get("egress")),
            timeout_s=_timeout(payload.get("timeout_s"), PDF_TIMEOUT_S),
        )
        up = send_once(req, config)
        pages: list[dict[str, object]] = []
        if up.status == 200:
            try:
                pages = pdf_pages(up.body)
            except pdfium.PdfiumError as err:
                return 422, {"error": "not_pdf", "detail": str(err)}
        return 200, {
            "status": up.status,
            "sha256": hashlib.sha256(up.body).hexdigest(),
            "pdf_base64": base64.b64encode(up.body).decode(),
            "pages": pages,
        }


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address: tuple[str, int], config: Config) -> None:
        super().__init__(address, Handler)
        self.config = config


def create_server(host: str, port: int, config: Config) -> Server:
    return Server((host, port), config)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    config = Config(london_proxy_url=os.environ.get("LONDON_PROXY_URL") or None)
    server = create_server(HOST, PORT, config)
    log.info("basket-fetch listening on %s:%d", HOST, PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
