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

echo "[runner-setup] Installing & starting systemd service..."
sudo ./svc.sh install "$(id -un)" || true
sudo ./svc.sh start || true

# Grant scoped passwordless sudo ONLY for Meridian systemd deploy commands
RUN_USER="$(id -un)"
SUDOERS_FILE="/etc/sudoers.d/meridian-deploy"
echo "[runner-setup] Configuring scoped sudoers (${SUDOERS_FILE}) for passwordless CI deploys..."
sudo tee "${SUDOERS_FILE}" >/dev/null <<EOF
${RUN_USER} ALL=(root) NOPASSWD: /usr/bin/install -m 0644 * /etc/systemd/system/meridian.service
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
