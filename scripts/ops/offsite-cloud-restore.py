"""Restore an encrypted R2 backup into an offline, disposable Postgres cluster."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import uuid
from urllib.parse import urlsplit

PROJECT = "okynebbksifqppwicghj"
IMAGE = "supabase/postgres:17.6.1.136"
CORE = {"auth.users", "public.account_access", "public.herdharbor_user_data",
        "public.herdharbor_sync_manifest", "public.herdharbor_sync_records", "storage.objects"}
NAME = re.compile(r"[0-9]{8}T[0-9]{6}Z-[0-9]+-[0-9]+\.tar\.gz\.gpg")
ADMIN = "supabase_admin"

def check(ok, message):
    if not ok:
        raise RuntimeError(message)

def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def run(args, label, *, data=None, source=None, capture=False):
    # Never print restored records, raw SQL, credentials or database error context.
    opts = {"stdout": subprocess.PIPE if capture else subprocess.DEVNULL,
            "stderr": subprocess.PIPE, "check": False}
    if source is not None:
        with source.open("rb") as f:
            p = subprocess.run(args, stdin=f, **opts)
    else:
        p = subprocess.run(args, input=data, **opts)
    if p.returncode:
        # psql emits only SQLSTATE when VERBOSITY=sqlstate. Never echo stderr.
        codes = sorted(set(re.findall(rb"(?m)^(?:psql:[^\r\n]*?: )?ERROR:\s+([0-9A-Z]{5})\s*$", p.stderr or b"")))
        diagnostic = "; SQLSTATE " + ",".join(c.decode("ascii") for c in codes) if codes else ""
        raise RuntimeError(label + " failed (exit " + str(p.returncode) + diagnostic + ")")
    return p.stdout if capture else None

def unpack(archive, folder):
    with tarfile.open(archive, "r:gz") as tar:
        names = set()
        for member in tar.getmembers():
            name = member.name.rstrip("/")
            check(name not in names, "Duplicate archive entry")
            names.add(name)
            check(name in {"herdharbor-backup", "herdharbor-backup/objects",
                           "herdharbor-backup/database.dump", "herdharbor-backup/roles.sql",
                           "herdharbor-backup/manifest.json", "herdharbor-backup/archive.toc"}
                  or re.fullmatch(r"herdharbor-backup/objects/[a-f0-9]{64}", name),
                  "Unexpected archive path")
            check(member.isdir() if name in {"herdharbor-backup", "herdharbor-backup/objects"}
                  else member.isfile(), "Unsupported archive entry type")
        tar.extractall(folder, filter="data")
    return folder / "herdharbor-backup"

def validate(payload):
    m = json.loads((payload / "manifest.json").read_text())
    check(m["project"] == PROJECT and 170000 <= int(m["postgres_version"]) < 180000,
          "Unexpected source project or PostgreSQL version")
    check(set(m["core_counts"]) == CORE and all(type(n) is int and n >= 0 for n in m["core_counts"].values()),
          "Invalid core table counts")
    for file, field in [("database.dump","database_sha256"), ("roles.sql","roles_sha256")]:
        check(sha(payload / file) == m[field], "Archive member checksum mismatch")
    seen = set()
    for obj in m["objects"]:
        name = hashlib.sha256((obj["bucket"]+"\0"+obj["name"]).encode()).hexdigest()
        check(obj["file"] == name and name not in seen, "Invalid object inventory")
        seen.add(name)
        path = payload / "objects" / name
        check(path.stat().st_size == obj["size"] and sha(path) == obj["sha256"], "Storage bytes checksum mismatch")
    check(seen == {p.name for p in (payload/"objects").iterdir()}, "Storage archive inventory mismatch")
    check(len(seen) == m["core_counts"]["storage.objects"], "Storage count mismatch")
    return m

def prepare_roles(original, target):
    # The production bootstrap role (OID 10) is supabase_admin. initdb already
    # creates it in the isolated target. Remove ONLY that redundant CREATE;
    # keep its attributes, role settings, GRANTED BY clauses and memberships.
    raw = original.read_bytes()
    pattern = rb'(?m)^CREATE ROLE (?:supabase_admin|"supabase_admin");[ \t]*\r?
    name = "hh-restore-" + uuid.uuid4().hex[:12]
    # Only the disposable container receives the archive. No mounts, ports, production
    # credentials, or outbound networking. No Supabase services or external workers.
    run(["docker","pull",IMAGE],"Compatible PostgreSQL image pull")
    try:
        run(["docker","run","-d","--name",name,"--network","none","--user","postgres",
             "--cap-drop","ALL","--security-opt","no-new-privileges",
             "--entrypoint","/bin/bash",IMAGE,"-c","exec sleep infinity"],"Isolated container start")
        def execdb(args, label, **kw):
            return run(["docker","exec","-i",name]+args,label,**kw)
        mode = run(["docker","inspect","--format","{{.HostConfig.NetworkMode}}",name],
                   "Network isolation check",capture=True)
        check(mode.strip() == b"none", "Restore container is not network isolated")
        execdb(["bash","-ceu",
                'export PATH="$(pg_config --bindir):$PATH"; '
                'initdb -D /tmp/hh-db -U supabase_admin --auth-local=trust --auth-host=reject '
                '--encoding=UTF8 --no-locale >/tmp/init.log 2>&1; '
                'pg_ctl -D /tmp/hh-db -l /tmp/hh-pg.log -o "-c listen_addresses= -c unix_socket_directories=/tmp" -w start'],
                "Initialize empty PostgreSQL 17 cluster")
        def sql(statement, label):
            return execdb(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","/tmp","-U",ADMIN,
                           "-d","postgres"],label,data=statement.encode(),capture=True).decode().strip()
        check(sql("SELECT current_setting('server_version_num')::int / 10000;", "Version check") == "17",
              "Wrong restore PostgreSQL major")
        check(sql("SELECT rolname FROM pg_roles WHERE oid=10 AND rolsuper;", "Bootstrap identity check") == ADMIN,
              "Wrong bootstrap role")
        # Original roles remain unchanged, except the already-created OID 10 role.
        with tempfile.TemporaryDirectory(prefix="hh-roles-",dir=os.environ.get("RUNNER_TEMP")) as tmp:
            prepared = Path(tmp)/"roles.sql"
            prepare_roles(payload/"roles.sql",prepared)
            execdb(["psql","-X","-q","-v","ON_ERROR_STOP=1","-v","VERBOSITY=sqlstate",
                    "--single-transaction","-h","/tmp","-U",ADMIN,"-d","postgres","-f","-"],
                   "Restore original role definitions",source=prepared)
        check(sql("SELECT rolname FROM pg_roles WHERE oid=10 AND rolsuper;", "Restored bootstrap identity") == ADMIN,
              "Restored bootstrap role changed")
        print("Restored role definitions in isolated cluster.",flush=True)
        execdb(["pg_restore","--exit-on-error","--single-transaction","-h","/tmp","-U",ADMIN,"-d","postgres"],
               "Restore full database archive",source=payload/"database.dump")
        print("Restored database archive with ownership and ACLs.",flush=True)
        for key, count in sorted(manifest["core_counts"].items()):
            schema, table = key.split(".")
            actual = sql(f'SELECT count(*) FROM "{schema}"."{table}";',"Restored table count")
            check(int(actual) == count, "Restored core table count mismatch: "+key)
        # Compare extension versions, not just the extension names.
        ext = json.loads(sql("SELECT coalesce(json_agg(json_build_array(extname,extversion)), '[]') FROM pg_extension;","Extension inventory"))
        check(sorted(ext) == sorted(manifest["extensions"]), "Restored extension versions differ")
        schemas = json.loads(sql("SELECT coalesce(json_agg(nspname), '[]') FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema';","Schema inventory"))
        check(sorted(schemas) == sorted(manifest["schemas"]), "Restored schema inventory differs")
        rows = json.loads(sql("SELECT coalesce(json_agg(json_build_array(bucket_id,name,id::text,version,metadata->>'size')), '[]') FROM storage.objects;","Restored storage inventory"))
        expected = sorted((o["bucket"],o["name"],o["id"],o["version"],o["size"]) for o in manifest["objects"])
        actual = sorted((b,n,i,v,int(s) if s is not None else None) for b,n,i,v,s in rows)
        check(len(actual)==len(expected) and all(a[:4]==e[:4] and (a[4] is None or a[4]==e[4]) for a,e in zip(actual,expected)),
              "Restored storage metadata mismatch")
        print("Core row counts, schemas, extensions, storage metadata and archived object hashes verified.",flush=True)
    finally:
        p = subprocess.run(["docker","rm","-f","-v",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        # If a container exists after cleanup, fail the drill.
        probe = subprocess.run(["docker","inspect",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        check(probe.returncode != 0, "Disposable restore container cleanup failed")

def main():
    name = os.environ["HH_RESTORE_OBJECT"]
    expected = os.environ["HH_RESTORE_SHA256"]
    check(NAME.fullmatch(name) and re.fullmatch("[a-f0-9]{64}",expected),"Invalid backup identifier or checksum")
    endpoint = os.environ["HH_BACKUP_ENDPOINT"]
    parsed = urlsplit(endpoint)
    check(parsed.scheme=="https" and re.fullmatch(r"[a-f0-9]{32}\.r2\.cloudflarestorage\.com",parsed.hostname or "")
          and not parsed.username and not parsed.password and not parsed.query and not parsed.fragment
          and parsed.path in ("","/") and parsed.port in (None,443),"Expected Cloudflare R2 HTTPS endpoint")
    dest = os.environ["HH_BACKUP_DESTINATION"].rstrip("/")
    check(dest=="s3://herdharbor-production-backups/herdharbor","Unexpected backup bucket or prefix")
    secret = os.environ["HH_BACKUP_PASSPHRASE"]
    check(len(secret)>=40 and "\n" not in secret and "\r" not in secret,"Invalid passphrase configuration")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="hh-restore-",dir=os.environ.get("RUNNER_TEMP")) as tmp:
        root=Path(tmp)
        cipher=root/"backup.gpg"
        run(["aws","--endpoint-url",endpoint,"s3","cp","--only-show-errors","--no-progress",
             dest+"/"+name,str(cipher)],"R2 download")
        check(sha(cipher)==expected,"Offsite ciphertext checksum mismatch")
        home=root/"gnupg"
        home.mkdir(mode=0o700)
        plain=root/"backup.tar.gz"
        run(["gpg","--homedir",str(home),"--batch","--no-symkey-cache","--pinentry-mode","loopback",
             "--passphrase-fd","0","--decrypt","--output",str(plain),str(cipher)],
            "Decrypt offsite backup",data=(secret+"\n").encode())
        payload=unpack(plain,root)
        manifest=validate(payload)
        print("Downloaded, decrypted and verified actual offsite archive and storage bytes.",flush=True)
        restore(payload,manifest)
        print("ISOLATED DATABASE RESTORE PASSED. Auth/API, Vault key, live Storage service and project configuration remain separate gates.",flush=True)

if __name__=="__main__":
    try:
        main()
    except Exception as e:
        # Only our constant diagnostic messages are public; unexpected exceptions
        # may include secret values or user data.
        print("RESTORE FAILED:",str(e) if type(e) is RuntimeError else type(e).__name__,file=sys.stderr)
        sys.exit(1)

    revised, count = re.subn(pattern, b"-- Bootstrap role already created by initdb.", raw)
    check(count == 1, "Expected exactly one bootstrap CREATE ROLE statement")
    check(re.search(rb'(?m)^ALTER ROLE (?:supabase_admin|"supabase_admin") WITH SUPERUSER\b', revised),
          "Expected archived bootstrap superuser attributes")
    target.write_bytes(revised)

def restore(payload, manifest):
    name = "hh-restore-" + uuid.uuid4().hex[:12]
    # Only the disposable container receives the archive. No mounts, ports, production
    # credentials, or outbound networking. No Supabase services or external workers.
    run(["docker","pull",IMAGE],"Compatible PostgreSQL image pull")
    try:
        run(["docker","run","-d","--name",name,"--network","none","--user","postgres",
             "--cap-drop","ALL","--security-opt","no-new-privileges",
             "--entrypoint","/bin/bash",IMAGE,"-c","exec sleep infinity"],"Isolated container start")
        def execdb(args, label, **kw):
            return run(["docker","exec","-i",name]+args,label,**kw)
        mode = run(["docker","inspect","--format","{{.HostConfig.NetworkMode}}",name],
                   "Network isolation check",capture=True)
        check(mode.strip() == b"none", "Restore container is not network isolated")
        execdb(["bash","-ceu",
                'export PATH="$(pg_config --bindir):$PATH"; '
                'initdb -D /tmp/hh-db -U supabase_admin --auth-local=trust --auth-host=reject '
                '--encoding=UTF8 --no-locale >/tmp/init.log 2>&1; '
                'pg_ctl -D /tmp/hh-db -l /tmp/hh-pg.log -o "-c listen_addresses= -c unix_socket_directories=/tmp" -w start'],
                "Initialize empty PostgreSQL 17 cluster")
        def sql(statement, label):
            return execdb(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","/tmp","-U",ADMIN,
                           "-d","postgres"],label,data=statement.encode(),capture=True).decode().strip()
        check(sql("SELECT current_setting('server_version_num')::int / 10000;", "Version check") == "17",
              "Wrong restore PostgreSQL major")
        # Original role definitions are password-free; bootstrap uses a distinct role.
        execdb(["psql","-X","-q","-v","ON_ERROR_STOP=1","-h","/tmp","-U",ADMIN,"-d","postgres"],
               "Restore original role definitions",source=payload/"roles.sql")
        print("Restored role definitions in isolated cluster.",flush=True)
        execdb(["pg_restore","--exit-on-error","--single-transaction","-h","/tmp","-U",ADMIN,"-d","postgres"],
               "Restore full database archive",source=payload/"database.dump")
        print("Restored database archive with ownership and ACLs.",flush=True)
        for key, count in sorted(manifest["core_counts"].items()):
            schema, table = key.split(".")
            actual = sql(f'SELECT count(*) FROM "{schema}"."{table}";',"Restored table count")
            check(int(actual) == count, "Restored core table count mismatch: "+key)
        # Compare extension versions, not just the extension names.
        ext = json.loads(sql("SELECT coalesce(json_agg(json_build_array(extname,extversion)), '[]') FROM pg_extension;","Extension inventory"))
        check(sorted(ext) == sorted(manifest["extensions"]), "Restored extension versions differ")
        schemas = json.loads(sql("SELECT coalesce(json_agg(nspname), '[]') FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema';","Schema inventory"))
        check(sorted(schemas) == sorted(manifest["schemas"]), "Restored schema inventory differs")
        rows = json.loads(sql("SELECT coalesce(json_agg(json_build_array(bucket_id,name,id::text,version,metadata->>'size')), '[]') FROM storage.objects;","Restored storage inventory"))
        expected = sorted((o["bucket"],o["name"],o["id"],o["version"],o["size"]) for o in manifest["objects"])
        actual = sorted((b,n,i,v,int(s) if s is not None else None) for b,n,i,v,s in rows)
        check(len(actual)==len(expected) and all(a[:4]==e[:4] and (a[4] is None or a[4]==e[4]) for a,e in zip(actual,expected)),
              "Restored storage metadata mismatch")
        print("Core row counts, schemas, extensions, storage metadata and archived object hashes verified.",flush=True)
    finally:
        p = subprocess.run(["docker","rm","-f","-v",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        # If a container exists after cleanup, fail the drill.
        probe = subprocess.run(["docker","inspect",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        check(probe.returncode != 0, "Disposable restore container cleanup failed")

def main():
    name = os.environ["HH_RESTORE_OBJECT"]
    expected = os.environ["HH_RESTORE_SHA256"]
    check(NAME.fullmatch(name) and re.fullmatch("[a-f0-9]{64}",expected),"Invalid backup identifier or checksum")
    endpoint = os.environ["HH_BACKUP_ENDPOINT"]
    parsed = urlsplit(endpoint)
    check(parsed.scheme=="https" and re.fullmatch(r"[a-f0-9]{32}\.r2\.cloudflarestorage\.com",parsed.hostname or "")
          and not parsed.username and not parsed.password and not parsed.query and not parsed.fragment
          and parsed.path in ("","/") and parsed.port in (None,443),"Expected Cloudflare R2 HTTPS endpoint")
    dest = os.environ["HH_BACKUP_DESTINATION"].rstrip("/")
    check(dest=="s3://herdharbor-production-backups/herdharbor","Unexpected backup bucket or prefix")
    secret = os.environ["HH_BACKUP_PASSPHRASE"]
    check(len(secret)>=40 and "\n" not in secret and "\r" not in secret,"Invalid passphrase configuration")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="hh-restore-",dir=os.environ.get("RUNNER_TEMP")) as tmp:
        root=Path(tmp)
        cipher=root/"backup.gpg"
        run(["aws","--endpoint-url",endpoint,"s3","cp","--only-show-errors","--no-progress",
             dest+"/"+name,str(cipher)],"R2 download")
        check(sha(cipher)==expected,"Offsite ciphertext checksum mismatch")
        home=root/"gnupg"
        home.mkdir(mode=0o700)
        plain=root/"backup.tar.gz"
        run(["gpg","--homedir",str(home),"--batch","--no-symkey-cache","--pinentry-mode","loopback",
             "--passphrase-fd","0","--decrypt","--output",str(plain),str(cipher)],
            "Decrypt offsite backup",data=(secret+"\n").encode())
        payload=unpack(plain,root)
        manifest=validate(payload)
        print("Downloaded, decrypted and verified actual offsite archive and storage bytes.",flush=True)
        restore(payload,manifest)
        print("ISOLATED DATABASE RESTORE PASSED. Auth/API, Vault key, live Storage service and project configuration remain separate gates.",flush=True)

if __name__=="__main__":
    try:
        main()
    except Exception as e:
        # Only our constant diagnostic messages are public; unexpected exceptions
        # may include secret values or user data.
        print("RESTORE FAILED:",str(e) if type(e) is RuntimeError else type(e).__name__,file=sys.stderr)
        sys.exit(1)
