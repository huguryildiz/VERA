#!/usr/bin/env bash
# Health check for one Supabase project: database (via a light public RPC)
# and Auth (its health endpoint). Each check gets up to 3 attempts, 20 s
# apart; it passes if any attempt returns 200 within the time limit. Exits
# non-zero if any check never passes, so a scheduled GitHub run fails and
# GitHub notifies the workflow owner.
#
# Usage: check-db-health.sh <label> <supabase-url> <anon-key>
set -uo pipefail

LABEL="$1"
URL="$2"
KEY="$3"
LIMIT_S="${HEALTH_LIMIT_S:-5}"     # max seconds for a healthy response
ATTEMPTS="${HEALTH_ATTEMPTS:-3}"   # tries per check before declaring failure
PAUSE_S="${HEALTH_PAUSE_S:-20}"    # wait between tries

# One probe: prints "<http_code> <seconds>"; curl gives up after 2 x limit.
probe() {
  local method="$1" path="$2"
  curl -s -o /dev/null -w "%{http_code} %{time_total}" --max-time $((LIMIT_S * 2)) \
    -X "$method" "$URL$path" \
    -H "apikey: $KEY" -H "Authorization: Bearer $KEY" \
    -H "Content-Type: application/json" \
    ${4:+-d "$4"} || echo "000 $((LIMIT_S * 2))"
}

# Runs one named check with retries; returns 0 when an attempt is healthy.
check() {
  local name="$1" method="$2" path="$3" body="${4:-}"
  for i in $(seq 1 "$ATTEMPTS"); do
    read -r code secs <<<"$(probe "$method" "$path" "$body")"
    if [[ "$code" == "200" ]] && awk -v s="$secs" -v l="$LIMIT_S" 'BEGIN{exit !(s < l)}'; then
      echo "ok    $LABEL $name: HTTP $code in ${secs}s (attempt $i)"
      return 0
    fi
    echo "slow  $LABEL $name: HTTP $code in ${secs}s (attempt $i/$ATTEMPTS)"
    [[ "$i" -lt "$ATTEMPTS" ]] && sleep "$PAUSE_S"
  done
  echo "::error title=$LABEL $name unhealthy::$LABEL $name did not return HTTP 200 within ${LIMIT_S}s in $ATTEMPTS attempts. If it persists, restart the project in the Supabase dashboard (Settings → General → Restart project)."
  return 1
}

status=0
check "database" POST "/rest/v1/rpc/rpc_public_auth_flags" '{}' || status=1
check "auth"     GET  "/auth/v1/health" || status=1
exit "$status"
