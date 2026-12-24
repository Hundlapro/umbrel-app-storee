#!/usr/bin/env bash
# Certificates like the ones in CyberGhost's ZIP file. usage: certs.sh <dir>
set -euo pipefail
mkdir -p "$1"; cd "$1"
{
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -subj /CN=ca -days 30
  openssl genrsa -traditional -out client.key 2048
  openssl req -x509 -key client.key -out client.crt -subj /CN=client -days 30
} 2>/dev/null
