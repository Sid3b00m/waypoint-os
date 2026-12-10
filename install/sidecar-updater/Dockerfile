FROM alpine:3.20

# Docker CLI + compose + buildx: build the new release's images on this machine and recreate
# containers. curl + tar: download the release source from GitHub. jq: read request/status files.
RUN apk add --no-cache docker-cli docker-cli-compose docker-cli-buildx bash jq curl tar gzip coreutils

# Update watcher + the GitHub install helpers it sources
COPY update-watcher.sh waypoint-update-lib.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/update-watcher.sh

# Create shared communication directory
RUN mkdir -p /shared

WORKDIR /shared

CMD ["/usr/local/bin/update-watcher.sh"]
