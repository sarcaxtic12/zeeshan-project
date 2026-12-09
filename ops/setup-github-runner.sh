#!/usr/bin/env bash
# ==============================================================================
# Meridian V2 — Ubuntu Laptop GitHub Actions Self-Hosted Runner Bootstrap
# ==============================================================================
# Installs the official GitHub Actions Linux x64 runner under ~/actions-runner,
# registers it with labels `meridian-laptop`, installs it as a systemd service
# with low CPU/RAM priority (Nice=10, MemoryMax=300M), and grants scoped
# passwordless sudo strictly for meridian.service deployment reloads.
#
# Usage:
#   ./ops/setup-github-runner.sh --repo https://github.com/OWNER/REPO --token <REG_TOKEN>
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MERIDIAN_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

REPO_URL=""
REG_TOKEN=""
RUNNER_NAME="$(hostname)-meridian"
RUNNER_DIR="${HOME}/actions-runner"
RUNNER_VERSION=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      REPO_URL="$2"
      shift 2
      ;;
    --token)
      REG_TOKEN="$2"
      shift 2
      ;;
    --name)
      RUNNER_NAME="$2"
      shift 2
      ;;
    --dir)
      RUNNER_DIR="$2"
      shift 2
      ;;
    --version)
      RUNNER_VERSION="$2"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "${REPO_URL}" || -z "${REG_TOKEN}" ]]; then
  echo "Usage: $0 --repo https://github.com/OWNER/REPO --token <RUNNER_REG_TOKEN>" >&2
  exit 1
fi

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64) RUNNER_ARCH="x64" ;;
  aarch64|arm64) RUNNER_ARCH="arm64" ;;
  *)
    echo "Unsupported architecture: ${ARCH}" >&2
    exit 1
    ;;
esac

mkdir -p "${RUNNER_DIR}"
cd "${RUNNER_DIR}"

if [[ ! -x "${RUNNER_DIR}/config.sh" ]]; then
  if [[ -z "${RUNNER_VERSION}" ]]; then
    RUNNER_VERSION="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | grep -oE '"tag_name":\s*"v[^"]+"' | head -n 1 | sed -E 's/.*"v([^"]+)".*/\1/')"
  fi
  TARBALL="actions-runner-linux-${RUNNER_ARCH}-${RUNNER_VERSION}.tar.gz"
  URL="https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/${TARBALL}"
  echo "[runner-setup] Downloading ${URL}..."
  curl -fsSL -o "${TARBALL}" "${URL}"
  tar xzf "${TARBALL}"
  rm -f "${TARBALL}"
fi

if [[ -f "${RUNNER_DIR}/.runner" ]]; then
  echo "[runner-setup] Runner already configured in ${RUNNER_DIR}; skipping config.sh."
else
  echo "[runner-setup] Configuring runner '${RUNNER_NAME}' with label 'meridian-laptop'..."
  ./config.sh \
    --unattended \
    --url "${REPO_URL}" \
    --token "${REG_TOKEN}" \
    --name "${RUNNER_NAME}" \
    --labels "meridian-laptop" \
    --replace
fi

echo "[runner-setup] Installing systemd service..."
sudo ./svc.sh install "$(id -un)" || true

# Enforce labserver coexistence limits (Nice=10, MemoryMax=300M) on the runner unit
RUNNER_SERVICE=""
if [[ -f "${RUNNER_DIR}/.service" ]]; then
  RUNNER_SERVICE="$(tr -d '[:space:]' < "${RUNNER_DIR}/.service")"
fi
if [[ -z "${RUNNER_SERVICE}" ]]; then
  RUNNER_SERVICE="$(find /etc/systemd/system -maxdepth 1 -name 'actions.runner.*.service' -printf '%f\n' 2>/dev/null | head -n 1 || true)"
fi

if [[ -n "${RUNNER_SERVICE}" ]]; then
  DROPIN_DIR="/etc/systemd/system/${RUNNER_SERVICE}.d"
  echo "[runner-setup] Writing coexistence drop-in (${DROPIN_DIR}/coexistence.conf)..."
  sudo install -d -o root -g root -m 0755 "${DROPIN_DIR}"
  sudo tee "${DROPIN_DIR}/coexistence.conf" >/dev/null <<'EOF'
[Service]
Nice=10
MemoryMax=300M
IOSchedulingClass=best-effort
IOSchedulingPriority=6
EOF
  sudo chown root:root "${DROPIN_DIR}/coexistence.conf"
  sudo chmod 0644 "${DROPIN_DIR}/coexistence.conf"
  sudo systemctl daemon-reload
else
  echo "[runner-setup] WARNING: Could not detect actions.runner.*.service unit to write coexistence.conf." >&2
fi

echo "[runner-setup] Starting systemd service..."
sudo ./svc.sh start || true
if [[ -n "${RUNNER_SERVICE}" ]]; then
  sudo systemctl restart "${RUNNER_SERVICE}" || true
fi

# Install root-owned validated unit installer wrapper (replaces wildcard sudo install)
RUN_USER="$(id -un)"
RUN_GROUP="$(id -gn)"
INSTALL_UNIT_SRC="${MERIDIAN_DIR}/ops/meridian-install-unit.sh"
INSTALL_UNIT_DST="/usr/local/sbin/meridian-install-unit"
DEPLOY_CONF_DIR="/etc/meridian"
DEPLOY_CONF_FILE="${DEPLOY_CONF_DIR}/deploy-unit.conf"

if [[ ! -f "${INSTALL_UNIT_SRC}" ]]; then
  echo "[runner-setup] ERROR: Missing unit installer wrapper at ${INSTALL_UNIT_SRC}" >&2
  exit 1
fi

echo "[runner-setup] Installing root-owned unit validator wrapper (${INSTALL_UNIT_DST})..."
sudo install -d -o root -g root -m 0755 /usr/local/sbin "${DEPLOY_CONF_DIR}"
sudo install -o root -g root -m 0755 "${INSTALL_UNIT_SRC}" "${INSTALL_UNIT_DST}"
sudo tee "${DEPLOY_CONF_FILE}" >/dev/null <<EOF
ALLOWED_USER=${RUN_USER}
ALLOWED_GROUP=${RUN_GROUP}
ALLOWED_REPO_DIR=${MERIDIAN_DIR}
EOF
sudo chown root:root "${DEPLOY_CONF_FILE}"
sudo chmod 0644 "${DEPLOY_CONF_FILE}"

# Grant scoped passwordless sudo ONLY for the validated Meridian unit wrapper & reloads
SUDOERS_FILE="/etc/sudoers.d/meridian-deploy"
echo "[runner-setup] Configuring scoped sudoers (${SUDOERS_FILE}) for passwordless CI deploys..."
sudo tee "${SUDOERS_FILE}" >/dev/null <<EOF
${RUN_USER} ALL=(root) NOPASSWD: /usr/local/sbin/meridian-install-unit *
${RUN_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl daemon-reload
${RUN_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl enable meridian.service
${RUN_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart meridian.service
${RUN_USER} ALL=(root) NOPASSWD: /bin/systemctl daemon-reload
${RUN_USER} ALL=(root) NOPASSWD: /bin/systemctl enable meridian.service
${RUN_USER} ALL=(root) NOPASSWD: /bin/systemctl restart meridian.service
EOF
sudo chmod 0440 "${SUDOERS_FILE}"
sudo visudo -cf "${SUDOERS_FILE}"

echo "[runner-setup] Done! Runner status:"
sudo ./svc.sh status || true
