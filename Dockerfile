FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MAP_ENGINE_HOST=0.0.0.0 \
    PORT=8000

WORKDIR /app

COPY server.py .
COPY static ./static

USER 10001:10001

EXPOSE 8000

CMD ["python", "server.py"]
