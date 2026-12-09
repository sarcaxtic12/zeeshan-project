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

NODE_BIN="/usr/bin/node"
if [[ ! -x "${NODE_BIN}" ]]; then
  echo "ERROR: System Node.js binary not found at ${NODE_BIN}." >&2
  echo "Install Node.js 22+ system-wide at /usr/bin/node; refusing user-home/nvm binaries for a root systemd service." >&2
  exit 1
fi

NODE_REAL="$(readlink -f "${NODE_BIN}")"
NODE_UID="$(stat -c '%u' "${NODE_REAL}")"
NODE_MODE_OCTAL="$(stat -c '%a' "${NODE_REAL}")"
NODE_MODE_DEC=$((8#${NODE_MODE_OCTAL}))

if [[ "${NODE_REAL}" == /home/* || "${NODE_REAL}" == *"/.nvm/"* || "${NODE_REAL}" == *"/.local/"* ]]; then
  echo "ERROR: Refusing user-home/nvm Node binary (${NODE_REAL}) for root meridian-host-helper.service." >&2
  exit 1
fi
if [[ "${NODE_UID}" -ne 0 ]]; then
  echo "ERROR: ${NODE_REAL} must be owned by root (uid=0, found uid=${NODE_UID})." >&2
  exit 1
fi
if (( (NODE_MODE_DEC & 022) != 0 )); then
  echo "ERROR: ${NODE_REAL} must not be group- or world-writable (mode=${NODE_MODE_OCTAL})." >&2
  exit 1
fi

HELPER_SRC="${MERIDIAN_DIR}/ops/meridian-host-helper.mjs"
HELPER_DIR="/usr/local/libexec/meridian"
HELPER_DST="${HELPER_DIR}/meridian-host-helper.mjs"

if [[ ! -f "${HELPER_SRC}" ]]; then
  echo "ERROR: Missing helper source at ${HELPER_SRC}." >&2
  exit 1
fi

install -d -o root -g root -m 0755 "${HELPER_DIR}"
install -o root -g root -m 0755 "${HELPER_SRC}" "${HELPER_DST}"

FAN_BIN="/usr/local/bin/dell-bios-fan-control"
if [[ -e "${FAN_BIN}" ]]; then
  FAN_REAL="$(readlink -f "${FAN_BIN}")"
  FAN_UID="$(stat -c '%u' "${FAN_REAL}")"
  FAN_MODE_OCTAL="$(stat -c '%a' "${FAN_REAL}")"
  FAN_MODE_DEC=$((8#${FAN_MODE_OCTAL}))
  if [[ "${FAN_UID}" -ne 0 ]] || (( (FAN_MODE_DEC & 022) != 0 )); then
    echo "WARNING: ${FAN_BIN} exists but is not safely root-owned 0755 (uid=${FAN_UID}, mode=${FAN_MODE_OCTAL}). Fan control will refuse to run until fixed." >&2
  fi
fi

UNIT_SRC="${MERIDIAN_DIR}/ops/meridian-host-helper.service"
UNIT_DST="/etc/systemd/system/meridian-host-helper.service"

sed \
  -e "s|__MERIDIAN_GROUP__|${MERIDIAN_GROUP}|g" \
  "${UNIT_SRC}" > "${UNIT_DST}"

chown root:root "${UNIT_DST}"
chmod 0644 "${UNIT_DST}"
systemctl daemon-reload
systemctl enable --now meridian-host-helper.service
systemctl status meridian-host-helper.service --no-pager -l
