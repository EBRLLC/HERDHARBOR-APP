import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
spec=importlib.util.spec_from_file_location("restore",Path(__file__).with_name("offsite-cloud-restore.py"))
r=importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

class RestoreTests(unittest.TestCase):
    def test_path_traversal_and_symlink_rejected(self):
        for name,typ in [("../outside",tarfile.REGTYPE),("herdharbor-backup/database.dump",tarfile.SYMTYPE)]:
            with tempfile.TemporaryDirectory() as tmp:
                p=Path(tmp)
                with tarfile.open(p/"x.tar.gz","w:gz") as t:
                    i=tarfile.TarInfo(name)
                    i.type=typ
                    if typ==tarfile.SYMTYPE: i.linkname="/etc/passwd"
                    t.addfile(i)
                with self.assertRaises(RuntimeError): r.unpack(p/"x.tar.gz",p)
    def test_valid_inventory_and_corruption(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            (p/"objects").mkdir()
            (p/"database.dump").write_bytes(b"synthetic dump")
            (p/"roles.sql").write_bytes(b"synthetic roles")
            m={"project":r.PROJECT,"postgres_version":"170011","core_counts":dict.fromkeys(r.CORE,0),
               "objects":[],"database_sha256":r.sha(p/"database.dump"),"roles_sha256":r.sha(p/"roles.sql")}
            (p/"manifest.json").write_text(json.dumps(m))
            self.assertEqual(r.validate(p),m)
            (p/"database.dump").write_bytes(b"corrupt")
            with self.assertRaisesRegex(RuntimeError,"checksum"): r.validate(p)
    def test_filename(self):
        self.assertTrue(r.NAME.fullmatch("20261212T170710Z-49001596483-1.tar.gz.gpg"))
        self.assertFalse(r.NAME.fullmatch("../backup.tar.gz.gpg"))

    def test_bootstrap_create_only_removed(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            original=b"CREATE ROLE supabase_admin;\nALTER ROLE supabase_admin WITH SUPERUSER INHERIT;\nCREATE ROLE anon;\nGRANT anon TO authenticator WITH INHERIT FALSE GRANTED BY supabase_admin;\n"
            (p/"original").write_bytes(original)
            r.prepare_roles(p/"original",p/"prepared")
            self.assertEqual((p/"original").read_bytes(),original)
            self.assertEqual((p/"prepared").read_bytes(),original.replace(b"CREATE ROLE supabase_admin;",b"-- Bootstrap role already created by initdb."))
            (p/"original").write_bytes(b"CREATE ROLE other;\n")
            with self.assertRaises(RuntimeError): r.prepare_roles(p/"original",p/"prepared")
    def test_no_superuser_attributes_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            (p/"original").write_bytes(b"CREATE ROLE supabase_admin;\nALTER ROLE supabase_admin WITH NOSUPERUSER;\n")
            with self.assertRaises(RuntimeError): r.prepare_roles(p/"original",p/"prepared")
