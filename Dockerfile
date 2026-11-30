FROM python:3.12-slim-bookworm
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends gnucobol \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN python3 -m pip install --no-cache-dir -r requirements.txt
COPY . .
RUN python3 scripts/demo.py build
RUN groupadd --gid 10001 ledger \
    && useradd --uid 10001 --gid ledger --no-create-home ledger \
    && mkdir -p /app/data \
    && chown 10001:10001 /app/data
ENV LEDGER_DATA=/app/data
USER 10001:10001
ENTRYPOINT ["python3", "scripts/demo.py"]
CMD ["menu"]
