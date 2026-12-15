FROM python:3.13-slim

WORKDIR /app
COPY --from=caddy:2.11.9-alpine /usr/bin/caddy /usr/local/bin/caddy
COPY Caddyfile ./
RUN PUBLIC_IP=192.0.2.1 APP_PORT=3010 caddy adapt --config /app/Caddyfile --validate >/dev/null
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY *.py ./
COPY static ./static

RUN useradd --system --uid 10001 monitor && mkdir /data && chown monitor /data
USER monitor
VOLUME /data

ENV MONITOR_DB_FILE=/data/monitor.sqlite \
    MONITOR_BIND=0.0.0.0 \
    MONITOR_PORT=3010 \
    PYTHONUNBUFFERED=1
EXPOSE 3010 8080 8443
CMD ["python", "app.py"]
