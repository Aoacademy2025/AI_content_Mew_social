# syntax=docker/dockerfile:1.7
# check=skip=InvalidBaseImagePlatform
FROM pytorch/pytorch:2.6.0-cuda12.4-cudnn9-runtime@sha256:77f17f843507062875ce8be2a6f76aa6aa3df7f9ef1e31d9d7432f4b0f563dee AS builder

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
COPY requirements.txt MODEL_MANIFEST.json ./
RUN python -m venv --system-site-packages /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

RUN /opt/venv/bin/python - <<'PY'
import hashlib
import json
from pathlib import Path
from huggingface_hub import snapshot_download

manifest = json.loads(Path("/build/MODEL_MANIFEST.json").read_text(encoding="utf-8"))
allow = [item["path"].split("/", 1)[1] for item in manifest["artifacts"]]

snapshot_download(
    repo_id=manifest["model_id"],
    revision=manifest["source_revision"],
    local_dir="/opt/models/wav2vec2-large-xlsr-53-th",
    allow_patterns=allow,
)
PY

RUN find /opt/models -type d -name .cache -prune -exec rm -rf {} + \
    && /opt/venv/bin/python - <<'PY'
import hashlib
import json
from pathlib import Path

root = Path("/opt/models")
manifest = json.loads(Path("/build/MODEL_MANIFEST.json").read_text(encoding="utf-8"))
expected = {artifact["path"] for artifact in manifest["artifacts"]}
present = {str(path.relative_to(root)) for path in root.rglob("*") if path.is_file()}
assert present == expected, sorted(present ^ expected)
for artifact in manifest["artifacts"]:
    path = root / artifact["path"]
    assert path.stat().st_size == artifact["size"], artifact["path"]
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(1024 * 1024):
            digest.update(block)
    assert digest.hexdigest() == artifact["sha256"], artifact["path"]
PY

FROM pytorch/pytorch:2.6.0-cuda12.4-cudnn9-runtime@sha256:77f17f843507062875ce8be2a6f76aa6aa3df7f9ef1e31d9d7432f4b0f563dee AS runtime

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/opt/venv/bin:$PATH \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    HF_DATASETS_OFFLINE=1 \
    HF_HOME=/opt/models/.offline-hf-home \
    TORCH_HOME=/opt/models/.offline-torch-home \
    XDG_CACHE_HOME=/tmp/subtitle-align-cache \
    SUBTITLE_ALIGN_MANIFEST_PATH=/app/MODEL_MANIFEST.json \
    SUBTITLE_ALIGN_MODELS_ROOT=/opt/models \
    SUBTITLE_ALIGN_EAGER_LOAD=1 \
    RUNPOD_LOG_LEVEL=INFO

LABEL org.opencontainers.image.source="https://github.com/Aoacademy2025/AI_content_Mew_social" \
      org.opencontainers.image.licenses="CC-BY-SA-4.0" \
      org.opencontainers.image.base.digest="sha256:77f17f843507062875ce8be2a6f76aa6aa3df7f9ef1e31d9d7432f4b0f563dee"

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ca-certificates \
       libsndfile1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 --shell /usr/sbin/nologin worker \
    && install -d -o worker -g worker -m 0700 /tmp/subtitle-align-cache

COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /opt/models /opt/models
WORKDIR /app
COPY --chown=worker:worker \
    handler.py MODEL_MANIFEST.json THIRD_PARTY_NOTICES.md README.md \
    /app/

RUN test "$(sha256sum /app/MODEL_MANIFEST.json | cut -d' ' -f1)" = "5fd4ecd7b56734832e19d5e44c0ab200935b10dfcc9952f57c5b2418ef01fe0e" \
    && ! find /app /opt/models /opt/venv -type d -name .git -print -quit | grep -q . \
    && /opt/venv/bin/python -c "import handler; assert handler.EXPECTED_MODEL_MANIFEST_SHA256 == '5fd4ecd7b56734832e19d5e44c0ab200935b10dfcc9952f57c5b2418ef01fe0e'"

USER worker
CMD ["python", "-u", "/app/handler.py"]
