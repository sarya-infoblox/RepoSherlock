#!/usr/bin/env bash
# Rebuild ca-bundle.pem = certifi roots + macOS keychain roots (incl. the
# corporate TLS-inspection root). Re-run if outbound HTTPS starts failing
# with CERTIFICATE_VERIFY_FAILED, or after the proxy CA is rotated.
set -euo pipefail
cd "$(dirname "$0")/.."
{
  .venv/bin/python -c "import certifi; print(open(certifi.where()).read(), end='')"
  security find-certificate -a -p /Library/Keychains/System.keychain
  security find-certificate -a -p /System/Library/Keychains/SystemRootCertificates.keychain
} > certs/ca-bundle.pem
echo "wrote certs/ca-bundle.pem ($(grep -c 'BEGIN CERTIFICATE' certs/ca-bundle.pem) certificates)"
