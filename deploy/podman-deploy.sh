#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
IMAGE_NAME="${IMAGE_NAME:-localhost/agy-local-subagents:latest}"
CONTAINER_NAME="${CONTAINER_NAME:-agy-local-subagents}"
MCP_PORT="${MCP_PORT:-3845}"

mkdir -p "${HOME}/.config/agy-local-subagents/sessions" \
         "${HOME}/.config/agy-local-subagents/tools/bin" \
         "${HOME}/.config/agy-local-subagents/tools/venvs"

echo "[1/3] Building ${IMAGE_NAME} with podman..."
podman build -t "${IMAGE_NAME}" -f "${REPO_DIR}/Containerfile" "${REPO_DIR}"

echo "[2/3] Replacing existing container ${CONTAINER_NAME} (if any)..."
podman rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true

MOUNT_ARGS=(
  -v "${HOME}/.config/opencode:/root/.config/opencode:ro"
  -v "${HOME}/.config/agy-local-subagents:/root/.config/agy-local-subagents:rw"
  -v "${HOME}:${HOME}:rw"
)
if [[ -d "/mnt/c/Users" ]]; then
  MOUNT_ARGS+=(-v "/mnt/c/Users:/mnt/c/Users:rw")
fi

ENV_ARGS=(
  -e "MCP_TRANSPORT=http"
  -e "MCP_HOST=127.0.0.1"
  -e "MCP_PORT=${MCP_PORT}"
  -e "OPENCODE_CONFIG_DIR=/root/.config/opencode"
  -e "AGY_TOOL_WORKSPACE=/root/.config/agy-local-subagents/tools"
)
EXTRA_PATH_PARTS=()
if [[ -d "${HOME}/.local/bin" ]]; then
  EXTRA_PATH_PARTS+=("${HOME}/.local/bin")
fi
if [[ -d "${HOME}/.local/share/aws-cli/v2/current/bin" ]]; then
  EXTRA_PATH_PARTS+=("${HOME}/.local/share/aws-cli/v2/current/bin")
fi
if (( ${#EXTRA_PATH_PARTS[@]} > 0 )); then
  IFS=":" ; ENV_ARGS+=(-e "AGY_EXTRA_PATH=${EXTRA_PATH_PARTS[*]}") ; unset IFS
fi
if [[ -f "${HOME}/.kube/config" ]]; then
  ENV_ARGS+=(-e "KUBECONFIG=${HOME}/.kube/config")
fi

echo "[3/3] Starting ${CONTAINER_NAME} on http://127.0.0.1:${MCP_PORT}/mcp ..."
podman run -d \
  --name "${CONTAINER_NAME}" \
  --network=host \
  --restart=unless-stopped \
  "${ENV_ARGS[@]}" \
  "${MOUNT_ARGS[@]}" \
  "${IMAGE_NAME}"

echo "Waiting for health check..."
for _ in $(seq 1 15); do
  if curl -sf "http://127.0.0.1:${MCP_PORT}/health" >/dev/null; then
    echo "Deployed successfully:"
    curl -s "http://127.0.0.1:${MCP_PORT}/health"
    echo
    exit 0
  fi
  sleep 1
done

echo "Container failed health check. Logs:" >&2
podman logs "${CONTAINER_NAME}" >&2
exit 1
