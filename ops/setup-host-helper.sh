#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run with sudo: sudo ./ops/setup-host-helper.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MERIDIAN_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
MERIDIAN_USER="${SUDO_USER:-$(stat -c '%U' "${MERIDIAN_DIR}")}"
MERIDIAN_GROUP="$(id -gn "${MERIDIAN_USER}")"

NODE_BIN="$(command -v node || true)"
if [[ -z "${NODE_BIN}" && -x "/home/${MERIDIAN_USER}/.local/node/bin/node" ]]; then
  NODE_BIN="/home/${MERIDIAN_USER}/.local/node/bin/node"
fi
if [[ -z "${NODE_BIN}" ]]; then
  echo "Could not locate node binary." >&2
  exit 1
fi

UNIT_SRC="${MERIDIAN_DIR}/ops/meridian-host-helper.service"
UNIT_DST="/etc/systemd/system/meridian-host-helper.service"

sed \
  -e "s|__NODE_BIN__|${NODE_BIN}|g" \
  -e "s|__MERIDIAN_DIR__|${MERIDIAN_DIR}|g" \
  -e "s|__MERIDIAN_GROUP__|${MERIDIAN_GROUP}|g" \
  "${UNIT_SRC}" > "${UNIT_DST}"

chmod 0644 "${UNIT_DST}"
systemctl daemon-reload
systemctl enable --now meridian-host-helper.service
systemctl status meridian-host-helper.service --no-pager -l
