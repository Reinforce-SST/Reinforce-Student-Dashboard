"""Regression coverage for admin roles, directory, and image uploads."""

import io
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.security import get_current_user
from app.api.v1.endpoints import events, users
from app.services.firebase import upload_file_to_storage
from app.services.images import ImageRejected, read_image
from tests.helpers.nested_firestore import NestedFirestore

ADMIN = {"uid": "admin-uid", "email": "admin@sst.scaler.com", "admin": True}
MEMBER = {"uid": "member-uid", "email": "member@sst.scaler.com"}
PNG = b"\x89PNG\r\n\x1a\n" + b"test image"


class ImageUploadTests(unittest.TestCase):
    def test_image_validation_checks_real_size_and_signature(self):
        self.assertEqual(read_image(io.BytesIO(PNG), "image/png"), (PNG, "png"))
        for payload, media_type in ((b"", "image/png"), (b"not png", "image/png"), (PNG, "image/svg+xml"), (PNG + b"x" * (5 * 1024 * 1024), "image/png")):
            with self.subTest(media_type=media_type, length=len(payload)):
                with self.assertRaises(ImageRejected):
                    read_image(io.BytesIO(payload), media_type)

    def test_storage_url_has_token_for_private_bucket(self):
        blob = Mock(metadata=None)
        bucket = Mock(name="club.appspot.com")
        bucket.blob.return_value = blob
        with patch("app.services.firebase.get_bucket", return_value=bucket):
            url = upload_file_to_storage(io.BytesIO(PNG), "events/media/test image.png", "image/png", shareable=True)
        self.assertIn("events%2Fmedia%2Ftest%20image.png?alt=media&token=", url)
        self.assertEqual(blob.metadata["firebaseStorageDownloadTokens"], url.split("token=")[1])
        blob.upload_from_file.assert_called_once()

    def test_private_upload_does_not_issue_public_token(self):
        blob = Mock(metadata=None)
        bucket = Mock(name="club.appspot.com")
        bucket.blob.return_value = blob
        with patch("app.services.firebase.get_bucket", return_value=bucket):
            url = upload_file_to_storage(io.BytesIO(b"%PDF-test"), "spgs/private.pdf", "application/pdf")
        self.assertNotIn("token=", url)
        self.assertIsNone(blob.metadata)


class AdminWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.db = NestedFirestore({
            "users/admin-uid": {"id": "admin-uid", "email": ADMIN["email"], "full_name": "Admin", "is_admin": True},
            "users/member-uid": {"id": "member-uid", "email": MEMBER["email"], "full_name": "Member", "is_admin": False},
            "users/member@sst.scaler.com": {"email": MEMBER["email"], "full_name": "Member alias", "firebase_uid": "member-uid"},
        })
        self.user = dict(ADMIN)
        app = FastAPI()
        app.include_router(users.router, prefix="/api/v1")
        app.include_router(events.router, prefix="/api/v1")
        app.dependency_overrides[get_current_user] = lambda: self.user
        self.client = TestClient(app)
        patcher = patch.object(users, "db", self.db)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_directory_is_admin_only_and_canonical(self):
        result = self.client.get("/api/v1/users/admin-directory?search=member")
        self.assertEqual(result.status_code, 200)
        self.assertEqual([item["id"] for item in result.json()["items"]], ["member-uid"])
        self.user = dict(MEMBER)
        self.assertEqual(self.client.get("/api/v1/users/admin-directory").status_code, 403)

    def test_public_directory_and_leaderboard_skip_compatibility_alias(self):
        directory = self.client.get("/api/v1/users?search=member").json()
        leaderboard = self.client.get("/api/v1/users/leaderboard").json()
        self.assertEqual([item["id"] for item in directory["items"]], ["member-uid"])
        self.assertNotIn("member@sst.scaler.com", [item["id"] for item in leaderboard["entries"]])

    def test_role_label_is_only_display_metadata(self):
        with patch.object(users.auth, "get_user", return_value=SimpleNamespace(custom_claims={"editor": True})) as get_user, patch.object(users.auth, "set_custom_user_claims") as set_claims:
            result = self.client.patch("/api/v1/users/member-uid/status", json={"is_member": True, "is_admin": False, "role_label": "core"})
        self.assertEqual(result.status_code, 200)
        get_user.assert_called_once_with("member-uid")
        set_claims.assert_called_once_with("member-uid", {"editor": True})
        self.assertEqual(result.json()["role_label"], "core")
        self.user = {**MEMBER, "is_admin": True, "role_label": "core"}
        self.assertEqual(self.client.get("/api/v1/users/admin-directory").status_code, 403)

    def test_grant_admin_preserves_other_claims_and_self_demote_is_rejected(self):
        with patch.object(users.auth, "get_user", return_value=SimpleNamespace(custom_claims={"editor": True})), patch.object(users.auth, "set_custom_user_claims") as set_claims:
            result = self.client.patch("/api/v1/users/member-uid/status", json={"is_admin": True})
        self.assertEqual(result.status_code, 200)
        set_claims.assert_called_once_with("member-uid", {"editor": True, "admin": True})
        self.assertTrue(result.json()["is_admin"])
        self.assertEqual(self.client.patch("/api/v1/users/admin-uid/status", json={"is_admin": False}).status_code, 400)
        self.assertEqual(self.client.patch("/api/v1/users/member@sst.scaler.com/status", json={"is_admin": True}).status_code, 404)

    def test_profile_admin_display_follows_verified_claim(self):
        self.user = {**MEMBER, "admin": True}
        result = self.client.get("/api/v1/users/me")
        self.assertEqual(result.status_code, 200)
        self.assertTrue(result.json()["is_admin"])
        self.assertTrue(self.db.store["users/member-uid"]["is_admin"])

    def test_member_can_clear_avatar_but_not_store_inline_image(self):
        self.user = dict(MEMBER)
        self.db.store["users/member-uid"]["avatar_url"] = "https://storage.example/old.png"
        self.assertEqual(self.client.patch("/api/v1/users/me", json={"avatar_url": None}).status_code, 200)
        self.assertIsNone(self.db.store["users/member-uid"]["avatar_url"])
        self.assertEqual(self.client.patch("/api/v1/users/me", json={"avatar_url": "data:image/png;base64,AAAA"}).status_code, 422)

    def test_event_upload_rejects_non_admin_and_stores_valid_image(self):
        self.user = dict(MEMBER)
        self.assertEqual(self.client.post("/api/v1/events/media", files={"file": ("poster.png", PNG, "image/png")}).status_code, 403)
        self.user = dict(ADMIN)
        with patch.object(events, "upload_file_to_storage", return_value="https://storage.example/poster.png") as store:
            result = self.client.post("/api/v1/events/media", files={"file": ("poster.png", PNG, "image/png")})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["url"], "https://storage.example/poster.png")
        self.assertTrue(store.call_args.args[1].startswith("events/media/"))
        self.assertEqual(self.client.post("/api/v1/events/media", files={"file": ("poster.png", b"invalid", "image/png")}).status_code, 400)

    def test_avatar_upload_does_not_persist_data_uri_on_storage_failure(self):
        self.user = dict(MEMBER)
        with patch.object(users, "upload_file_to_storage", side_effect=RuntimeError("bucket unavailable")):
            result = self.client.post("/api/v1/users/me/avatar", files={"file": ("avatar.png", PNG, "image/png")})
        self.assertEqual(result.status_code, 503)
        self.assertIsNone(self.db.store["users/member-uid"].get("avatar_url"))

    def test_admin_directory_avoids_n_plus_one_and_supports_filters_and_csv_export(self):
        users.invalidate_users_cache()
        self.db.store["users/alice-uid"] = {
            "id": "alice-uid",
            "email": "alice.2028@sst.scaler.com",
            "full_name": "Alice Builder",
            "is_admin": False,
            "is_member": True,
            "tier": "advanced",
            "is_verified": True,
            "discord_link_version": 1,
            "discord_username": "alice_b",
            "batch_year": 2028,
            "skills": ["PyTorch", "FastAPI"],
            "social_links": {"github": "https://github.com/alice"},
            "points": {"total": 120, "research": 80, "product": 40, "kaggle": 0, "misc": 0},
        }
        self.db.store["users/bob-uid"] = {
            "id": "bob-uid",
            "email": "bob.2027@sst.scaler.com",
            "full_name": "Bob Learner",
            "is_admin": False,
            "is_member": False,
            "tier": "beginner",
            "is_verified": False,
            "batch_year": 2027,
            "skills": ["Python"],
            "social_links": {},
            "points": {"total": 15, "research": 0, "product": 15, "kaggle": 0, "misc": 0},
        }

        with patch.object(users, "_get_user_live_points", side_effect=AssertionError("N+1 query should not run")):
            res_all = self.client.get("/api/v1/users/admin-directory")
            self.assertEqual(res_all.status_code, 200)
            body_all = res_all.json()
            self.assertEqual(body_all["total"], 4)
            self.assertIn(2028, body_all["available_batches"])
            self.assertIn(2027, body_all["available_batches"])

            res_filtered = self.client.get(
                "/api/v1/users/admin-directory?is_member=true&tier=advanced&is_verified=true&batch_year=2028&track=research&min_points=100&skill=pytorch&has_github=true&sort_by=points_desc"
            )
            self.assertEqual(res_filtered.status_code, 200)
            self.assertEqual([item["id"] for item in res_filtered.json()["items"]], ["alice-uid"])

            csv_res = self.client.get(
                "/api/v1/users/admin-directory/export?is_member=true&batch_year=2028"
            )
            self.assertEqual(csv_res.status_code, 200)
            self.assertIn("text/csv", csv_res.headers["content-type"])
            self.assertIn("Alice Builder", csv_res.text)
            self.assertNotIn("Bob Learner", csv_res.text)

        self.user = dict(MEMBER)
        self.assertEqual(self.client.get("/api/v1/users/admin-directory/export").status_code, 403)

    def test_batch_user_profiles_resolves_canonical_and_alias_uids(self):
        users.invalidate_users_cache()
        self.user = dict(MEMBER)
        res = self.client.post(
            "/api/v1/users/batch",
            json={"ids": ["admin-uid", "member-uid", "member@sst.scaler.com", "missing-uid"]},
        )
        self.assertEqual(res.status_code, 200)
        profiles = res.json()["profiles"]
        self.assertEqual(profiles["admin-uid"]["full_name"], "Admin")
        self.assertEqual(profiles["member-uid"]["full_name"], "Member")
        self.assertEqual(profiles["member@sst.scaler.com"]["id"], "member-uid")
        self.assertNotIn("missing-uid", profiles)

    def test_bulk_update_user_status_by_email(self):
        users.invalidate_users_cache()
        self.db.store["users/alice-uid"] = {
            "id": "alice-uid",
            "email": "alice@sst.scaler.com",
            "full_name": "Alice",
            "is_admin": False,
            "is_member": False,
            "tier": "beginner",
        }

        # Non-admin rejected
        self.user = dict(MEMBER)
        res_forbidden = self.client.patch(
            "/api/v1/users/bulk-status",
            json={"emails": ["member@sst.scaler.com"], "is_member": True},
        )
        self.assertEqual(res_forbidden.status_code, 403)

        # No fields specified rejected
        self.user = dict(ADMIN)
        res_empty = self.client.patch(
            "/api/v1/users/bulk-status",
            json={"emails": ["member@sst.scaler.com"]},
        )
        self.assertEqual(res_empty.status_code, 422)

        # Partial update (tier + is_member only, does not touch Firebase claims)
        res_partial = self.client.patch(
            "/api/v1/users/bulk-status",
            json={
                "emails": [
                    "  MEMBER@sst.scaler.com ",
                    "alice@sst.scaler.com",
                    "alice@sst.scaler.com",
                    "unknown@sst.scaler.com",
                ],
                "is_member": True,
                "tier": "advanced",
            },
        )
        self.assertEqual(res_partial.status_code, 200)
        body = res_partial.json()
        self.assertEqual(body["updated_count"], 2)
        self.assertEqual(body["updated_emails"], ["member@sst.scaler.com", "alice@sst.scaler.com"])
        self.assertEqual(body["not_found_emails"], ["unknown@sst.scaler.com"])
        self.assertEqual(body["skipped"], [])
        self.assertTrue(self.db.store["users/member-uid"]["is_member"])
        self.assertEqual(self.db.store["users/member-uid"]["tier"], "advanced")
        self.assertFalse(self.db.store["users/member-uid"]["is_admin"])
        self.assertTrue(self.db.store["users/alice-uid"]["is_member"])
        self.assertEqual(self.db.store["users/alice-uid"]["tier"], "advanced")

        # Admin update skips self-demotion while updating others
        with patch.object(users.auth, "get_user", return_value=SimpleNamespace(custom_claims={"editor": True})), patch.object(users.auth, "set_custom_user_claims") as set_claims:
            res_admin = self.client.patch(
                "/api/v1/users/bulk-status",
                json={
                    "emails": [ADMIN["email"], "alice@sst.scaler.com"],
                    "is_admin": False,
                },
            )
        self.assertEqual(res_admin.status_code, 200)
        admin_body = res_admin.json()
        self.assertEqual(admin_body["updated_count"], 1)
        self.assertEqual(admin_body["updated_emails"], ["alice@sst.scaler.com"])
        self.assertEqual(len(admin_body["skipped"]), 1)
        self.assertEqual(admin_body["skipped"][0]["email"], ADMIN["email"])
        set_claims.assert_called_once_with("alice-uid", {"editor": True})


if __name__ == "__main__":
    unittest.main()
