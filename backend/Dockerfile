FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements-runtime.txt ./
COPY wheelhouse/ /wheelhouse/
RUN pip install --no-index --find-links=/wheelhouse -r requirements-runtime.txt \
    && rm -rf /wheelhouse

COPY . ./
RUN mkdir -p /app/staticfiles \
    && addgroup --system app \
    && adduser --system --ingroup app --home /home/app app \
    && chown -R app:app /app

COPY docker-entrypoint.sh /usr/local/bin/vyapardesk-entrypoint
RUN chmod 0555 /usr/local/bin/vyapardesk-entrypoint

USER app
EXPOSE 8000
ENTRYPOINT ["/usr/local/bin/vyapardesk-entrypoint"]
