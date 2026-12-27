# The hosted agent: a Python service that starts the MCP server, which runs on Node.js.
FROM node:24-slim AS server
WORKDIR /app/mcp-server
COPY mcp-server/package.json mcp-server/package-lock.json ./
RUN npm ci --omit=dev

FROM python:3.13-slim
COPY --from=server /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY agent/requirements.txt agent/
RUN pip install --no-cache-dir -r agent/requirements.txt
COPY --from=server /app/mcp-server/node_modules mcp-server/node_modules
COPY mcp-server/package.json mcp-server/
COPY mcp-server/src mcp-server/src
COPY scripts/read_case.py scripts/
COPY agent/*.py agent/
RUN useradd --no-create-home desk
USER desk
ENV PYTHONUNBUFFERED=1
CMD ["sh", "-c", "exec uvicorn service:app --app-dir agent --host 0.0.0.0 --port ${PORT:-8000}"]
