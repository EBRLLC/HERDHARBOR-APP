"""Real secret-free role and archive roundtrip using the identical restore target."""
import importlib.util
import json
from pathlib import Path
import tempfile
import uuid
import subprocess
spec=importlib.util.spec_from_file_location("restore",Path(__file__).with_name("offsite-cloud-restore.py"))
r=importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
name="hh-synthetic-source-"+uuid.uuid4().hex[:8]
r.run(["docker","pull",r.IMAGE],"Synthetic image pull")
try:
    r.run(["docker","run","-d","--name",name,"--network","none","--user","postgres",
           "--cap-drop","ALL","--security-opt","no-new-privileges","--entrypoint","/bin/bash",r.IMAGE,
           "-c","exec sleep infinity"],"Synthetic source start")
    def db(args,label,**kw):
        return r.run(["docker","exec","-i",name]+args,label,**kw)
    db(["bash","-ceu",'export PATH="$(pg_config --bindir):$PATH"; initdb -D /tmp/hh-db -U supabase_admin --auth-local=trust --auth-host=reject --encoding=UTF8 --no-locale >/tmp/init.log 2>&1; pg_ctl -D /tmp/hh-db -l /tmp/hh-pg.log -o "-c listen_addresses= -c unix_socket_directories=/tmp" -w start'],"Initialize synthetic source")
    def sql(s):
        return db(["psql","-X","-qAt","-v","ON_ERROR_STOP=1","-h","/tmp","-U",r.ADMIN,"-d","postgres"],"Synthetic SQL",data=s.encode(),capture=True).decode().strip()
    sql("""CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticator LOGIN NOINHERIT;
CREATE ROLE postgres LOGIN CREATEROLE BYPASSRLS;
GRANT anon TO authenticator WITH INHERIT FALSE GRANTED BY supabase_admin;
GRANT anon TO postgres WITH ADMIN TRUE GRANTED BY supabase_admin;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE auth.users(id int primary key);
INSERT INTO auth.users VALUES(1);
CREATE TABLE public.account_access(id int);
CREATE TABLE public.herdharbor_user_data(id int);
CREATE TABLE public.herdharbor_sync_manifest(id int);
CREATE TABLE public.herdharbor_sync_records(id int);
CREATE TABLE storage.objects(bucket_id text,name text,id uuid,version text,metadata jsonb);
ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY synthetic ON auth.users TO anon USING (false);
GRANT SELECT ON auth.users TO anon;
ALTER TABLE public.account_access OWNER TO postgres;
""")
    with tempfile.TemporaryDirectory() as tmp:
        p=Path(tmp)
        (p/"objects").mkdir()
        (p/"roles.sql").write_bytes(db(["pg_dumpall","--roles-only","--no-role-passwords","-h","/tmp","-U",r.ADMIN,"-l","postgres"],"Synthetic role dump",capture=True))
        (p/"database.dump").write_bytes(db(["pg_dump","-Fc","-h","/tmp","-U",r.ADMIN,"postgres"],"Synthetic database dump",capture=True))
        m={"project":r.PROJECT,"postgres_version":sql("SELECT current_setting('server_version_num');"),
           "core_counts":{k:int(sql("SELECT count(*) FROM "+k+";")) for k in r.CORE},
           "schemas":json.loads(sql("SELECT json_agg(nspname) FROM pg_namespace WHERE nspname NOT LIKE 'pg_%' AND nspname <> 'information_schema';")),
           "extensions":json.loads(sql("SELECT json_agg(json_build_array(extname,extversion)) FROM pg_extension;")),
           "objects":[],"database_sha256":r.sha(p/"database.dump"),"roles_sha256":r.sha(p/"roles.sql")}
        (p/"manifest.json").write_text(json.dumps(m))
        r.restore(p,r.validate(p))
        print("Synthetic PostgreSQL role-grant and full archive roundtrip PASSED.")
finally:
    subprocess.run(["docker","rm","-f","-v",name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=False)
