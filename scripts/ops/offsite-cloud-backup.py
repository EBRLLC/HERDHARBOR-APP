"""Production capture only; does not change the source or claim a full restore."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

PROJECT = "okynebbksifqppwicghj"
PG = Path("/usr/lib/postgresql/17/bin")
CORE = (
    ("auth", "users"), ("public", "account_access"),
    ("public", "herdharbor_user_data"), ("public", "herdharbor_sync_manifest"),
    ("public", "herdharbor_sync_records"), ("storage", "objects"),
)
SOURCE = "https://" + PROJECT + ".supabase.co"

def required(name):
    value = os.environ.get(name, "")
    if not value:
        raise RuntimeError("Missing configuration: " + name)
    return value

def validate_settings():
    dsn = required("HH_BACKUP_DB_URL")
    uri = urlsplit(dsn)
    if uri.scheme not in ("postgres", "postgresql") or uri.port not in (5432, None):
        raise RuntimeError("Use a PostgreSQL direct or session-pooler URL")
    from urllib.parse import unquote, parse_qs
    user = unquote(uri.username or "")
    direct = uri.hostname == "db." + PROJECT + ".supabase.co"
    pooled = (uri.hostname or "").endswith(".pooler.supabase.com") and user == "postgres." + PROJECT
    if not ((direct and user == "postgres") or pooled) or uri.path != "/postgres":
        raise RuntimeError("Database URL does not identify the production project")
    params = parse_qs(uri.query, keep_blank_values=True)
    if set(params) - {"sslmode"} or params.get("sslmode", ["require"]) not in (["require"], ["verify-full"]):
        raise RuntimeError("Database connection must enforce SSL; unsupported connection options")
    endpoint = required("HH_BACKUP_ENDPOINT")
    target = urlsplit(endpoint)
    if target.scheme != "https" or not target.hostname or target.username or target.password or target.query or target.fragment:
        raise RuntimeError("An independent HTTPS object-storage endpoint is required")
    if target.hostname.endswith((".supabase.co", ".supabase.com")):
        raise RuntimeError("Use a backup destination independent of production Supabase")
    dest = required("HH_BACKUP_DESTINATION")
    if not re.fullmatch(r"s3://[a-z0-9][a-z0-9.-]{1,61}[a-z0-9](?:/[A-Za-z0-9_/-]+)?", dest):
        raise RuntimeError("Invalid S3 backup bucket/prefix")
    secret = required("HH_BACKUP_PASSPHRASE")
    if len(secret) < 40 or "\n" in secret or "\r" in secret:
        raise RuntimeError("Use a randomly generated backup passphrase of at least 40 characters")
    required("HH_BACKUP_STORAGE_KEY")
    required("AWS_ACCESS_KEY_ID")
    required("AWS_SECRET_ACCESS_KEY")
    required("AWS_DEFAULT_REGION")
    return dsn, endpoint, dest.rstrip("/"), secret

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def command(args, label, *, env=None, input_bytes=None, output=None):
    # No database rows, object names, credentials or subprocess errors reach public logs.
    result = subprocess.run(args, env=env, input=input_bytes,
                            stdout=output if output is not None else subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, check=False)
    if result.returncode:
        raise RuntimeError(label + " failed (exit " + str(result.returncode) + ")")

def inventory(cur):
    cur.execute("select bucket_id, name, id::text, version, updated_at::text, metadata->>'size' from storage.objects order by bucket_id,name")
    return cur.fetchall()

def download_objects(rows, folder, key):
    records = []
    folder.mkdir()
    for bucket, name, object_id, version, updated_at, size in rows:
        if not bucket or not name or any(part in (".", "..") for part in name.split("/")):
            raise RuntimeError("Unsupported storage object path; backup incomplete")
        url = SOURCE + "/storage/v1/object/authenticated/" + quote(bucket, safe="") + "/" + quote(name, safe="/")
        req = Request(url, headers={"Authorization": "Bearer " + key, "apikey": key, "Accept-Encoding": "identity"})
        # Reject redirects so privileged credentials never leave the fixed source host.
        from urllib.request import build_opener, HTTPRedirectHandler
        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, *args, **kwargs):
                raise RuntimeError("Unexpected storage redirect")
        path = folder / hashlib.sha256((bucket + "\0" + name).encode()).hexdigest()
        with build_opener(NoRedirect()).open(req, timeout=90) as response, path.open("xb") as f:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                f.write(chunk)
        if size is not None and path.stat().st_size != int(size):
            raise RuntimeError("Storage object size mismatch")
        records.append({"bucket":bucket,"name":name,"id":object_id,"version":version,
                        "updated_at":updated_at,"size":path.stat().st_size,"sha256":digest(path),"file":path.name})
    return records

def capture(root, dsn, storage_key):
    import psycopg2
    from psycopg2 import sql
    # Source role is forced read-only at connection and transaction boundaries.
    options = "-c default_transaction_read_only=on -c statement_timeout=0"
    from urllib.parse import parse_qs
    sslmode = parse_qs(urlsplit(dsn).query).get("sslmode", ["require"])[0]
    conn = psycopg2.connect(dsn, sslmode=sslmode, options=options, connect_timeout=20)
    conn.set_session(readonly=True, isolation_level="REPEATABLE READ")
    try:
        with conn.cursor() as cur:
            cur.execute("select pg_export_snapshot(), current_setting('server_version_num')")
            snapshot, version = cur.fetchone()
            if not 170000 <= int(version) < 180000:
                raise RuntimeError("Unexpected PostgreSQL major version")
            cur.execute("select current_setting('transaction_read_only')")
            if cur.fetchone()[0] != "on":
                raise RuntimeError("Source transaction is not read-only")
            counts = {}
            for schema, table in CORE:
                cur.execute(sql.SQL("select count(*) from {}.{}").format(sql.Identifier(schema),sql.Identifier(table)))
                counts[schema+"."+table] = cur.fetchone()[0]
            before = inventory(cur)
            cur.execute("select nspname from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema' order by nspname")
            schemas = [r[0] for r in cur.fetchall()]
            cur.execute("select extname,extversion from pg_extension order by extname")
            extensions = cur.fetchall()
            # Raw archive includes custom auth/storage definitions and application-private schemas.
            # Retain ACLs and owners in the archive. Restore requires a compatible Supabase target.
            from urllib.parse import unquote, parse_qs
            parsed = urlsplit(dsn)
            pg_env = {k:v for k,v in os.environ.items() if not k.startswith("PG")}
            pg_env.update(PGHOST=parsed.hostname, PGPORT=str(parsed.port or 5432),
                          PGUSER=unquote(parsed.username or ""), PGPASSWORD=unquote(parsed.password or ""),
                          PGDATABASE="postgres", PGSSLMODE=parse_qs(parsed.query).get("sslmode",["require"])[0],
                          PGOPTIONS=options, PGCONNECT_TIMEOUT="20")
            command([str(PG/"pg_dump"),"--no-password","--format=custom","--snapshot="+snapshot,
                     "--file="+str(root/"database.dump")], "Database snapshot", env=pg_env)
            command([str(PG/"pg_dumpall"),"--no-password","--roles-only","--no-role-passwords",
                     "--database=postgres","--file="+str(root/"roles.sql")], "Role definitions", env=pg_env)
            with (root/"archive.toc").open("wb") as out:
                command([str(PG/"pg_restore"),"--list",str(root/"database.dump")],"Archive catalog",output=out)
            toc = (root/"archive.toc").read_text()
            for schema,table in CORE:
                if not re.search(r"\bTABLE DATA "+re.escape(schema)+" "+re.escape(table)+r"\s",toc):
                    raise RuntimeError("Required table absent from archive")
            objects = download_objects(before, root/"objects", storage_key)
            # Read a fresh snapshot for consistency with separately fetched object bytes.
            conn.rollback()
            with conn.cursor() as fresh:
                if inventory(fresh) != before:
                    raise RuntimeError("Storage changed during capture; rerun backup")
            manifest = {"project":PROJECT,"created_utc":datetime.now(timezone.utc).isoformat(),
                        "postgres_version":version,"schemas":schemas,"extensions":extensions,
                        "core_counts":counts,"objects":objects,"database_sha256":digest(root/"database.dump"),
                        "roles_sha256":digest(root/"roles.sql"),
                        "verification":"capture and archive integrity only; compatible isolated restore still required"}
            (root/"manifest.json").write_text(json.dumps(manifest,indent=2),encoding="utf-8")
            print("Captured database archive and",len(objects),"storage objects; required tables present.",flush=True)
    finally:
        conn.rollback()
        conn.close()

def main():
    dsn,endpoint,dest,secret = validate_settings()
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="hh-offsite-",dir=os.environ.get("RUNNER_TEMP")) as tmp:
        root = Path(tmp)
        payload = root/"payload"
        payload.mkdir()
        capture(payload,dsn,required("HH_BACKUP_STORAGE_KEY"))
        # Never upload unencrypted files, logs, or GitHub Actions artifacts.
        plain = root/"backup.tar.gz"
        with tarfile.open(plain,"w:gz") as tar:
            tar.add(payload,arcname="herdharbor-backup")
        encrypted = root/"backup.tar.gz.gpg"
        downloaded = root/"downloaded.gpg"
        verified = root/"verified.tar.gz"
        gpg_home = root/"gnupg"
        gpg_home.mkdir(mode=0o700)
        gpg = ["gpg","--homedir",str(gpg_home),"--batch","--yes","--no-symkey-cache","--pinentry-mode","loopback","--passphrase-fd","0"]
        pass_bytes = (secret+"\n").encode()
        command(gpg+["--symmetric","--cipher-algo","AES256","--s2k-mode","3","--s2k-digest-algo","SHA512",
                     "--output",str(encrypted),str(plain)],"Encryption",input_bytes=pass_bytes)
        # Prove the encrypted copy is decryptable before uploading.
        command(gpg+["--decrypt","--output",str(verified),str(encrypted)],"Decryption check",input_bytes=pass_bytes)
        if digest(verified)!=digest(plain):
            raise RuntimeError("Decrypted archive mismatch")
        name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")+"-"+os.environ.get("GITHUB_RUN_ID","manual")+"-"+os.environ.get("GITHUB_RUN_ATTEMPT","1")+".tar.gz.gpg"
        if not re.fullmatch(r"[A-Za-z0-9.-]+",name):
            raise RuntimeError("Invalid backup filename")
        uri = dest+"/"+name
        aws = ["aws","--endpoint-url",endpoint,"s3","cp","--only-show-errors","--no-progress"]
        command(aws+[str(encrypted),uri],"Offsite upload")
        command(aws+[uri,str(downloaded)],"Offsite read-back")
        if digest(downloaded)!=digest(encrypted):
            raise RuntimeError("Offsite ciphertext mismatch")
        print("Verified offsite encrypted archive:",name,"SHA256",digest(downloaded),flush=True)
        print("Full isolated Supabase restoration is NOT verified by this job.",flush=True)

if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Database and HTTP libraries can embed sensitive details in exceptions.
        safe = str(error) if type(error) is RuntimeError else type(error).__name__
        if any(os.environ.get(k) and os.environ[k] in safe for k in ("HH_BACKUP_DB_URL","HH_BACKUP_STORAGE_KEY","HH_BACKUP_PASSPHRASE","AWS_SECRET_ACCESS_KEY","AWS_ACCESS_KEY_ID")):
            safe = "Sensitive failure detail suppressed"
        print("BACKUP FAILED:",safe,file=sys.stderr)
        sys.exit(1)
