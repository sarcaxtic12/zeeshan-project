#!/usr/bin/env bash
# ==============================================================================
# Meridian V2 — Validated Systemd Unit Installer (/usr/local/sbin/meridian-install-unit)
# ==============================================================================
# Root-owned wrapper replacing passwordless wildcard `install -m 0644 *` sudoers.
# Strictly validates source path (repo ops/meridian.service), renders deploy
# parameters safely, enforces non-root User=/Group=, NoNewPrivileges=true, and
# labserver coexistence resource caps (MemoryMax=350M, CPUQuota=40%, Nice=10)
# before installing /etc/systemd/system/meridian.service.
# ==============================================================================

set -euo pipefail

DEST_UNIT="/etc/systemd/system/meridian.service"
CONFIG_FILE="/etc/meridian/deploy-unit.conf"

SRC_UNIT=""
HOST_VAL="127.0.0.1"
PORT_VAL="4100"
NODE_BIN="/usr/bin/node"
VALIDATE_ONLY=0

die() {
  printf '[meridian-install-unit] ERROR: %s\n' "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      [[ $# -ge 2 ]] || die "--host requires a value"
      HOST_VAL="$2"
      shift 2
      ;;
    --port)
      [[ $# -ge 2 ]] || die "--port requires a value"
      PORT_VAL="$2"
      shift 2
      ;;
    --node)
      [[ $# -ge 2 ]] || die "--node requires a value"
      NODE_BIN="$2"
      shift 2
      ;;
    --validate-only)
      VALIDATE_ONLY=1
      shift
      ;;
    -*)
      die "Unknown option: $1"
      ;;
    *)
      if [[ -n "${SRC_UNIT}" ]]; then
        die "Unexpected extra argument: $1"
      fi
      SRC_UNIT="$1"
      shift
      ;;
  esac
done

[[ -n "${SRC_UNIT}" ]] || die "Usage: meridian-install-unit <repo>/ops/meridian.service [--host H] [--port P] [--node PATH] [--validate-only]"

if (( VALIDATE_ONLY == 0 )) && [[ "${EUID}" -ne 0 ]]; then
  die "Must run as root (via sudo /usr/local/sbin/meridian-install-unit)."
fi

# Load root-owned deploy policy if installed by setup-github-runner.sh
ALLOWED_USER=""
ALLOWED_GROUP=""
ALLOWED_REPO_DIR=""

if [[ -f "${CONFIG_FILE}" ]]; then
  CFG_UID="$(stat -c '%u' "${CONFIG_FILE}")"
  CFG_MODE_DEC=$((8#$(stat -c '%a' "${CONFIG_FILE}")))
  if [[ "${CFG_UID}" -ne 0 ]] || (( (CFG_MODE_DEC & 022) != 0 )); then
    die "Refusing insecure config file ${CONFIG_FILE} (must be root-owned and non-writable by group/others)."
  fi
  while IFS='=' read -r k v; do
    case "${k}" in
      ALLOWED_USER) ALLOWED_USER="${v}" ;;
      ALLOWED_GROUP) ALLOWED_GROUP="${v}" ;;
      ALLOWED_REPO_DIR) ALLOWED_REPO_DIR="${v}" ;;
    esac
  done < "${CONFIG_FILE}"
fi

# 1. Validate source path is a regular non-symlink ops/meridian.service file
[[ -f "${SRC_UNIT}" && ! -L "${SRC_UNIT}" ]] || die "Source unit must be a regular non-symlink file: ${SRC_UNIT}"
SRC_REAL="$(readlink -f "${SRC_UNIT}")"
[[ "${SRC_REAL}" == */ops/meridian.service ]] || die "Source unit path must end with /ops/meridian.service (got: ${SRC_REAL})"

REPO_DIR="$(dirname "$(dirname "${SRC_REAL}")")"
if [[ -n "${ALLOWED_REPO_DIR}" ]]; then
  EXPECTED_SRC="$(readlink -f "${ALLOWED_REPO_DIR}")/ops/meridian.service"
  [[ "${SRC_REAL}" == "${EXPECTED_SRC}" ]] || die "Source unit path (${SRC_REAL}) does not match configured repo (${EXPECTED_SRC})."
fi

# 2. Resolve non-root runtime user & group
RUN_USER="${ALLOWED_USER:-${SUDO_USER:-}}"
if [[ -z "${RUN_USER}" && VALIDATE_ONLY -eq 1 ]]; then
  RUN_USER="$(id -un)"
fi
[[ -n "${RUN_USER}" ]] || die "Refusing install: could not determine non-root target user."
if [[ "${RUN_USER}" == "root" || "${RUN_USER}" == "0" ]]; then
  die "Refusing install: target User=root is forbidden."
fi
RUN_UID="$(id -u "${RUN_USER}" 2>/dev/null || true)"
[[ -n "${RUN_UID}" && "${RUN_UID}" != "0" ]] || die "Refusing install: target user '${RUN_USER}' is invalid or uid 0."

RUN_GROUP="${ALLOWED_GROUP:-$(id -gn "${RUN_USER}")}"
if [[ -z "${RUN_GROUP}" || "${RUN_GROUP}" == "root" || "${RUN_GROUP}" == "0" ]]; then
  die "Refusing install: target Group=root is forbidden."
fi

# 3. Validate deploy substitution parameters strictly
[[ "${HOST_VAL}" =~ ^[a-zA-Z0-9.:-]+$ ]] || die "Invalid --host value: ${HOST_VAL}"
[[ "${PORT_VAL}" =~ ^[0-9]+$ ]] && (( PORT_VAL >= 1 && PORT_VAL <= 65535 )) || die "Invalid --port value: ${PORT_VAL}"
[[ "${NODE_BIN}" =~ ^/[a-zA-Z0-9._/-]+/node$ ]] || die "Invalid --node path (must be an absolute path ending in /node): ${NODE_BIN}"
if (( VALIDATE_ONLY == 0 )); then
  [[ -x "${NODE_BIN}" && -f "${NODE_BIN}" ]] || die "Node binary is not executable: ${NODE_BIN}"
fi

# 4. Validate raw source template before rendering (catches hostile edits to ops/meridian.service)
validate_unit_contents() {
  local unit_file="$1"
  local enforce_rendered_user="$2"

  # Reject root user/group directives anywhere in the unit
  if grep -Eqi '^[[:space:]]*User[[:space:]]*=[[:space:]]*(root|0)[[:space:]]*$' "${unit_file}"; then
    die "Unit rejected: User=root / User=0 is forbidden."
  fi
  if grep -Eqi '^[[:space:]]*Group[[:space:]]*=[[:space:]]*(root|0)[[:space:]]*$' "${unit_file}"; then
    die "Unit rejected: Group=root / Group=0 is forbidden."
  fi

  # Reject dangerous privilege-escalation or hook directives
  if grep -Eqi '^[[:space:]]*(ExecStartPre|ExecStartPost|ExecStop|ExecStopPost|ExecReload|ExecCondition|RootDirectory|RootImage|AmbientCapabilities|CapabilityBoundingSet|DynamicUser|SupplementaryGroups)[[:space:]]*=' "${unit_file}"; then
    die "Unit rejected: contains forbidden systemd execution/capability directive."
  fi

  # Must contain exactly one User=, Group=, and ExecStart=
  local user_count group_count exec_count
  user_count="$(grep -Ec '^[[:space:]]*User=' "${unit_file}" || true)"
  group_count="$(grep -Ec '^[[:space:]]*Group=' "${unit_file}" || true)"
  exec_count="$(grep -Ec '^[[:space:]]*ExecStart=' "${unit_file}" || true)"
  [[ "${user_count}" -eq 1 ]] || die "Unit rejected: expected exactly one User= directive (found ${user_count})."
  [[ "${group_count}" -eq 1 ]] || die "Unit rejected: expected exactly one Group= directive (found ${group_count})."
  [[ "${exec_count}" -eq 1 ]] || die "Unit rejected: expected exactly one ExecStart= directive (found ${exec_count})."

  if [[ "${enforce_rendered_user}" == "1" ]]; then
    grep -Fxq "User=${RUN_USER}" "${unit_file}" || die "Unit rejected: User= does not match allowed user (${RUN_USER})."
    grep -Fxq "Group=${RUN_GROUP}" "${unit_file}" || die "Unit rejected: Group= does not match allowed group (${RUN_GROUP})."
    grep -Fxq "ExecStart=${NODE_BIN} apps/backend/dist/index.js" "${unit_file}" || die "Unit rejected: ExecStart= does not match expected Meridian entrypoint."
  else
    # Verify template ExecStart has no systemd privilege prefixes (+, !, !!, @, -, :)
    if ! grep -Eq '^[[:space:]]*ExecStart=/[a-zA-Z0-9._/-]+/node apps/backend/dist/index\.js[[:space:]]*$' "${unit_file}"; then
      die "Unit rejected: ExecStart= must invoke node apps/backend/dist/index.js without privilege prefixes."
    fi
  fi

  # Enforce sandboxing and labserver coexistence caps
  grep -Eq '^[[:space:]]*NoNewPrivileges=true[[:space:]]*$' "${unit_file}" || die "Unit rejected: missing NoNewPrivileges=true."
  grep -Eq '^[[:space:]]*PrivateTmp=true[[:space:]]*$' "${unit_file}" || die "Unit rejected: missing PrivateTmp=true."
  grep -Eq '^[[:space:]]*ProtectSystem=full[[:space:]]*$' "${unit_file}" || die "Unit rejected: missing ProtectSystem=full."
  grep -Eq '^[[:space:]]*MemoryMax=350M[[:space:]]*$' "${unit_file}" || die "Unit rejected: missing coexistence cap MemoryMax=350M."
  grep -Eq '^[[:space:]]*CPUQuota=40%[[:space:]]*$' "${unit_file}" || die "Unit rejected: missing coexistence cap CPUQuota=40%."
  grep -Eq '^[[:space:]]*Nice=10[[:space:]]*$' "${unit_file}" || die "Unit rejected: missing coexistence cap Nice=10."
}

validate_unit_contents "${SRC_REAL}" "0"

TMP_UNIT="$(mktemp)"
trap 'rm -f "${TMP_UNIT}"' EXIT

ENV_FILE="${REPO_DIR}/.env"
sed \
  -e "s|^Documentation=.*|Documentation=file://${REPO_DIR}/README.md|" \
  -e "s|^User=.*|User=${RUN_USER}|" \
  -e "s|^Group=.*|Group=${RUN_GROUP}|" \
  -e "s|^WorkingDirectory=.*|WorkingDirectory=${REPO_DIR}|" \
  -e "s|^Environment=HOST=.*|Environment=HOST=${HOST_VAL}|" \
  -e "s|^Environment=PORT=.*|Environment=PORT=${PORT_VAL}|" \
  -e "s|^EnvironmentFile=.*|EnvironmentFile=-${ENV_FILE}|" \
  -e "s|^ExecStart=.*|ExecStart=${NODE_BIN} apps/backend/dist/index.js|" \
  "${SRC_REAL}" > "${TMP_UNIT}"

validate_unit_contents "${TMP_UNIT}" "1"

if (( VALIDATE_ONLY == 1 )); then
  printf '[meridian-install-unit] Validation passed for %s (User=%s, Group=%s).\n' "${SRC_REAL}" "${RUN_USER}" "${RUN_GROUP}"
  exit 0
fi

install -o root -g root -m 0644 "${TMP_UNIT}" "${DEST_UNIT}"
printf '[meridian-install-unit] Installed validated unit to %s.\n' "${DEST_UNIT}"
