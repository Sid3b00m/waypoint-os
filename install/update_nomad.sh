#!/bin/bash

# Waypoint OS Update Script

###################################################################################################################################################################################################

# Script                | Waypoint OS Update Script
# Version               | 1.1.0
# Author                | Ryan Phillips and Waypoint OS contributors
# Based on              | Project N.O.M.A.D. by Crosstalk Solutions, LLC (Apache-2.0)
# Website               | https://github.com/Sid3b00m/waypoint-os

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                           Color Codes                                                                                           #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

RESET='\033[0m'
YELLOW='\033[1;33m'
WHITE_R='\033[39m' # Same as GRAY_R for terminals with white background.
GRAY_R='\033[39m'
RED='\033[1;31m' # Light Red.
GREEN='\033[1;32m' # Light Green.

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                           Functions                                                                                             #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

header_red() {
  if [[ "${script_option_debug}" != 'true' ]]; then clear; clear; fi
  echo -e "${RED}#########################################################################${RESET}\\n"
}

check_has_sudo() {
  if sudo -n true 2>/dev/null; then
    echo -e "${GREEN}#${RESET} User has sudo permissions.\\n"
  else
    echo "User does not have sudo permissions"
    header_red
    echo -e "${RED}#${RESET} This script requires sudo permissions to run. Please run the script with sudo.\\n"
    echo -e "${RED}#${RESET} For example: sudo bash $(basename "$0")"
    exit 1
  fi
}

check_is_bash() {
  if [[ -z "$BASH_VERSION" ]]; then
    header_red
    echo -e "${RED}#${RESET} This script requires bash to run. Please run the script using bash.\\n"
    echo -e "${RED}#${RESET} For example: bash $(basename "$0")"
    exit 1
  fi
    echo -e "${GREEN}#${RESET} This script is running in bash.\\n"
}

check_is_debian_based() {
  if [[ ! -f /etc/debian_version ]]; then
    header_red
    echo -e "${RED}#${RESET} This script is designed to run on Debian-based systems only.\\n"
    echo -e "${RED}#${RESET} Please run this script on a Debian-based system and try again."
    exit 1
  fi
    echo -e "${GREEN}#${RESET} This script is running on a Debian-based system.\\n"
}

get_update_confirmation(){
  read -p "This script will update Waypoint OS to the newest release on GitHub (${WAYPOINT_REPO}). Your current setup is backed up first and restored automatically if the new version does not start. No data loss is expected, but you should always back up your data before proceeding. Are you sure you want to continue? (y/n): " choice
  case "$choice" in
    y|Y )
      echo -e "${GREEN}#${RESET} User chose to continue with the update."
      ;;
    n|N )
      echo -e "${RED}#${RESET} User chose not to continue with the update."
      exit 0
      ;;
    * )
      echo "Invalid Response"
      echo "User chose not to continue with the update."
      exit 0
      ;;
  esac
}

ensure_docker_installed_and_running() {
  if ! command -v docker &> /dev/null; then
    echo -e "${RED}#${RESET} Docker is not installed. This is unexpected, as Waypoint OS requires Docker to run. Did you mean to use the install script instead of the update script?"
    exit 1
  fi

  if ! systemctl is-active --quiet docker; then
    echo -e "${RED}#${RESET} Docker is not running. Attempting to start Docker..."
    sudo systemctl start docker
    if ! systemctl is-active --quiet docker; then
      echo -e "${RED}#${RESET} Failed to start Docker. Please start Docker and try again."
      exit 1
    fi
  fi
}

check_docker_compose() {
  # Check if 'docker compose' (v2 plugin) is available
  if ! docker compose version &>/dev/null; then
    echo -e "${RED}#${RESET} Docker Compose v2 is not installed or not available as a Docker plugin."
    echo -e "${YELLOW}#${RESET} This script requires 'docker compose' (v2), not 'docker-compose' (v1)."
    echo -e "${YELLOW}#${RESET} Please read the Docker documentation at https://docs.docker.com/compose/install/ for instructions on how to install Docker Compose v2."
    exit 1
  fi
}

ensure_docker_compose_file_exists() {
  if [ ! -f "/opt/project-nomad/compose.yml" ]; then
    echo -e "${RED}#${RESET} compose.yml file not found. Please ensure it exists at /opt/project-nomad/compose.yml."
    exit 1
  fi
}

WAYPOINT_REPO="Sid3b00m/waypoint-os"

# Newest published version on GitHub: latest release, or the newest version tag if there are no releases.
find_latest_github_tag() {
  local api="https://api.github.com/repos/${WAYPOINT_REPO}" body
  target_tag="${1:-}"
  if [[ -z "$target_tag" ]]; then
    body=$(curl -fsSL --max-time 15 -H 'Accept: application/vnd.github+json' "${api}/releases/latest" 2>/dev/null || true)
    target_tag=$(printf '%s' "$body" | sed -n 's/^ *"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)
  fi
  if [[ -z "$target_tag" ]]; then
    body=$(curl -fsSL --max-time 15 -H 'Accept: application/vnd.github+json' "${api}/tags?per_page=100" 2>/dev/null || true)
    target_tag=$(printf '%s' "$body" | sed -n 's/^ *"name": *"\(v\{0,1\}[0-9][0-9.]*[0-9]\)".*/\1/p' | sort -V | tail -n1)
  fi
  if [[ -z "$target_tag" ]]; then
    echo -e "${RED}#${RESET} No release or version tag found on GitHub (${WAYPOINT_REPO}), or GitHub could not be reached (no internet, or the API rate limit of 60 requests an hour was hit). Try again later."
    exit 1
  fi
  if ! [[ "$target_tag" =~ ^v?[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(-[0-9A-Za-z][0-9A-Za-z.-]{0,40})?$ ]]; then
    echo -e "${RED}#${RESET} '${target_tag}' is not a version tag; refusing to install it."
    exit 1
  fi
  echo -e "${GREEN}#${RESET} Newest version on GitHub: ${target_tag}\\n"
}

# The updater sidecar does the work: downloads the release source from GitHub, builds the images
# on this machine, backs up compose.yml, switches over and rolls back if the new version is unhealthy.
github_update() {
  if ! sudo docker exec nomad_updater test -f /usr/local/bin/waypoint-update-lib.sh 2>/dev/null; then
    echo -e "${RED}#${RESET} The updater container (nomad_updater) is missing or too old to install updates from GitHub."
    echo -e "${RED}#${RESET} Reinstall it once from a current Waypoint OS release, then run this script again."
    exit 1
  fi
  local now req status stage="" msg=""
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  req="{\"requested_at\":\"${now}\",\"requester\":\"update_nomad.sh\",\"target_tag\":\"${target_tag}\",\"source\":\"github\",\"repo\":\"${WAYPOINT_REPO}\",\"tarball_url\":\"https://github.com/${WAYPOINT_REPO}/archive/refs/tags/${target_tag}.tar.gz\"}"
  printf '%s' "$req" | sudo docker exec -i nomad_updater sh -c 'cat > /shared/update-request.tmp && mv /shared/update-request.tmp /shared/update-request'
  echo -e "${YELLOW}#${RESET} Update to ${target_tag} started. Building on this machine takes 10-20 minutes..."
  for _ in $(seq 1 1800); do
    sleep 2
    status=$(sudo docker exec nomad_updater cat /shared/update-status 2>/dev/null || true)
    stage=$(printf '%s' "$status" | sed -n 's/.*"stage": *"\([^"]*\)".*/\1/p')
    msg=$(printf '%s' "$status" | sed -n 's/.*"message": *"\([^"]*\)".*/\1/p')
    case "$stage" in
      complete) echo -e "${GREEN}#${RESET} ${msg}"; return 0 ;;
      error) echo -e "${RED}#${RESET} Update failed: ${msg}"; echo -e "${RED}#${RESET} Log: sudo docker exec nomad_updater cat /shared/update-log"; exit 1 ;;
    esac
  done
  echo -e "${RED}#${RESET} The update is still running (last step: ${stage:-unknown}). Check the Command Center's Settings > Updates page."
  exit 1
}

get_local_ip() {
  local_ip_address=$(hostname -I | awk '{print $1}')
  if [[ -z "$local_ip_address" ]]; then
    echo -e "${RED}#${RESET} Unable to determine local IP address. Please check your network configuration."
    # Don't exit if we can't determine the local IP address, it's not critical for the installation
  fi
}

success_message() {
  echo -e "${GREEN}#${RESET} Waypoint OS update completed successfully!\\n"
  echo -e "${GREEN}#${RESET} Installation files are located at /opt/project-nomad\\n\n"
  echo -e "${GREEN}#${RESET} Waypoint OS's Command Center should automatically start whenever your device reboots. However, if you need to start it manually, you can always do so by running: ${WHITE_R}/opt/project-nomad/start_nomad.sh${RESET}\\n"
  echo -e "${GREEN}#${RESET} You can now access the management interface at http://localhost:8080 or http://${local_ip_address}:8080\\n"
  echo -e "${GREEN}#${RESET} Thank you for supporting Waypoint OS!\\n"
}

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                           Main Script                                                                                           #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

# Pre-flight checks
check_is_debian_based
check_is_bash
check_has_sudo

# Main update
get_update_confirmation
ensure_docker_installed_and_running
check_docker_compose
ensure_docker_compose_file_exists
find_latest_github_tag "${1:-}"
github_update
get_local_ip
success_message
