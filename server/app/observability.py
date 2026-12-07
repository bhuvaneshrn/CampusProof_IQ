import json
import logging
import time
from datetime import datetime, timezone
from uuid import uuid4

from prometheus_client import CollectorRegistry, Counter, Histogram

registry = CollectorRegistry()

REQUESTS = Counter("campusproof_http_requests_total", "HTTP requests", ["method", "route", "status"], registry=registry)
LATENCY = Histogram("campusproof_http_duration_seconds", "HTTP request duration", ["method", "route"], registry=registry)
log = logging.getLogger("campusproof.http")


class JsonFormatter(logging.Formatter):
    def format(self, record):
        payload = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "severity": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            **getattr(record, "fields", {}),
        }
        if record.exc_info:
            payload["exception_type"] = record.exc_info[0].__name__
        return json.dumps(payload)


def configure_logging():
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)


async def observe_request(request, call_next):
    request_id = str(uuid4())
    started = time.perf_counter()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        response.headers["X-Request-ID"] = request_id
        return response
    finally:
        # Newer FastAPI releases store prefixes in the effective route context.
        context = request.scope.get("fastapi", {}).get("effective_route_context")
        route = getattr(context or request.scope.get("route"), "path", "unmatched")
        if route not in ("/metrics", "/api/health", "/api/ready"):
            method = request.method if request.method in {"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"} else "OTHER"
            duration = time.perf_counter() - started
            REQUESTS.labels(method, route, status).inc()
            LATENCY.labels(method, route).observe(duration)
            log.info("HTTP request", extra={"fields": {
                "request_id": request_id, "method": method, "route": route,
                "status": status, "duration_ms": round(duration * 1000, 2),
            }})
