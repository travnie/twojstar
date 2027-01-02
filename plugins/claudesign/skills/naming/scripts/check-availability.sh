#!/usr/bin/env bash
# check-availability.sh — Quick availability check for a product name
# Usage: bash check-availability.sh <name> [platforms...]
# Platforms: domain, npm, pypi, github, crates, rubygems, wp, telegram
# If no platforms specified, checks domain + github + npm

set -euo pipefail

NAME="${1:?Usage: check-availability.sh <name> [platforms...]}"
shift
if [ "$#" -eq 0 ]; then
  PLATFORMS=(domain github npm)
else
  PLATFORMS=("$@")
fi

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

ok()   { echo -e "  ${GREEN}AVAILABLE${NC}  $1"; }
taken(){ echo -e "  ${RED}TAKEN${NC}      $1"; }
warn() { echo -e "  ${YELLOW}UNCLEAR${NC}    $1"; }

# 404 = free, 200 = taken. Anything else (proxy 403, rate limit, no network) is not an answer.
by_status() { # <label> <url>
  local code
  code=$(curl -sL --max-time 20 -A "name-availability-check" -o /dev/null -w "%{http_code}" "$2" 2>/dev/null) || code="000"
  case "$code" in
    404) ok "$1" ;;
    200) taken "$1" ;;
    *)   warn "$1 (HTTP ${code}, check manually)" ;;
  esac
}

check_domain() { # <domain>
  local domain="$1" result
  if command -v whois &>/dev/null; then
    result=$(whois "$domain" 2>&1 || true)
    if grep -qiE "no match|not found|no data found|no entries|status: free" <<<"$result"; then
      ok "$domain"
    elif grep -qiE "registrar:|creation date:|created:|registered on|status: active" <<<"$result"; then
      taken "$domain"
    else
      warn "$domain (whois gave no clear answer)"
    fi
    return
  fi
  case "$domain" in
    *.com) by_status "$domain" "https://rdap.verisign.com/com/v1/domain/${domain}" ;;
    *.dev) by_status "$domain" "https://pubapi.registry.google/rdap/domain/${domain}" ;;
    *)     warn "$domain (no whois here and no RDAP for this TLD, check at a registrar)" ;;
  esac
}

echo "Checking availability for: ${NAME}"
echo "---"

for platform in "${PLATFORMS[@]}"; do
  case "$platform" in
    domain)   for tld in com dev io; do check_domain "${NAME}.${tld}"; done ;;
    npm)      by_status "npm: ${NAME}" "https://registry.npmjs.org/${NAME}" ;;
    pypi)     by_status "PyPI: ${NAME}" "https://pypi.org/pypi/${NAME}/json" ;;
    github)   by_status "GitHub org/user: ${NAME}" "https://github.com/${NAME}" ;;
    crates)   by_status "crates.io: ${NAME}" "https://crates.io/api/v1/crates/${NAME}" ;;
    rubygems) by_status "RubyGems: ${NAME}" "https://rubygems.org/api/v1/gems/${NAME}.json" ;;
    wp)
      result=$(curl -s --max-time 20 "https://api.wordpress.org/plugins/info/1.2/?action=plugin_information&slug=${NAME}" 2>/dev/null) || result=""
      if grep -qi "plugin not found" <<<"$result"; then
        ok "WP plugin: ${NAME}"
      elif grep -q '"slug"' <<<"$result"; then
        taken "WP plugin: ${NAME}"
      else
        warn "WP plugin: ${NAME} (no answer, check manually)"
      fi
      ;;
    telegram)
      body=$(curl -sL --max-time 20 "https://t.me/${NAME}" 2>/dev/null) || body=""
      if grep -q "tgme_page_title" <<<"$body"; then
        taken "Telegram: @${NAME}"
      else
        warn "Telegram: @${NAME} (no public profile seen, verify in the app)"
      fi
      ;;
    *)
      echo "  Unknown platform: $platform (valid: domain, npm, pypi, github, crates, rubygems, wp, telegram)"
      ;;
  esac
done

echo "---"
echo "UNCLEAR is not an answer: verify it another way. Verify AVAILABLE too before committing to a name."
