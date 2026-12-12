#!/usr/bin/env bash
set -euo pipefail
# Ubuntu 24.04 ships PostgreSQL 16 by default. Use the signed PGDG repo
# only when the exact PostgreSQL 17 client is not already available.
. /etc/os-release
test "${VERSION_CODENAME}" = noble
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends ca-certificates curl gnupg python3-psycopg2
if ! test -x /usr/lib/postgresql/17/bin/pg_dump || ! test -x /usr/lib/postgresql/17/bin/pg_dumpall || ! test -x /usr/lib/postgresql/17/bin/pg_restore; then
  key_dir=/usr/share/postgresql-common/pgdg
  sudo install -d -m 0755 "$key_dir"
  key_file="$(mktemp)"
  trap 'rm -f "$key_file"' EXIT
  curl --fail --silent --show-error --retry 3 --location https://www.postgresql.org/media/keys/ACCC4CF8.asc --output "$key_file"
  fingerprint="$(gpg --batch --show-keys --with-colons "$key_file" | awk -F: '$1=="fpr" && !found {print $10; found=1}')"
  test "$fingerprint" = B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8
  sudo install -m 0644 "$key_file" "$key_dir/apt.postgresql.org.asc"
  # Replace any runner-supplied PGDG source to avoid conflicting Signed-By settings.
  sudo rm -f /etc/apt/sources.list.d/pgdg.list /etc/apt/sources.list.d/pgdg.sources
  printf '%s\n' 'Types: deb' 'URIs: https://apt.postgresql.org/pub/repos/apt' 'Suites: noble-pgdg' 'Components: main' "Signed-By: $key_dir/apt.postgresql.org.asc" | sudo tee /etc/apt/sources.list.d/pgdg.sources >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends postgresql-client-17
fi
for tool in pg_dump pg_dumpall pg_restore; do
  version="$(/usr/lib/postgresql/17/bin/$tool --version)"
  printf '%s\n' "$version"
  [[ "$version" =~ \(PostgreSQL\)\ 17\. ]]
done
/usr/bin/python3 -c 'import psycopg2'
gpg --version | head -n 1
aws --version
