import asyncio
import logging
import os
from time import perf_counter

from celery import Celery
from celery.signals import setup_logging
from dotenv import load_dotenv

from .auth import load_active_user
from .db import BASE_DIR
from .observability import configure_logging
from .services.github import analyze_github_repository, record_github_verification

load_dotenv(BASE_DIR / ".env")
log = logging.getLogger(__name__)
JOB_TTL_SECONDS = 900


@setup_logging.connect
def setup_worker_logging(**kwargs):
    configure_logging()
    logging.getLogger("celery.app.trace").setLevel(logging.WARNING)


queue = Celery("campusproof")
queue.conf.update(
    broker_url=os.getenv("CELERY_BROKER_URL"),
    result_backend=os.getenv("CELERY_RESULT_BACKEND"),
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    result_expires=JOB_TTL_SECONDS,
    task_time_limit=180,
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    broker_connection_timeout=3,
    task_publish_retry=False,
    redis_socket_timeout=3,
    redis_socket_connect_timeout=3,
)


@queue.task
def analyze_repository(repo_url, username, user_id):
    started = perf_counter()
    try:
        actor = load_active_user(user_id)
        analysis = asyncio.run(analyze_github_repository(repo_url, username))
        record_github_verification(analysis, actor)
        log.info("GitHub analysis completed", extra={"fields": {
            "duration_ms": round((perf_counter() - started) * 1000, 2),
        }})
        return {"analysis": analysis}
    except ValueError as error:
        return {"error": str(error), "status": 400}
    except Exception as error:
        log.error("GitHub analysis failed (%s)", type(error).__name__)
        return {"error": "GitHub analysis could not be completed.", "status": 502}
