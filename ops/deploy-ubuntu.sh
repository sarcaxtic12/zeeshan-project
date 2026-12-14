#!/usr/bin/env bash
# ==============================================================================
# Meridian V2 — Idempotent Ubuntu Deploy & systemd Reload Helper
# ==============================================================================
# Usage:
#   ./ops/deploy-ubuntu.sh [options]
#
# Options:
#   --backfill              Run --force 5-year real Yahoo OHLCV backfill
#   --no-pull               Skip `git pull --ff-only`
#   --no-service            Build & backup only; skip systemd install/reload
#   --user-service          Install as `systemd --user` unit instead of system unit
#   --port <port>           Override backend port (default: .env PORT or 4100)
#   --tailscale-port <port> Tailscale Serve HTTPS port shown in reminder (default: 8443)
#   -h, --help              Show this help message
# ==============================================================================

set -euo pipefail

export PATH="${HOME}/.local/node/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SERVICE_TEMPLATE="${REPO_DIR}/ops/meridian.service"
SERVICE_NAME="meridian.service"

RUN_BACKFILL=0
SKIP_PULL=0
SKIP_SERVICE=0
USER_SERVICE=0
CLI_PORT=""
TAILSCALE_PORT="8443"
MAX_DEPLOY_BACKUPS=7

usage() {
  cat <<'EOF'
Meridian V2 — Idempotent Ubuntu Deploy Helper

Usage:
  ./ops/deploy-ubuntu.sh [options]

Options:
  --backfill              Run --force 5-year Yahoo OHLCV backfill after build
  --no-pull               Skip git pull --ff-only
  --no-service            Build and backup only; skip systemd install/restart
  --user-service          Install into ~/.config/systemd/user/ instead of /etc/systemd/system/
  --port <port>           Override server PORT (default: .env PORT or 4100)
  --tailscale-port <port> HTTPS port for Tailscale Serve reminder (default: 8443)
  -h, --help              Show this help message
EOF
}

log() {
  printf '[meridian-deploy] %s\n' "$*"
}

warn() {
  printf '[meridian-deploy] WARNING: %s\n' "$*" >&2
}

die() {
  printf '[meridian-deploy] ERROR: %s\n' "$*" >&2
  exit 1
}

read_env_value() {
  local env_file="$1"
  local key="$2"
  local default_val="$3"
  if [[ ! -f "${env_file}" ]]; then
    printf '%s' "${default_val}"
    return 0
  fi

  local line val
  line="$(grep -E "^[[:space:]]*${key}=" "${env_file}" | tail -n 1 || true)"
  if [[ -z "${line}" ]]; then
    printf '%s' "${default_val}"
    return 0
  fi

  val="${line#*=}"
  # Trim leading/trailing whitespace and matching single/double quotes
  val="${val#"${val%%[![:space:]]*}"}"
  val="${val%"${val##*[![:space:]]}"}"
  if [[ ( "${val}" == \"*\" && "${val}" == *\" ) || ( "${val}" == \'*\' && "${val}" == *\' ) ]]; then
    val="${val:1:${#val}-2}"
  fi

  if [[ -n "${val}" ]]; then
    printf '%s' "${val}"
  else
    printf '%s' "${default_val}"
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --backfill)
      RUN_BACKFILL=1
      shift
      ;;
    --no-pull)
      SKIP_PULL=1
      shift
      ;;
    --no-service)
      SKIP_SERVICE=1
      shift
      ;;
    --user-service)
      USER_SERVICE=1
      shift
      ;;
    --port)
      [[ $# -ge 2 ]] || die "--port requires a numeric argument"
      CLI_PORT="$2"
      shift 2
      ;;
    --tailscale-port)
      [[ $# -ge 2 ]] || die "--tailscale-port requires a numeric argument"
      TAILSCALE_PORT="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1 (use --help for usage)"
      ;;
  esac
done

# 1. Verify Node.js >= 22 and npm
command -v node >/dev/null 2>&1 || die "node (>= 22.0.0) not found on PATH."
command -v npm >/dev/null 2>&1 || die "npm (>= 10.0.0) not found on PATH."

NODE_BIN="$(command -v node)"
NODE_VERSION="$(node -v)"
NODE_MAJOR="${NODE_VERSION#v}"
NODE_MAJOR="${NODE_MAJOR%%.*}"
if ! [[ "${NODE_MAJOR}" =~ ^[0-9]+$ ]] || (( NODE_MAJOR < 22 )); then
  die "Node.js >= 22.0.0 is required (found ${NODE_VERSION} at ${NODE_BIN})."
fi
log "Using Node.js ${NODE_VERSION} (${NODE_BIN}) in ${REPO_DIR}"

cd "${REPO_DIR}"

# 2. Ensure .env exists (seed from .env.example if missing)
ENV_FILE="${REPO_DIR}/.env"
if [[ ! -f "${ENV_FILE}" && -f "${REPO_DIR}/.env.example" ]]; then
  cp "${REPO_DIR}/.env.example" "${ENV_FILE}"
  warn "Created .env from .env.example — fill in GEMINI_API_KEY and PUBLIC_BASE_URL."
fi

HOST_VAL="$(read_env_value "${ENV_FILE}" "HOST" "127.0.0.1")"
PORT_VAL="${CLI_PORT:-$(read_env_value "${ENV_FILE}" "PORT" "4100")}"
SQLITE_RAW="$(read_env_value "${ENV_FILE}" "SQLITE_PATH" "./data/meridian.db")"
PUBLIC_BASE_URL_VAL="$(read_env_value "${ENV_FILE}" "PUBLIC_BASE_URL" "")"

if ! [[ "${PORT_VAL}" =~ ^[0-9]+$ ]] || (( PORT_VAL < 1 || PORT_VAL > 65535 )); then
  die "Invalid PORT value: ${PORT_VAL}"
fi
if ! [[ "${TAILSCALE_PORT}" =~ ^[0-9]+$ ]] || (( TAILSCALE_PORT < 1 || TAILSCALE_PORT > 65535 )); then
  die "Invalid --tailscale-port value: ${TAILSCALE_PORT}"
fi

if [[ "${SQLITE_RAW}" = /* ]]; then
  SQLITE_PATH="${SQLITE_RAW}"
else
  SQLITE_PATH="${REPO_DIR}/${SQLITE_RAW#./}"
fi

# 3. Pull latest commits cleanly (unless --no-pull)
if (( SKIP_PULL == 0 )) && [[ -d "${REPO_DIR}/.git" ]] && command -v git >/dev/null 2>&1; then
  if git diff --quiet && git diff --cached --quiet; then
    if git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1; then
      log "Pulling latest changes (git pull --ff-only)..."
      git pull --ff-only
    else
      log "No upstream tracking branch configured; skipping git pull."
    fi
  else
    warn "Local uncommitted changes detected; skipping git pull to avoid conflicts."
  fi
fi

# 4. Hot SQLite backup before build/migration if database exists
if [[ -f "${SQLITE_PATH}" ]]; then
  BACKUP_DIR="$(dirname "${SQLITE_PATH}")/backups"
  mkdir -p "${BACKUP_DIR}"
  TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
  BACKUP_FILE="${BACKUP_DIR}/meridian-deploy-${TIMESTAMP}.db"

  log "Running atomic SQLite hot backup (VACUUM INTO) -> ${BACKUP_FILE}"
  MERIDIAN_DB_PATH="${SQLITE_PATH}" MERIDIAN_BACKUP_PATH="${BACKUP_FILE}" \
    "${NODE_BIN}" -e '
      const { DatabaseSync } = require("node:sqlite");
      const dbPath = process.env.MERIDIAN_DB_PATH;
      const backupPath = process.env.MERIDIAN_BACKUP_PATH;
      const escaped = backupPath.replace(/'\''/g, "'\'''\''");
      const db = new DatabaseSync(dbPath, { timeout: 5000 });
      try {
        db.exec("PRAGMA busy_timeout = 5000;");
        db.exec(`VACUUM INTO '\''${escaped}'\''`);
      } finally {
        db.close();
      }
    '

  # Retain only the newest MAX_DEPLOY_BACKUPS deploy backups
  mapfile -t OLD_BACKUPS < <(ls -1t "${BACKUP_DIR}"/meridian-deploy-*.db 2>/dev/null | tail -n +"$((MAX_DEPLOY_BACKUPS + 1))" || true)
  if (( ${#OLD_BACKUPS[@]} > 0 )); then
    rm -f -- "${OLD_BACKUPS[@]}"
    log "Pruned ${#OLD_BACKUPS[@]} older deploy backup(s)."
  fi
else
  log "No existing SQLite DB at ${SQLITE_PATH}; skipping pre-deploy backup."
fi

# 5. Install workspace dependencies reproducibly from package-lock.json
log "Installing workspace dependencies (npm ci)..."
NODE_ENV=development npm ci --include=dev --no-audit --no-fund

# 6. Build all V2 workspaces in dependency order
log "Building @meridian/shared..."
npm run build -w @meridian/shared

log "Building @meridian/backend..."
npm run build -w @meridian/backend

log "Building @meridian/web..."
npm run build -w @meridian/web

[[ -f "${REPO_DIR}/apps/backend/dist/index.js" ]] || die "Build artifact missing: apps/backend/dist/index.js"
[[ -f "${REPO_DIR}/apps/web/dist/index.html" ]] || die "Build artifact missing: apps/web/dist/index.html"

# 7. Optional --force 5-year real Yahoo OHLCV backfill
if (( RUN_BACKFILL == 1 )); then
  log "Running --force 5-year real Yahoo Finance OHLCV backfill..."
  HAS_FORCE_SCRIPT="$("${NODE_BIN}" -e '
    const fs = require("node:fs");
    const pkg = JSON.parse(fs.readFileSync("./package.json", "utf8"));
    process.stdout.write(pkg.scripts && pkg.scripts["backfill:force"] ? "1" : "0");
  ')"
  if [[ "${HAS_FORCE_SCRIPT}" == "1" ]]; then
    npm run backfill:force
  else
    npm run backfill -w @meridian/backend -- --force
  fi
fi

# 8. Install & reload systemd service (unless --no-service)
if (( SKIP_SERVICE == 0 )); then
  if ! command -v systemctl >/dev/null 2>&1; then
    warn "systemctl not found; skipping meridian.service installation."
  elif [[ ! -f "${SERVICE_TEMPLATE}" ]]; then
    die "Missing service template at ${SERVICE_TEMPLATE}"
  else
    RUN_USER="$(id -un)"
    RUN_GROUP="$(id -gn)"
    TMP_UNIT="$(mktemp)"
    trap 'rm -f "${TMP_UNIT}"' EXIT

    sed \
      -e "s|^Documentation=.*|Documentation=file://${REPO_DIR}/README.md|" \
      -e "s|^User=.*|User=${RUN_USER}|" \
      -e "s|^Group=.*|Group=${RUN_GROUP}|" \
      -e "s|^WorkingDirectory=.*|WorkingDirectory=${REPO_DIR}|" \
      -e "s|^Environment=HOST=.*|Environment=HOST=${HOST_VAL}|" \
      -e "s|^Environment=PORT=.*|Environment=PORT=${PORT_VAL}|" \
      -e "s|^EnvironmentFile=.*|EnvironmentFile=-${ENV_FILE}|" \
      -e "s|^ExecStart=.*|ExecStart=${NODE_BIN} apps/backend/dist/index.js|" \
      "${SERVICE_TEMPLATE}" > "${TMP_UNIT}"

    if (( USER_SERVICE == 1 )); then
      # systemd --user units must not set User= / Group= or system-only sandboxing that needs root
      sed -i \
        -e '/^User=/d' \
        -e '/^Group=/d' \
        -e '/^ProtectSystem=/d' \
        -e '/^PrivateTmp=/d' \
        -e 's|^WantedBy=multi-user.target|WantedBy=default.target|' \
        "${TMP_UNIT}"

      USER_UNIT_DIR="${HOME}/.config/systemd/user"
      mkdir -p "${USER_UNIT_DIR}"
      install -m 0644 "${TMP_UNIT}" "${USER_UNIT_DIR}/${SERVICE_NAME}"
      log "Installed user unit to ${USER_UNIT_DIR}/${SERVICE_NAME}"

      systemctl --user daemon-reload
      systemctl --user enable "${SERVICE_NAME}"
      systemctl --user restart "${SERVICE_NAME}"
      log "Service status: $(systemctl --user is-active "${SERVICE_NAME}" || true)"
      log "Tip: run 'sudo loginctl enable-linger ${RUN_USER}' so user services stay up after logout."
    else
      SUDO_CMD=""
      if (( EUID != 0 )); then
        if command -v sudo >/dev/null 2>&1; then
          SUDO_CMD="sudo"
        else
          die "Installing /etc/systemd/system/${SERVICE_NAME} requires root or sudo (or pass --user-service)."
        fi
      fi

      if [[ -x "/usr/local/sbin/meridian-install-unit" ]]; then
        ${SUDO_CMD} /usr/local/sbin/meridian-install-unit \
          "${SERVICE_TEMPLATE}" \
          --host "${HOST_VAL}" \
          --port "${PORT_VAL}" \
          --node "${NODE_BIN}"
        log "Installed validated system unit via /usr/local/sbin/meridian-install-unit"
      else
        ${SUDO_CMD} install -m 0644 "${TMP_UNIT}" "/etc/systemd/system/${SERVICE_NAME}"
        log "Installed system unit to /etc/systemd/system/${SERVICE_NAME}"
      fi

      ${SUDO_CMD} systemctl daemon-reload
      ${SUDO_CMD} systemctl enable "${SERVICE_NAME}"
      ${SUDO_CMD} systemctl restart "${SERVICE_NAME}"
      log "Service status: $(systemctl is-active "${SERVICE_NAME}" || true)"
    fi

    # 9. Quick local health probe (non-zero exit on failure)
    PROBE_HOST="${HOST_VAL}"
    if [[ "${PROBE_HOST}" == "0.0.0.0" || "${PROBE_HOST}" == "::" ]]; then
      PROBE_HOST="127.0.0.1"
    fi
    HEALTH_URL="http://${PROBE_HOST}:${PORT_VAL}/api/health"
    log "Probing ${HEALTH_URL}..."
    HEALTH_OK=0
    for _ in $(seq 1 45); do
      if command -v curl >/dev/null 2>&1; then
        if curl -fsS --max-time 2 "${HEALTH_URL}" >/dev/null 2>&1; then
          HEALTH_OK=1
          break
        fi
      else
        if "${NODE_BIN}" -e 'fetch(process.argv[1], { signal: AbortSignal.timeout(2000) }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' "${HEALTH_URL}" >/dev/null 2>&1; then
          HEALTH_OK=1
          break
        fi
      fi
      sleep 1
    done
    if (( HEALTH_OK == 1 )); then
      log "Health check passed: ${HEALTH_URL}"
    else
      die "Health probe did not respond within 45s (${HEALTH_URL}). Inspect logs with: journalctl -u meridian -n 50 --no-pager"
    fi
  fi
fi

# 10. Post-deploy summary & Tailscale Serve reminder
cat <<EOF

================================================================================
  MERIDIAN V2 DEPLOY COMPLETE
================================================================================
  Local Server:    http://${HOST_VAL}:${PORT_VAL}
  Health Endpoint: http://${HOST_VAL}:${PORT_VAL}/api/health
  Resource Caps:   MemoryMax=2G | CPUQuota=40% | Nice=10 | Heap<=768M
  Logs:            journalctl -u meridian -f

  Private Tailscale HTTPS (Phone Home-Screen PWA, zero port collisions):
    tailscale serve --bg --https=${TAILSCALE_PORT} http://${HOST_VAL}:${PORT_VAL}
    tailscale serve status

EOF

if [[ -z "${PUBLIC_BASE_URL_VAL}" ]]; then
  cat <<EOF
  Reminder: Set PUBLIC_BASE_URL in ${ENV_FILE} to your Tailscale HTTPS URL
  (e.g. PUBLIC_BASE_URL=https://<laptop-name>.<tailnet>.ts.net:${TAILSCALE_PORT})
  for canonical remote PWA origin verification.
================================================================================
EOF
else
  cat <<EOF
  Public PWA URL:  ${PUBLIC_BASE_URL_VAL}
================================================================================
EOF
fi
