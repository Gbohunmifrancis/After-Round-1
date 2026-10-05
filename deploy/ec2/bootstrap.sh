#!/usr/bin/env bash
# After Round 1: prepare a fresh EC2 instance (Ubuntu 24.04 or Amazon Linux 2023) for the backend stack; docs/deploy-ec2.md.
# Paste as user data (set DEPLOY_SSH_PUBLIC_KEY below first) or run: sudo bash bootstrap.sh --deploy-key "ssh-ed25519 AAAA..."
# Safe to re-run; never formats a volume that has a filesystem. Options: --deploy-key KEY, --data-device /dev/nvme1n1,
# --allow-root-data (no separate data volume; not recommended).
set -Eeuo pipefail

# ---- Settings for user data: edit before pasting (or pass the options above)
DEPLOY_SSH_PUBLIC_KEY="${DEPLOY_SSH_PUBLIC_KEY:-}"
DATA_DEVICE="${DATA_DEVICE:-}"
ALLOW_ROOT_DATA="${ALLOW_ROOT_DATA:-0}"
# Compose plugin for Amazon Linux: "latest" or a release tag (Ubuntu uses Docker's apt repo).
COMPOSE_VERSION="${COMPOSE_VERSION:-latest}"

DEPLOY_USER="deploy"
APP_DIR="/data/after-round-1"
BACKUP_DIR="/data/backups"
LOG="/var/log/after-round-1-bootstrap.log"

while [ $# -gt 0 ]; do
  case "$1" in
    --deploy-key)
      DEPLOY_SSH_PUBLIC_KEY="$2"
      shift 2
      ;;
    --data-device)
      DATA_DEVICE="$2"
      shift 2
      ;;
    --allow-root-data)
      ALLOW_ROOT_DATA=1
      shift
      ;;
    -h | --help)
      sed -n '2,5p' "$0"
      exit 0
      ;;
    *)
      echo "unknown option: $1" >&2
      exit 1
      ;;
  esac
done

[ "$(id -u)" = "0" ] || {
  echo "run as root (sudo)" >&2
  exit 1
}
exec > >(tee -a "$LOG") 2>&1
log() { printf '%s [bootstrap] %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() {
  log "ERROR: $*"
  exit 1
}
retry() {
  local n
  for n in 1 2 3 4 5; do
    "$@" && return 0
    log "attempt $n failed: $*"
    sleep $((n * 10))
  done
  return 1
}
log "start"

# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in
  ubuntu) OS=ubuntu ;;
  amzn) OS=amzn ;;
  *) die "unsupported OS '${ID:-unknown}': use Ubuntu 24.04 LTS or Amazon Linux 2023" ;;
esac
[ "$OS" != ubuntu ] || [ "${VERSION_ID:-}" = "24.04" ] || log "warning: tested on Ubuntu 24.04, this is ${VERSION_ID:-?}"
ARCH="$(uname -m)"

# ---- Base packages
if [ "$OS" = ubuntu ]; then
  export DEBIAN_FRONTEND=noninteractive
  retry apt-get update -q
  retry apt-get install -yq ca-certificates curl gnupg jq xfsprogs chrony unattended-upgrades fail2ban python3-systemd logrotate
else
  retry dnf -y install jq xfsprogs chrony dnf-automatic logrotate
fi
systemctl enable --now chrony 2> /dev/null || systemctl enable --now chronyd 2> /dev/null || true

# ---- Data volume at /data
# Candidates: unmounted, unpartitioned EBS disks other than the root disk. Formatted only if blkid finds no signature.
find_data_device() {
  local root_disk name type model
  root_disk="$(lsblk -no PKNAME "$(findmnt -no SOURCE /)" 2> /dev/null | head -1)"
  while read -r name type; do
    [ "$type" = disk ] || continue
    case "$name" in /dev/nvme* | /dev/xvd* | /dev/sd*) ;; *) continue ;; esac # EBS naming (Nitro / Xen)
    [ "$(blkid -s TYPE -o value "$name" 2> /dev/null)" != swap ] || continue
    [ "$(basename "$name")" != "$root_disk" ] || continue
    [ "$(lsblk -no NAME "$name" | wc -l)" = "1" ] || continue # has partitions
    [ -z "$(lsblk -no MOUNTPOINT "$name" | tr -d '[:space:]')" ] || continue
    model="$(lsblk -dno MODEL "$name" 2> /dev/null || true)"
    case "$model" in *"Instance Storage"*) continue ;; esac # ephemeral NVMe instance store: never
    echo "$name"
  done < <(lsblk -dpno NAME,TYPE)
}

if mountpoint -q /data; then
  log "/data is already mounted"
else
  if [ -z "$DATA_DEVICE" ]; then
    for _ in $(seq 1 24); do
      mapfile -t candidates < <(find_data_device)
      [ "${#candidates[@]}" -gt 0 ] && break
      log "waiting for a data volume to appear"
      sleep 5
    done
    if [ "${#candidates[@]}" -gt 1 ]; then
      die "several possible data volumes (${candidates[*]}): pass --data-device"
    elif [ "${#candidates[@]}" = 1 ]; then
      DATA_DEVICE="${candidates[0]}"
    fi
  fi
  if [ -n "$DATA_DEVICE" ]; then
    [ -b "$DATA_DEVICE" ] || die "$DATA_DEVICE is not a block device"
    if blkid -p "$DATA_DEVICE" > /dev/null 2>&1; then
      log "$DATA_DEVICE already has a filesystem: mounting it as it is"
    else
      log "$DATA_DEVICE is blank: formatting it (xfs)"
      mkfs.xfs -L ar1-data "$DATA_DEVICE"
    fi
    uuid="$(blkid -s UUID -o value "$DATA_DEVICE")"
    fstype="$(blkid -s TYPE -o value "$DATA_DEVICE")"
    [ -n "$uuid" ] || die "no filesystem UUID on $DATA_DEVICE"
    mkdir -p /data
    sed -i '\#[[:space:]]/data[[:space:]]#d' /etc/fstab
    echo "UUID=$uuid /data $fstype defaults,noatime,nofail,x-systemd.device-timeout=60s 0 2" >> /etc/fstab
    systemctl daemon-reload
    mount /data
    [ "$fstype" != xfs ] || xfs_growfs /data > /dev/null || true # picks up a volume that was enlarged
  elif [ "$ALLOW_ROOT_DATA" = "1" ]; then
    log "WARNING: no data volume; keeping data on the root volume (it is deleted with the instance by default)"
    mkdir -p /data
  else
    die "no separate data volume found. Attach an EBS volume (docs/deploy-ec2.md) or pass --allow-root-data"
  fi
fi

# ---- Kernel and limits for 10k+ WebSockets
echo nf_conntrack > /etc/modules-load.d/after-round-1.conf
modprobe nf_conntrack || true
cat > /etc/sysctl.d/90-after-round-1.conf << 'EOF'
fs.file-max = 2097152
fs.nr_open = 2097152
net.core.somaxconn = 65535
net.ipv4.tcp_max_syn_backlog = 65535
net.core.netdev_max_backlog = 65536
net.ipv4.ip_local_port_range = 1024 65535
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 15
net.ipv4.tcp_keepalive_time = 300
net.ipv4.tcp_keepalive_intvl = 30
net.ipv4.tcp_keepalive_probes = 5
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216
net.ipv4.tcp_rmem = 4096 87380 16777216
net.ipv4.tcp_wmem = 4096 65536 16777216
net.netfilter.nf_conntrack_max = 1048576
net.netfilter.nf_conntrack_tcp_timeout_established = 86400
vm.overcommit_memory = 1
vm.swappiness = 1
vm.max_map_count = 262144
EOF
sysctl --system > /dev/null

cat > /etc/security/limits.d/90-after-round-1.conf << 'EOF'
*    soft nofile 1048576
*    hard nofile 1048576
root soft nofile 1048576
root hard nofile 1048576
EOF

# No swap: fail fast rather than crawl.
swapoff -a || true
sed -i -E 's@^([^#].*[[:space:]]swap[[:space:]].*)$@# \1  # disabled by after-round-1 bootstrap@' /etc/fstab

cat > /etc/systemd/system/disable-thp.service << 'EOF'
[Unit]
Description=Disable transparent huge pages (Redis/PostgreSQL latency)
Before=docker.service
[Service]
Type=oneshot
ExecStart=/bin/sh -c 'echo never > /sys/kernel/mm/transparent_hugepage/enabled; echo never > /sys/kernel/mm/transparent_hugepage/defrag'
[Install]
WantedBy=multi-user.target
EOF

# ---- Docker (data-root on /data, rotated logs, high fd limits)
mkdir -p /etc/docker /etc/systemd/system/docker.service.d /data/docker
cat > /etc/docker/daemon.json << 'EOF'
{
  "data-root": "/data/docker",
  "log-driver": "json-file",
  "log-opts": { "max-size": "50m", "max-file": "5" },
  "default-ulimits": { "nofile": { "Name": "nofile", "Soft": 1048576, "Hard": 1048576 } },
  "live-restore": true,
  "userland-proxy": false
}
EOF
cat > /etc/systemd/system/docker.service.d/10-after-round-1.conf << 'EOF'
[Unit]
RequiresMountsFor=/data
[Service]
LimitNOFILE=1048576
EOF
systemctl daemon-reload

install_compose_plugin() { # Amazon Linux: from the GitHub release, else from Docker's RPM repository
  local dir=/usr/local/lib/docker/cli-plugins url
  mkdir -p "$dir"
  if [ "$COMPOSE_VERSION" = latest ]; then
    url="https://github.com/docker/compose/releases/latest/download/docker-compose-linux-$ARCH"
  else
    url="https://github.com/docker/compose/releases/download/$COMPOSE_VERSION/docker-compose-linux-$ARCH"
  fi
  if retry curl -fsSLo "$dir/docker-compose.new" "$url" && retry curl -fsSLo "$dir/docker-compose.sha256" "$url.sha256" \
    && [ "$(cut -d' ' -f1 "$dir/docker-compose.sha256")" = "$(sha256sum "$dir/docker-compose.new" | cut -d' ' -f1)" ]; then
    chmod 0755 "$dir/docker-compose.new"
    mv -f "$dir/docker-compose.new" "$dir/docker-compose"
    rm -f "$dir/docker-compose.sha256"
    return 0
  fi
  rm -f "$dir/docker-compose.new" "$dir/docker-compose.sha256"
  log "GitHub download of the compose plugin failed: trying Docker's RPM repository"
  retry dnf -y install --nogpgcheck \
    --repofrompath "docker-ce,https://download.docker.com/linux/centos/9/$ARCH/stable" --repo docker-ce docker-compose-plugin
}

if ! command -v docker > /dev/null; then
  if [ "$OS" = ubuntu ]; then
    install -m 0755 -d /etc/apt/keyrings
    if retry curl -fsSLo /etc/apt/keyrings/docker.asc https://download.docker.com/linux/ubuntu/gpg; then
      chmod a+r /etc/apt/keyrings/docker.asc
      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
        > /etc/apt/sources.list.d/docker.list
      retry apt-get update -q
    fi
    if ! retry apt-get install -yq docker-ce docker-ce-cli containerd.io docker-compose-plugin docker-buildx-plugin; then
      log "Docker's apt repository failed: using Ubuntu's docker.io and docker-compose-v2 packages"
      rm -f /etc/apt/sources.list.d/docker.list
      retry apt-get update -q
      retry apt-get install -yq docker.io docker-compose-v2
    fi
  else
    retry dnf -y install docker
  fi
fi
if ! docker compose version > /dev/null 2>&1; then
  if [ "$OS" = ubuntu ]; then
    retry apt-get install -yq docker-compose-plugin || retry apt-get install -yq docker-compose-v2
  else
    install_compose_plugin
  fi
fi
systemctl enable disable-thp docker > /dev/null 2>&1
systemctl start disable-thp
systemctl restart docker
[ "$(docker info -f '{{.DockerRootDir}}')" = /data/docker ] || die "Docker is not using /data/docker"
log "$(docker --version); $(docker compose version)"

# ---- Automatic security updates (no automatic reboots: a reboot ends live matches)
if [ "$OS" = ubuntu ]; then
  cat > /etc/apt/apt.conf.d/20auto-upgrades << 'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
  systemctl enable --now unattended-upgrades > /dev/null 2>&1 || true
else
  sed -i -e 's/^upgrade_type.*/upgrade_type = security/' -e 's/^apply_updates.*/apply_updates = yes/' /etc/dnf/automatic.conf
  systemctl enable --now dnf-automatic.timer
fi

# ---- SSH: keys only, no root; fail2ban bans brute-forcing addresses
mkdir -p /etc/ssh/sshd_config.d
cat > /etc/ssh/sshd_config.d/90-after-round-1.conf << 'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
MaxAuthTries 3
LoginGraceTime 30
EOF
mkdir -p /run/sshd # Ubuntu 24.04 starts sshd on demand (socket activation); the config test needs this directory
if sshd -t; then
  systemctl reload ssh 2> /dev/null || systemctl reload sshd 2> /dev/null || true
else
  rm -f /etc/ssh/sshd_config.d/90-after-round-1.conf
  log "warning: sshd rejected the hardening settings; left the defaults"
fi
if command -v fail2ban-client > /dev/null; then
  cat > /etc/fail2ban/jail.d/after-round-1.local << 'EOF'
[sshd]
enabled  = true
backend  = systemd
maxretry = 5
findtime = 10m
bantime  = 1h
EOF
  systemctl enable fail2ban > /dev/null 2>&1
  systemctl restart fail2ban
else
  log "fail2ban is not available on this OS (Amazon Linux 2023): SSH stays key-only; Ubuntu is recommended"
fi

# ---- Journald and log rotation
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=1G\n' > /etc/systemd/journald.conf.d/90-after-round-1.conf
systemctl restart systemd-journald
cat > /etc/logrotate.d/after-round-1 << EOF
$APP_DIR/logs/*.log {
  su $DEPLOY_USER $DEPLOY_USER
  weekly
  rotate 8
  compress
  missingok
  notifempty
  copytruncate
}
/var/log/after-round-1-*.log {
  monthly
  rotate 4
  compress
  missingok
  notifempty
  copytruncate
}
EOF

# ---- The deploy user and the app directory
id "$DEPLOY_USER" > /dev/null 2>&1 || useradd --create-home --shell /bin/bash "$DEPLOY_USER"
usermod -p '*' "$DEPLOY_USER" # no password, but not "locked" (sshd refuses locked accounts without PAM)
usermod -aG docker "$DEPLOY_USER"
home="$(getent passwd "$DEPLOY_USER" | cut -d: -f6)"
install -d -m 0700 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$home/.ssh"
touch "$home/.ssh/authorized_keys"
if [ -n "$DEPLOY_SSH_PUBLIC_KEY" ]; then
  while IFS= read -r key; do
    [ -n "$key" ] || continue
    grep -qxF "$key" "$home/.ssh/authorized_keys" || printf '%s\n' "$key" >> "$home/.ssh/authorized_keys"
  done <<< "$DEPLOY_SSH_PUBLIC_KEY"
fi
chown "$DEPLOY_USER:$DEPLOY_USER" "$home/.ssh/authorized_keys"
chmod 0600 "$home/.ssh/authorized_keys"

mkdir -p "$APP_DIR/releases" "$APP_DIR/logs" "$BACKUP_DIR"
# The deploy user's uid can differ on a replacement instance: re-own everything it manages.
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR" "$BACKUP_DIR"
chmod 0700 "$APP_DIR" "$BACKUP_DIR"
if [ -e /opt/after-round-1 ] && [ ! -L /opt/after-round-1 ]; then
  mv /opt/after-round-1 "/opt/after-round-1.old.$(date +%s)"
fi
ln -sfn "$APP_DIR" /opt/after-round-1

cat > /usr/local/bin/ar1 << 'EOF'
#!/bin/sh
# docker compose on the stack, as the deploy user: ar1 ps, ar1 logs -f api
script=/opt/after-round-1/stack/deploy/ec2/deploy.sh
[ -x "$script" ] || { echo "nothing deployed yet" >&2; exit 1; }
if [ "$(id -un)" = deploy ]; then exec "$script" --compose "$@"; fi
exec sudo -u deploy -H "$script" --compose "$@"
EOF
chmod 0755 /usr/local/bin/ar1

# ---- Nightly backup (02:30 UTC): deploy/ec2/backup.sh from the deployed release
cat > /etc/systemd/system/after-round-1-backup.service << EOF
[Unit]
Description=After Round 1: back up PostgreSQL and uploads to /data/backups (and S3 if configured)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=$DEPLOY_USER
ExecStart=/bin/sh -c 'script=/opt/after-round-1/stack/deploy/ec2/backup.sh; [ -x "\$script" ] || { echo "nothing deployed yet"; exit 0; }; exec "\$script"'
StandardOutput=append:$APP_DIR/logs/backup.log
StandardError=append:$APP_DIR/logs/backup.log
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
EOF
cat > /etc/systemd/system/after-round-1-backup.timer << 'EOF'
[Unit]
Description=After Round 1: nightly backup (02:30 UTC)

[Timer]
OnCalendar=*-*-* 02:30:00 UTC
RandomizedDelaySec=300
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now after-round-1-backup.timer > /dev/null

# Optional off-instance backups to S3 need the AWS CLI (Amazon Linux has it).
if ! command -v aws > /dev/null && [ "$OS" = ubuntu ] && command -v snap > /dev/null; then
  snap install aws-cli --classic > /dev/null 2>&1 || log "could not install the AWS CLI (only needed for BACKUP_S3_BUCKET)"
fi

# ---- A replacement instance with an existing data volume: bring the last release back
if [ -x /opt/after-round-1/stack/deploy/ec2/deploy.sh ] && [ -f /opt/after-round-1/current ]; then
  log "found a deployed release on the data volume: starting it"
  sudo -u "$DEPLOY_USER" -H /opt/after-round-1/stack/deploy/ec2/deploy.sh --restart || log "restart failed: deploy again from GitHub"
fi

log "done"
echo
echo "SSH host key fingerprints (compare with what scripts/setup-github-ec2.sh shows before trusting it):"
for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done
if [ ! -s "$home/.ssh/authorized_keys" ]; then
  echo
  echo "No deploy key yet. Add the public half of the GitHub deploy key (scripts/setup-github-ec2.sh prints it):"
  echo "  echo 'ssh-ed25519 AAAA... after-round-1-deploy' | sudo tee -a $home/.ssh/authorized_keys"
fi
