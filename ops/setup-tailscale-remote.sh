#!/usr/bin/env bash
# ==============================================================================
# Meridian V2 — Reproducible Tailscale HTTPS (Serve / Funnel) & 24/7 Setup
# ==============================================================================
# Configures zero-cost ($0/month) anywhere-in-the-world HTTPS access for
# Meridian V2 on Ubuntu (Ubuntu server) without conflicting with coexisting
# services (Pi-hole on 53/80/443, SSH on 4422, Samba on 139/445, Docker in
# ~/projects/*).
#
# Modes:
#   Default (private): `tailscale serve --bg --https=<HTTPS_PORT>` — tailnet
#                      devices only, Funnel explicitly OFF.
#   --funnel (public): `tailscale funnel --bg --https=<HTTPS_PORT>` — VPN-less
#                      browser HTTPS on port 8443 or 10000 (NEVER 443). Refuses
#                      to run unless SERVER_ACCESS_TOKEN is set in .env.
#
# What this script does (idempotently):
#   1. Installs Tailscale if missing and enables tailscaled.service on boot.
#   2. Ensures this machine is joined to your tailnet (prompts OAuth URL once).
#   3. Configures `tailscale serve` (default, Funnel OFF) OR `tailscale funnel`
#      (when --funnel is explicitly passed and SERVER_ACCESS_TOKEN is set).
#   4. Sets PUBLIC_BASE_URL=https://<node>.<tailnet>.ts.net:<HTTPS_PORT> in .env
#      (preserving chmod 600 & ownership) and restarts meridian.service.
#   5. Adds UFW coexistence rules on `tailscale0` (never touches 53/80/443/4422/
#      139/445, LAN 4100, or Docker ~/projects/*).
#   6. Applies 24/7 laptop reliability settings (ignore lid-close suspend, mask
#      sleep/hibernate targets, disable Wi-Fi power saving).
#
# Usage:
#   sudo bash ops/setup-tailscale-remote.sh [options]
#
# Options:
#   --port <port>         Local Meridian backend port (default: 4100)
#   --https-port <port>   Tailscale HTTPS port (default: 8443; --funnel allows 8443 or 10000)
#   --funnel              Enable public Tailscale Funnel (requires SERVER_ACCESS_TOKEN in .env)
#   --repo-dir <path>     Meridian repository directory (default: auto-detect)
#   --skip-power          Skip lid-close / sleep / Wi-Fi power hardening
#   --skip-ufw            Skip UFW firewall rule additions
#   -h, --help            Show this help message
# ==============================================================================

set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

APP_PORT="4100"
HTTPS_PORT="8443"
FUNNEL_MODE=0
REPO_DIR="${DEFAULT_REPO_DIR}"
SKIP_POWER=0
SKIP_UFW=0

usage() {
  cat <<'EOF'
Meridian V2 — Tailscale HTTPS (Private Serve or Public Funnel) & 24/7 Setup

Usage:
  sudo bash ops/setup-tailscale-remote.sh [options]

Options:
  --port <port>         Local Meridian backend port (default: 4100)
  --https-port <port>   Tailscale HTTPS port (default: 8443; --funnel allows 8443 or 10000)
  --funnel              Enable public Tailscale Funnel (requires SERVER_ACCESS_TOKEN in .env)
  --repo-dir <path>     Meridian repository path (default: parent of ops/)
  --skip-power          Skip lid-close / sleep / Wi-Fi power-save hardening
  --skip-ufw            Skip UFW rule updates
  -h, --help            Show this help message
EOF
}

log() {
  printf '[meridian-remote] %s\n' "$*"
}

warn() {
  printf '[meridian-remote] WARNING: %s\n' "$*" >&2
}

die() {
  printf '[meridian-remote] ERROR: %s\n' "$*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      [[ $# -ge 2 ]] || die "--port requires a numeric argument"
      APP_PORT="$2"
      shift 2
      ;;
    --https-port)
      [[ $# -ge 2 ]] || die "--https-port requires a numeric argument"
      HTTPS_PORT="$2"
      shift 2
      ;;
    --funnel)
      FUNNEL_MODE=1
      shift
      ;;
    --repo-dir)
      [[ $# -ge 2 ]] || die "--repo-dir requires a directory path"
      REPO_DIR="$2"
      shift 2
      ;;
    --skip-power)
      SKIP_POWER=1
      shift
      ;;
    --skip-ufw)
      SKIP_UFW=1
      shift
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

if ! [[ "${APP_PORT}" =~ ^[0-9]+$ ]] || (( APP_PORT < 1 || APP_PORT > 65535 )); then
  die "Invalid --port: ${APP_PORT}"
fi
if ! [[ "${HTTPS_PORT}" =~ ^[0-9]+$ ]] || (( HTTPS_PORT < 1 || HTTPS_PORT > 65535 )); then
  die "Invalid --https-port: ${HTTPS_PORT}"
fi
if [[ "${HTTPS_PORT}" == "53" || "${HTTPS_PORT}" == "80" || "${HTTPS_PORT}" == "139" || "${HTTPS_PORT}" == "443" || "${HTTPS_PORT}" == "445" || "${HTTPS_PORT}" == "4422" ]]; then
  die "Refusing --https-port ${HTTPS_PORT}: reserved for coexisting services (Pi-hole 53/80/443, Samba 139/445, SSH 4422)."
fi
if (( FUNNEL_MODE == 1 )) && [[ "${HTTPS_PORT}" != "8443" && "${HTTPS_PORT}" != "10000" ]]; then
  die "Refusing --funnel with --https-port ${HTTPS_PORT}: Tailscale Funnel only supports 443, 8443, or 10000, and 443 is reserved by Pi-hole. Use --https-port 8443 or 10000."
fi
if (( EUID != 0 )); then
  die "Please run as root (e.g., sudo bash ops/setup-tailscale-remote.sh)."
fi

TARGET_USER="${SUDO_USER:-$(stat -c '%U' "${REPO_DIR}")}"
if ! id "${TARGET_USER}" >/dev/null 2>&1; then
  TARGET_USER="$(stat -c '%U' "${REPO_DIR}")"
fi
TARGET_GROUP="$(id -gn "${TARGET_USER}")"
ENV_FILE="${REPO_DIR}/.env"

read_env_var() {
  local env_path="$1"
  local var_name="$2"
  [[ -f "${env_path}" ]] || return 0
  python3 - "${env_path}" "${var_name}" <<'PYEOF'
import pathlib, sys
env_path = pathlib.Path(sys.argv[1])
key = sys.argv[2]
val = ""
for raw_line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
    line = raw_line.strip()
    if not line or line.startswith("#"):
        continue
    if line.startswith("export "):
        line = line[7:].strip()
    if "=" not in line:
        continue
    k, v = line.split("=", 1)
    if k.strip() != key:
        continue
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
        v = v[1:-1].strip()
    val = v
print(val)
PYEOF
}

if (( FUNNEL_MODE == 1 )); then
  if [[ ! -f "${ENV_FILE}" ]]; then
    die "Safety abort: --funnel requires ${ENV_FILE} with a non-empty SERVER_ACCESS_TOKEN so Meridian is never exposed publicly without a passphrase gate."
  fi
  ENV_ACCESS_TOKEN="$(read_env_var "${ENV_FILE}" "SERVER_ACCESS_TOKEN")"
  if [[ -z "${ENV_ACCESS_TOKEN}" ]]; then
    die "Safety abort: SERVER_ACCESS_TOKEN is missing or blank in ${ENV_FILE}. Refusing to enable public Tailscale Funnel without an access passphrase. Set SERVER_ACCESS_TOKEN=<strong-passphrase> in ${ENV_FILE}, restart meridian.service, and re-run with --funnel."
  fi
  ENV_ADMIN_USER="$(read_env_var "${ENV_FILE}" "ADMIN_USERNAME")"
  ENV_ADMIN_SECRET="$(read_env_var "${ENV_FILE}" "ADMIN_SECRET")"
  if [[ -z "${ENV_ADMIN_USER}" || -z "${ENV_ADMIN_SECRET}" ]]; then
    warn "ADMIN_USERNAME and/or ADMIN_SECRET is not set in ${ENV_FILE}. Set both so you can sign in as admin and approve waitlisted remote users at /admin."
  fi
  log "Funnel safety guard passed: SERVER_ACCESS_TOKEN is configured in ${ENV_FILE}."
fi

log "Target repo: ${REPO_DIR} (owner ${TARGET_USER}:${TARGET_GROUP})"

# 1. Install Tailscale if missing and enable daemon on boot
if ! command -v tailscale >/dev/null 2>&1; then
  log "Installing Tailscale via official apt/script installer..."
  curl -fsSL https://tailscale.com/install.sh | sh
else
  log "Tailscale already installed: $(tailscale version | head -n 1)"
fi

systemctl enable --now tailscaled.service

# 2. Authenticate node if needed and grant operator rights to TARGET_USER
TS_STATE="$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("BackendState",""))' 2>/dev/null || true)"
if [[ "${TS_STATE}" != "Running" ]]; then
  log "Tailscale BackendState='${TS_STATE:-Unknown}'. Starting interactive login..."
  log "Approve the URL printed below in your browser to add this server to your tailnet."
  tailscale up --operator="${TARGET_USER}"
else
  log "Tailscale is already connected (BackendState=Running)."
  tailscale set --operator="${TARGET_USER}" >/dev/null 2>&1 || true
fi

# 3. Configure Tailscale Serve (default, Funnel OFF) or Tailscale Funnel (--funnel)
if (( FUNNEL_MODE == 1 )); then
  log "Configuring public Tailscale Funnel (gated by SERVER_ACCESS_TOKEN): https://<node>.ts.net:${HTTPS_PORT} -> http://127.0.0.1:${APP_PORT}"
  if ! FUNNEL_OUTPUT="$(tailscale funnel --bg --https="${HTTPS_PORT}" "http://127.0.0.1:${APP_PORT}" 2>&1)"; then
    printf '%s\n' "${FUNNEL_OUTPUT}" >&2
    cat >&2 <<'EOF'

[meridian-remote] ERROR: Failed to enable Tailscale Funnel.
Most commonly, your Tailscale tailnet ACL policy does not yet grant the "funnel" node attribute
or HTTPS Certificates / MagicDNS are not enabled.

To enable Funnel in the Tailscale Admin Console:
  1. Open https://login.tailscale.com/admin/dns
     -> Enable "MagicDNS" AND "HTTPS Certificates".
  2. Open https://login.tailscale.com/admin/acls/file
     -> Add (or merge) the following nodeAttrs block into your policy JSON:
        "nodeAttrs": [
          {
            "target": ["autogroup:member"],
            "attr": ["funnel"]
          }
        ]
  3. Save the policy, then re-run this script with --funnel.
EOF
    exit 1
  fi
  log "Tailscale Funnel configured and persisted (--bg) on :${HTTPS_PORT}."
else
  log "Configuring private Tailscale Serve: https://<node>.ts.net:${HTTPS_PORT} -> http://127.0.0.1:${APP_PORT}"
  tailscale serve --bg --https="${HTTPS_PORT}" "http://127.0.0.1:${APP_PORT}"

  SERVE_STATUS="$(tailscale serve status 2>&1 || true)"
  if printf '%s' "${SERVE_STATUS}" | grep -qi "Funnel on"; then
    warn "Tailscale Funnel appears enabled; disabling Funnel on :${HTTPS_PORT}..."
    tailscale funnel --https="${HTTPS_PORT}" off >/dev/null 2>&1 || true
    SERVE_STATUS="$(tailscale serve status 2>&1 || true)"
    if printf '%s' "${SERVE_STATUS}" | grep -qi "Funnel on"; then
      die "Safety abort: Tailscale Funnel appears enabled! Run 'tailscale funnel off' immediately."
    fi
  fi
  log "Tailscale Serve status verified (private tailnet only, Funnel OFF)."
fi

# 4. Determine MagicDNS HTTPS URL and update PUBLIC_BASE_URL in .env
TS_DNS="$(tailscale status --json 2>/dev/null | python3 -c '
import json, sys
data = json.load(sys.stdin)
dns = (data.get("Self") or {}).get("DNSName") or ""
print(dns.rstrip("."))
' 2>/dev/null || true)"

if [[ -z "${TS_DNS}" ]]; then
  warn "Could not resolve Self.DNSName from tailscale status --json. Ensure MagicDNS is enabled in Tailscale Admin Console."
  REMOTE_URL=""
else
  REMOTE_URL="https://${TS_DNS}:${HTTPS_PORT}"
  if (( FUNNEL_MODE == 1 )); then
    log "Resolved public Tailscale Funnel HTTPS URL: ${REMOTE_URL}"
  else
    log "Resolved private Tailscale HTTPS URL: ${REMOTE_URL}"
  fi
fi

if [[ -n "${REMOTE_URL}" ]]; then
  if [[ ! -f "${ENV_FILE}" ]]; then
    if [[ -f "${REPO_DIR}/.env.example" ]]; then
      cp "${REPO_DIR}/.env.example" "${ENV_FILE}"
      chown "${TARGET_USER}:${TARGET_GROUP}" "${ENV_FILE}"
      chmod 600 "${ENV_FILE}"
    else
      touch "${ENV_FILE}"
      chown "${TARGET_USER}:${TARGET_GROUP}" "${ENV_FILE}"
      chmod 600 "${ENV_FILE}"
    fi
  fi

  python3 - "${ENV_FILE}" "${REMOTE_URL}" <<'PYEOF'
import pathlib, sys
env_path = pathlib.Path(sys.argv[1])
remote_url = sys.argv[2]
lines = env_path.read_text(encoding="utf-8").splitlines()
updated = False
out = []
for line in lines:
    if line.lstrip().startswith("PUBLIC_BASE_URL="):
        out.append(f"PUBLIC_BASE_URL={remote_url}")
        updated = True
    else:
        out.append(line)
if not updated:
    if out and out[-1] != "":
        out.append("")
    out.append(f"PUBLIC_BASE_URL={remote_url}")
env_path.write_text("\n".join(out) + "\n", encoding="utf-8")
PYEOF

  chown "${TARGET_USER}:${TARGET_GROUP}" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  log "Updated PUBLIC_BASE_URL in ${ENV_FILE} (chmod 600 preserved)."

  if systemctl list-unit-files meridian.service >/dev/null 2>&1; then
    log "Restarting meridian.service to apply PUBLIC_BASE_URL..."
    systemctl restart meridian.service
  fi
fi

# 5. UFW Coexistence Hygiene (do NOT touch 53/80/443/4422/139/445, LAN 4100, or Docker)
# Note: Tailscale Funnel proxies through tailscaled -> 127.0.0.1:${APP_PORT}, so no
# public inbound TCP firewall port is opened on LAN/WAN interfaces.
if (( SKIP_UFW == 0 )) && command -v ufw >/dev/null 2>&1; then
  if ufw status | grep -qi "Status: active"; then
    log "Applying idempotent UFW rules for tailscale0 (preserving Pi-hole, SSH, Samba, LAN 4100)..."
    ufw allow in on tailscale0 to any port "${HTTPS_PORT}" proto tcp comment "Meridian Tailscale Serve HTTPS" >/dev/null
    ufw allow in on tailscale0 to any port 4422 proto tcp comment "SSH over Tailscale" >/dev/null
    ufw allow 41641/udp comment "Tailscale WireGuard direct" >/dev/null
    log "UFW rules ensured."
  else
    log "UFW is installed but inactive; skipping UFW rule changes."
  fi
fi

# 6. 24/7 Laptop Reliability (Lid-close ignore, sleep masked, Wi-Fi power-save off)
if (( SKIP_POWER == 0 )); then
  log "Applying 24/7 laptop power & Wi-Fi reliability configuration..."

  mkdir -p /etc/systemd/logind.conf.d
  cat > /etc/systemd/logind.conf.d/99-meridian-24x7.conf <<'EOF'
# Managed by Meridian ops/setup-tailscale-remote.sh — keep server awake 24/7
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
IdleAction=ignore
EOF
  chmod 0644 /etc/systemd/logind.conf.d/99-meridian-24x7.conf

  # Reload logind without killing active user/SSH sessions
  systemctl reload systemd-logind 2>/dev/null || systemctl kill -s HUP systemd-logind 2>/dev/null || true

  # Mask sleep/suspend/hibernate targets so OS never sleeps while headless
  systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target >/dev/null 2>&1 || true

  # Disable Intel Wi-Fi power saving persistently (takes effect immediately via iw if supported, and persistently via modprobe)
  if [[ -d /sys/module/iwlwifi ]]; then
    cat > /etc/modprobe.d/iwlwifi-24x7.conf <<'EOF'
# Managed by Meridian ops/setup-tailscale-remote.sh — prevent headless Wi-Fi sleep drops
options iwlwifi power_save=0
options iwlmvm power_scheme=1
EOF
    chmod 0644 /etc/modprobe.d/iwlwifi-24x7.conf
  fi

  if systemctl is-active --quiet NetworkManager 2>/dev/null; then
    mkdir -p /etc/NetworkManager/conf.d
    cat > /etc/NetworkManager/conf.d/99-meridian-wifi-powersave-off.conf <<'EOF'
[connection]
wifi.powersave = 2
EOF
    chmod 0644 /etc/NetworkManager/conf.d/99-meridian-wifi-powersave-off.conf
    systemctl reload NetworkManager 2>/dev/null || true
  elif command -v iw >/dev/null 2>&1; then
    for iface in $(iw dev 2>/dev/null | awk '$1=="Interface"{print $2}'); do
      iw dev "${iface}" set power_save off 2>/dev/null || true
    done
  fi
fi

# 7. Verification Probes & Operator Checklist
LOCAL_OK="no"
if curl -fsS --max-time 3 "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
  LOCAL_OK="yes"
fi

REMOTE_OK="skipped"
if [[ -n "${REMOTE_URL}" ]]; then
  if curl -fsS --max-time 6 "${REMOTE_URL}/api/health" >/dev/null 2>&1; then
    REMOTE_OK="yes"
  else
    REMOTE_OK="cert_or_dns_pending"
  fi
fi

if (( FUNNEL_MODE == 1 )); then
  cat <<EOF

================================================================================
  MERIDIAN V2 — PUBLIC TAILSCALE FUNNEL HTTPS SETUP SUMMARY
================================================================================
  Mode:                   Public Tailscale Funnel (SERVER_ACCESS_TOKEN gate ON)
  Local Health (:${APP_PORT}):  ${LOCAL_OK}
  Remote URL:             ${REMOTE_URL:-<enable MagicDNS in Tailscale Admin>}
  Remote Health Probe:    ${REMOTE_OK}
  LAN Access (unchanged): http://$(hostname -I | awk '{print $1}'):${APP_PORT}

  REQUIRED ONE-TIME TAILSCALE ADMIN CONSOLE CHECKS:
    1. https://login.tailscale.com/admin/dns
       -> Enable "MagicDNS" AND enable "HTTPS Certificates".
    2. https://login.tailscale.com/admin/acls/file
       -> Ensure "nodeAttrs" grants "attr": ["funnel"] for your node/members.
    3. https://login.tailscale.com/admin/machines
       -> Find "$(hostname)" -> "..." menu -> "Disable Key Expiry" (so 180-day
          key rotation never disconnects your 24/7 server).
    4. Remote visitors can open ${REMOTE_URL:-https://<node>.<tailnet>.ts.net:${HTTPS_PORT}}
       in any browser (no Tailscale VPN app needed), enter SERVER_ACCESS_TOKEN,
       and sign in or join the waitlist (approve users at /admin).
    5. To revert to private tailnet-only Serve at any time:
       sudo bash ops/setup-tailscale-remote.sh --https-port ${HTTPS_PORT}
================================================================================
EOF
else
  cat <<EOF

================================================================================
  MERIDIAN V2 — PRIVATE TAILSCALE HTTPS SETUP SUMMARY
================================================================================
  Mode:                   Private Tailscale Serve (tailnet only, Funnel OFF)
  Local Health (:${APP_PORT}):  ${LOCAL_OK}
  Remote URL:             ${REMOTE_URL:-<enable MagicDNS in Tailscale Admin>}
  Remote Health Probe:    ${REMOTE_OK}
  LAN Access (unchanged): http://$(hostname -I | awk '{print $1}'):${APP_PORT}

  REQUIRED ONE-TIME TAILSCALE ADMIN CONSOLE CHECKS:
    1. https://login.tailscale.com/admin/dns
       -> Enable "MagicDNS" AND enable "HTTPS Certificates".
    2. https://login.tailscale.com/admin/machines
       -> Find "$(hostname)" -> "..." menu -> "Disable Key Expiry" (so 180-day
          key rotation never disconnects your 24/7 server).
    3. On your phone & laptop: install the free Tailscale app, sign in to the
       same tailnet, and open: ${REMOTE_URL:-https://<node>.<tailnet>.ts.net:${HTTPS_PORT}}
================================================================================
EOF
fi

if [[ "${REMOTE_OK}" == "cert_or_dns_pending" ]]; then
  warn "Remote HTTPS probe did not succeed yet. Typically this clears as soon as MagicDNS + HTTPS Certificates are enabled at https://login.tailscale.com/admin/dns."
fi
