FROM python:3.12-slim
WORKDIR /app
COPY ingest/pyproject.toml /tmp/bench-ingest/pyproject.toml
RUN pip install --no-cache-dir /tmp/bench-ingest
COPY ingest/ /app/ingest/
COPY pilot/public_pilot_records.json pilot/task_fit_summaries.json /app/pilot/
USER 65532:65532
ENTRYPOINT ["python", "/app/ingest/ingest_pilot.py"]
CMD ["--validate-only"]
