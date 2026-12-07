import json
import logging
import os
from functools import lru_cache

from redis import Redis, RedisError

log = logging.getLogger(__name__)


@lru_cache
def redis_client():
    url = os.getenv("REDIS_URL")
    return Redis.from_url(url, decode_responses=True, socket_timeout=2, socket_connect_timeout=2) if url else None


def cache_get(key):
    client = redis_client()
    if client is not None:
        try:
            value = client.get(f"campusproof:cache:{key}")
            return json.loads(value) if value else None
        except (RedisError, ValueError):
            log.warning("Redis cache read failed")


def cache_set(key, value, ttl):
    client = redis_client()
    if client is not None:
        try:
            client.set(f"campusproof:cache:{key}", json.dumps(value), ex=ttl)
        except RedisError:
            log.warning("Redis cache write failed")
