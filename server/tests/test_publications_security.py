"""Security & workflow tests for public Articles, Research Papers, and Reader OAuth."""

import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient

from app.api import security
from app.api.v1.endpoints import blogs
from app.services import contributions as contribution_service
from tests.helpers.fake_firestore import run_transaction
from tests.helpers.nested_firestore import NestedFirestore


AUTHOR = {"uid": "uid_author", "email": "author@sst.scaler.com", "name": "Ada Rao", "is_sst_member": True}
OTHER_SST = {"uid": "uid_other", "email": "other@sst.scaler.com", "name": "Other Member", "is_sst_member": True}
ADMIN = {"uid": "uid_admin", "email": "admin@sst.scaler.com", "admin": True, "name": "Club Admin", "is_sst_member": True}
EXTERNAL_READER = {"uid": "uid_gmail", "email": "reader@gmail.com", "name": "External Reader", "is_sst_member": False}

PAPER_PAYLOAD = {
    "paper_type": "preprint",
    "authors": ["Ada Rao", "Vik Iyer"],
    "venue": "arXiv 2026",
    "paper_url": "https://arxiv.org/abs/2601.00001",
}


class FakeTransaction:
    def __init__(self, db):
        self.db = db

    def get(self, doc_ref):
        return doc_ref.get()

    def set(self, doc_ref, data):
        doc_ref.set(data)

    def update(self, doc_ref, updates):
        doc_ref.update(updates)

    def delete(self, doc_ref):
        doc_ref.delete()


class ReaderSecurityTests(unittest.TestCase):
    """Verify get_reader_user vs get_current_user domain and claim enforcement."""

    def test_non_sst_google_token_is_allowed_for_reader_and_stripped_of_admin(self):
        fake_token = {
            "uid": "gmail-1",
            "email": "someone@gmail.com",
            "email_verified": True,
            "admin": True,  # Must be stripped for non-SST accounts
        }
        cred = HTTPAuthorizationCredentials(scheme="Bearer", credentials="tok")
        with patch.object(security, "ensure_app"), patch.object(security.auth, "verify_id_token", return_value=dict(fake_token)):
            reader = security.get_reader_user(cred=cred)
            self.assertEqual(reader["uid"], "gmail-1")
            self.assertFalse(reader["is_sst_member"])
            self.assertFalse(reader["admin"])

            # Strict get_current_user must reject non-SST email with 403
            with self.assertRaises(Exception) as ctx:
                security.get_current_user(cred=cred, x_internal_secret=None)
            self.assertEqual(ctx.exception.status_code, 403)

    def test_unverified_email_is_rejected_even_for_reader(self):
        fake_token = {"uid": "gmail-2", "email": "someone@gmail.com", "email_verified": False}
        cred = HTTPAuthorizationCredentials(scheme="Bearer", credentials="tok")
        with patch.object(security, "ensure_app"), patch.object(security.auth, "verify_id_token", return_value=fake_token):
            with self.assertRaises(Exception) as ctx:
                security.get_reader_user(cred=cred)
            self.assertEqual(ctx.exception.status_code, 403)


class PublicationsWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.db = NestedFirestore({
            "users/uid_author": {"id": "uid_author", "full_name": "Ada Rao", "avatar_url": "https://cdn.example/ada.png"},
            "users/uid_other": {"id": "uid_other", "full_name": "Other Member"},
            "users/uid_admin": {"id": "uid_admin", "full_name": "Club Admin"},
        })
        self.db.transaction = lambda: FakeTransaction(self.db)
        for p in (
            patch.object(blogs, "db", self.db),
            patch.object(contribution_service, "run_in_transaction", run_transaction),
            patch("google.cloud.firestore.transactional", lambda fn: fn),
        ):
            p.start()
            self.addCleanup(p.stop)

        self.user = dict(AUTHOR)
        app = FastAPI()
        app.include_router(blogs.router, prefix="/api/v1")
        app.dependency_overrides[security.get_current_user] = lambda: self.user
        app.dependency_overrides[security.get_reader_user] = lambda: self.user
        app.dependency_overrides[security.get_optional_reader_user] = lambda: self.user
        self.client = TestClient(app)

    def test_research_submission_requires_admin_approval_and_supports_preprint_filter(self):
        self.user = dict(AUTHOR)
        res = self.client.post("/api/v1/blogs", json={
            "title": "Sparse Attention Preprint",
            "summary": "A preprint exploring sparse attention.",
            "content": "## Abstract\nSome math $x^2$.",
            "tags": ["transformers", "attention"],
            "status": "published",  # Non-admin requesting publish -> forced to pending_review
            "kind": "research_paper",
            "paper": PAPER_PAYLOAD,
        })
        self.assertEqual(res.status_code, 201, res.text)
        body = res.json()
        self.assertEqual(body["status"], "pending_review")
        self.assertEqual(body["paper"]["paper_type"], "preprint")
        self.assertEqual(body["author_name"], "Ada Rao")

        # Public cannot see pending_review
        self.user = None
        self.assertEqual(self.client.get(f"/api/v1/blogs/{body['slug']}").status_code, 404)
        self.assertEqual(self.client.get("/api/v1/blogs", params={"kind": "research_paper"}).json()["total"], 0)

        # Non-admin cannot call /review
        self.user = dict(OTHER_SST)
        self.assertEqual(self.client.post(f"/api/v1/blogs/{body['id']}/review", json={"action": "approve"}).status_code, 403)

        # Admin rejects with reason -> visible to author, hidden from public
        self.user = dict(ADMIN)
        rej = self.client.post(f"/api/v1/blogs/{body['id']}/review", json={"action": "reject", "reason": "Add benchmark table"})
        self.assertEqual(rej.status_code, 200)
        self.assertEqual(rej.json()["status"], "rejected")
        self.assertEqual(rej.json()["rejection_reason"], "Add benchmark table")

        # Author resubmits -> back to pending_review, rejection_reason cleared
        self.user = dict(AUTHOR)
        resub = self.client.put(f"/api/v1/blogs/{body['id']}", json={"status": "published", "content": "## Abstract\nWith table."})
        self.assertEqual(resub.status_code, 200)
        self.assertEqual(resub.json()["status"], "pending_review")
        self.assertIsNone(resub.json()["rejection_reason"])

        # Admin approves -> published & filterable by paper_type=preprint
        self.user = dict(ADMIN)
        app_res = self.client.post(f"/api/v1/blogs/{body['id']}/review", json={"action": "approve"})
        self.assertEqual(app_res.status_code, 200)
        self.assertEqual(app_res.json()["status"], "published")

        self.user = None
        preprints = self.client.get("/api/v1/blogs", params={"kind": "research_paper", "paper_type": "preprint"}).json()
        papers = self.client.get("/api/v1/blogs", params={"kind": "research_paper", "paper_type": "paper"}).json()
        self.assertEqual(preprints["total"], 1)
        self.assertEqual(papers["total"], 0)

        # Author edits already-published research paper -> stays published
        self.user = dict(AUTHOR)
        edit_res = self.client.put(f"/api/v1/blogs/{body['id']}", json={"summary": "Updated summary after publication."})
        self.assertEqual(edit_res.status_code, 200)
        self.assertEqual(edit_res.json()["status"], "published")

    def test_external_reader_can_like_and_comment_and_edit_comment(self):
        self.user = dict(AUTHOR)
        article = self.client.post("/api/v1/blogs", json={
            "title": "Public ML Guide",
            "summary": "An open guide to ML systems.",
            "content": "Hello world.",
            "tags": ["ml"],
            "status": "published",
            "kind": "article",
        }).json()

        # SSR fetch with track_view=false does not increment views
        self.user = None
        ssr = self.client.get(f"/api/v1/blogs/{article['slug']}", params={"track_view": "false"}).json()
        self.assertEqual(ssr["stats"]["view_count"], 0)

        # External Google reader likes & comments
        self.user = dict(EXTERNAL_READER)
        up = self.client.post(f"/api/v1/blogs/{article['id']}/upvote").json()
        self.assertTrue(up["upvoted"])
        self.assertEqual(up["upvote_count"], 1)

        fetched = self.client.get(f"/api/v1/blogs/{article['slug']}", params={"track_view": "false"}).json()
        self.assertTrue(fetched["is_upvoted"])

        cmt = self.client.post(f"/api/v1/blogs/{article['id']}/comments", json={"content": "Great article!"}).json()
        self.assertEqual(cmt["author_name"], "External Reader")
        self.assertFalse(cmt["author_is_sst"])

        # Edit own comment
        edited = self.client.put(f"/api/v1/blogs/{article['id']}/comments/{cmt['id']}", json={"content": "Great article, thanks!"}).json()
        self.assertTrue(edited["is_edited"])
        self.assertEqual(edited["content"], "Great article, thanks!")

        # Other user cannot edit external reader's comment
        self.user = dict(OTHER_SST)
        self.assertEqual(
            self.client.put(f"/api/v1/blogs/{article['id']}/comments/{cmt['id']}", json={"content": "Hacked"}).status_code,
            403,
        )

    def test_cover_image_url_rejects_javascript_scheme(self):
        self.user = dict(AUTHOR)
        res = self.client.post("/api/v1/blogs", json={
            "title": "Bad Cover",
            "summary": "Trying a bad cover image URL.",
            "content": "Body.",
            "cover_image_url": "javascript:alert(1)",
            "status": "draft",
        })
        self.assertEqual(res.status_code, 422)

    def test_external_links_persist_and_reject_unsafe_schemes(self):
        self.user = dict(AUTHOR)
        bad = self.client.post("/api/v1/blogs", json={
            "title": "Bad External Link",
            "summary": "Trying a javascript external link.",
            "content": "Body.",
            "external_links": [{"label": "Medium", "url": "javascript:alert(1)"}],
            "status": "draft",
        })
        self.assertEqual(bad.status_code, 422)

        ok = self.client.post("/api/v1/blogs", json={
            "title": "Article With Links",
            "summary": "Cross-posted on Medium with Colab notebook.",
            "content": "Body.",
            "external_links": [
                {"label": "Medium", "url": "https://medium.com/@reinforce/guide"},
                {"label": "GitHub", "url": "https://github.com/Reinforce-SST/demo"},
            ],
            "status": "published",
        })
        self.assertEqual(ok.status_code, 201, ok.text)
        links = ok.json()["external_links"]
        self.assertEqual(len(links), 2)
        self.assertEqual(links[0]["label"], "Medium")

    def test_slug_update_cannot_hijack_another_publications_slug(self):
        self.user = dict(AUTHOR)
        first = self.client.post("/api/v1/blogs", json={
            "title": "Original Post",
            "slug": "taken-slug",
            "summary": "First published post with canonical slug.",
            "content": "Body 1.",
            "status": "published",
        })
        self.assertEqual(first.status_code, 201)

        self.user = dict(OTHER_SST)
        second = self.client.post("/api/v1/blogs", json={
            "title": "Second Post",
            "summary": "Another user's post.",
            "content": "Body 2.",
            "status": "draft",
        }).json()

        hijack = self.client.put(f"/api/v1/blogs/{second['id']}", json={"slug": "taken-slug"})
        self.assertEqual(hijack.status_code, 409)


if __name__ == "__main__":
    unittest.main()
