#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
PLUGIN_SRC="${REPO_DIR}/agy-plugin/local-subagents"
PLUGIN_DST="${HOME}/.gemini/config/plugins/local-subagents"
STATUSLINE_DST="${HOME}/.config/agy-local-subagents/statusline.mjs"

mkdir -p "${PLUGIN_DST}" "${HOME}/.config/agy-local-subagents"

cp -r "${PLUGIN_SRC}/." "${PLUGIN_DST}/"
cp "${PLUGIN_SRC}/scripts/statusline.mjs" "${STATUSLINE_DST}"
chmod +x "${STATUSLINE_DST}" "${PLUGIN_DST}/scripts/statusline.mjs"

echo "Installed agy plugin to: ${PLUGIN_DST}"
echo "Installed statusLine script to: ${STATUSLINE_DST}"
echo ""
echo "To enable the live local-subagents breakdown in agy CLI, add this to ~/.gemini/antigravity-cli/settings.json:"
cat <<EOF
{
  "statusLine": {
    "type": "command",
    "command": "node ${STATUSLINE_DST}",
    "stack_with_default": true,
    "enabled": true
  }
}
EOF
