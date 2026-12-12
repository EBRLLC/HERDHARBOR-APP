import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("backup", Path(__file__).with_name("offsite-cloud-backup.py"))
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)

class BackupTests(unittest.TestCase):
    def settings(self):
        return {
            "HH_BACKUP_DB_URL": "postgresql://postgres.synthetic:placeholder@pooler.example/postgres",
            "HH_BACKUP_ENDPOINT": "https://private.example",
            "HH_BACKUP_DESTINATION": "s3://private-bucket/herdharbor",
            "HH_BACKUP_PASSPHRASE": "synthetic-test-passphrase-" * 2,
            "HH_BACKUP_STORAGE_KEY": "synthetic",
            "AWS_ACCESS_KEY_ID": "synthetic",
            "AWS_SECRET_ACCESS_KEY": "synthetic",
            "AWS_DEFAULT_REGION": "us-east-1",
        }
    def test_exact_project_and_ssl(self):
        env = self.settings()
        env["HH_BACKUP_DB_URL"] = f"postgresql://postgres:placeholder@db.{backup.PROJECT}.supabase.co/postgres?sslmode=require"
        with patch.dict(os.environ, env, clear=True):
            self.assertEqual(backup.validate_settings()[2],env["HH_BACKUP_DESTINATION"])
            os.environ["HH_BACKUP_DB_URL"] = env["HH_BACKUP_DB_URL"].replace("require","disable")
            with self.assertRaises(RuntimeError):
                backup.validate_settings()
    def test_wrong_project_and_insecure_destination_rejected(self):
        env = self.settings()
        with patch.dict(os.environ, env, clear=True):
            with self.assertRaises(RuntimeError):
                backup.validate_settings()
            os.environ["HH_BACKUP_DB_URL"] = f"postgresql://postgres:placeholder@db.{backup.PROJECT}.supabase.co/postgres"
            os.environ["HH_BACKUP_ENDPOINT"] = "http://private.example"
            with self.assertRaises(RuntimeError):
                backup.validate_settings()
            os.environ["HH_BACKUP_ENDPOINT"] = f"https://{backup.PROJECT}.supabase.co"
            with self.assertRaises(RuntimeError):
                backup.validate_settings()
    def test_missing_secret_fails_closed(self):
        env = self.settings()
        env["HH_BACKUP_DB_URL"] = f"postgresql://postgres:placeholder@db.{backup.PROJECT}.supabase.co/postgres"
        del env["HH_BACKUP_STORAGE_KEY"]
        with patch.dict(os.environ, env, clear=True), self.assertRaises(RuntimeError):
            backup.validate_settings()
    def test_digest_and_subprocess_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"synthetic"
            path.write_bytes(b"abc")
            self.assertEqual(backup.digest(path),"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        with self.assertRaisesRegex(RuntimeError, "synthetic failed"):
            backup.command(["python3","-c","raise SystemExit(4)"],"synthetic")

if __name__ == "__main__":
    unittest.main()
