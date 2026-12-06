#!/usr/bin/env python3
"""Measure YOUR real database latency (what the simulated benchmark assumed).   Run from the server folder:  python tools/db_latency.py
Prints timings only - never the connection string, host credentials or any data."""
import os, statistics, sys, time
from pathlib import Path
from urllib.parse import urlparse

import psycopg2
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
url = (os.getenv("DATABASE_URL") or "").strip()
if not url:
    sys.exit("DATABASE_URL is not set (SQLite mode): nothing to measure.")
host = urlparse(url).hostname or ""
print(f"host type : {'Neon POOLED endpoint (-pooler)' if '-pooler' in host else 'direct endpoint'}  | region hint: {next((p for p in host.split('.') if p.startswith(('aws-', 'azure-')) or '-' in p and p.split('-')[0] in ('us', 'eu', 'ap', 'sa', 'ca', 'me', 'af')), 'unknown')}")
t = time.perf_counter(); conn = psycopg2.connect(url, connect_timeout=15); first_connect = time.perf_counter() - t
conn.autocommit = True; cur = conn.cursor()
t = time.perf_counter(); cur.execute("SELECT 1"); first_query = time.perf_counter() - t
rtts = []
for _ in range(20):
    t = time.perf_counter(); cur.execute("SELECT 1"); cur.fetchall(); rtts.append((time.perf_counter() - t) * 1000)
conns = []
for _ in range(3):
    t = time.perf_counter(); c2 = psycopg2.connect(url, connect_timeout=15); conns.append((time.perf_counter() - t) * 1000); c2.close()
print(f"new connection (cold/first) : {first_connect * 1000:7.0f} ms   <- includes Neon compute wake-up if it was suspended")
print(f"new connection (warm)       : {statistics.median(conns):7.0f} ms (median of 3)")
print(f"first query on connection   : {first_query * 1000:7.0f} ms")
print(f"round trip SELECT 1         : {statistics.median(rtts):7.0f} ms median, {sorted(rtts)[int(len(rtts) * .95) - 1]:.0f} ms p95  (20 samples)")
print("\nRule of thumb: dashboard cost ~= (number of queries) x (round trip). If the round trip is > 100 ms, the database region is far from this server.")
conn.close()