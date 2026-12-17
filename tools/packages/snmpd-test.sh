#!/usr/bin/env bash
# A real SNMP agent for the ignored `snmp_live` test (src-tauri/crates/sidegrid-server/src/snmp/tests.rs): net-snmp's snmpd in a
# container (podman, or docker), on 127.0.0.1:16161/udp only, with a v2c community and one SNMPv3 user per security setup:
# noAuthNoPriv, MD5, SHA-1/DES, SHA-224/AES-192, SHA-256/AES-128, SHA-512/AES-256 and MD5/AES-128. Nothing is installed on the
# machine itself. It writes the credentials and the agent's own answers to a file the test reads, and prints the command to run.
#
#   tools/packages/snmpd-test.sh            start it (again)
#   tools/packages/snmpd-test.sh --remove   stop it and remove its image
set -euo pipefail

NAME=sidegrid-snmpd-test
PORT=16161
RUN=$(command -v podman || command -v docker)
DIR=${XDG_RUNTIME_DIR:-/tmp}/$NAME
if [ "${1:-}" = "--remove" ]; then
  "$RUN" rm -f "$NAME" >/dev/null 2>&1 || true
  "$RUN" rmi -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$DIR"
  exit 0
fi
mkdir -p "$DIR"
printf 'FROM docker.io/library/debian:trixie-slim\nRUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends snmpd snmp && rm -rf /var/lib/apt/lists/*\n' >"$DIR/Containerfile"
"$RUN" build -q -t "$NAME" "$DIR" >/dev/null

COMMUNITY=lab-$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')
USERS="u-none:-:-:-:- u-md5:MD5:md5-passphrase:-:- u-sha:SHA-1:sha1-passphrase:DES:des-passphrase u-sha224:SHA-224:sha224-passphrase:AES-192:aes192-passphrase u-sha256:SHA-256:sha256-passphrase:AES-128:aes128-passphrase u-sha512:SHA-512:sha512-passphrase:AES-256:aes256-passphrase u-md5aes:MD5:md5aes-passphrase:AES-128:aesmd5-passphrase"
{
  echo "agentAddress udp:0.0.0.0:1161"
  echo "sysName sidegrid-snmpd-test"
  echo "rocommunity $COMMUNITY default"
  for u in $USERS; do
    IFS=: read -r name auth apass priv ppass <<<"$u"
    # net-snmp's names for the protocols
    auth=${auth/SHA-1/SHA}
    priv=${priv/AES-128/AES}
    priv=${priv/AES-/AES}
    line="createUser $name"
    [ "$auth" != "-" ] && line="$line $auth $apass"
    [ "$priv" != "-" ] && line="$line $priv $ppass"
    echo "$line"
    level=priv
    [ "$auth" = "-" ] && level=noauth
    [ "$auth" != "-" ] && [ "$priv" = "-" ] && level=auth
    echo "rouser $name $level"
  done
} >"$DIR/snmpd.conf"

"$RUN" rm -f "$NAME" >/dev/null 2>&1 || true
"$RUN" run -d --rm --name "$NAME" -p 127.0.0.1:$PORT:1161/udp -v "$DIR/snmpd.conf:/etc/snmp/snmpd.conf:ro,Z" "$NAME" \
  snmpd -f -Lo -C -c /etc/snmp/snmpd.conf >/dev/null
sleep 2
IFDESCR=$("$RUN" exec "$NAME" snmpwalk -v2c -c "$COMMUNITY" -Oqv 127.0.0.1:1161 1.3.6.1.2.1.2.2.1.2 | tr -d '"' | paste -sd, -)
{
  echo "COMMUNITY=$COMMUNITY"
  echo "SYSNAME=sidegrid-snmpd-test"
  echo "IFDESCR=$IFDESCR"
  echo "USERS=$USERS"
} >"$DIR/live.env"
echo "SIDEGRID_SNMP_TEST_HOST=127.0.0.1:$PORT SIDEGRID_SNMP_TEST_ENV=$DIR/live.env cargo test --manifest-path src-tauri/Cargo.toml -p sidegrid-server --lib snmp_live -- --ignored --nocapture"
