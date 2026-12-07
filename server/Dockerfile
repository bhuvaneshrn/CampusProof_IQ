FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --system campusproof \
    && useradd --system --gid campusproof campusproof \
    && mkdir -p /app/uploads \
    && chown campusproof:campusproof /app/uploads
COPY --chown=campusproof:campusproof app ./app
COPY migrations ./migrations
COPY alembic.ini .
USER campusproof
EXPOSE 5000
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "5000", "--no-access-log"]
