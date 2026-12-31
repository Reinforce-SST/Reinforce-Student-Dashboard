"""YUVI proof must bind a Discord account to one Firebase UID."""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import unittest

from fastapi import HTTPException
from pydantic import ValidationError

from app.schemas.users import DiscordVerifyRequest
from app.services.discord_link import consume_link, linked_discord_id, unlink_member
from tests.firestore_fake import DB, Transaction

NOW = datetime(2026, 9, 24, tzinfo=timezone.utc)
TOKEN = "A" * 43
TOKEN_PATH = "discord_link_tokens/" + sha256(TOKEN.encode()).hexdigest()
USER = {"email": "member@sst.scaler.com", "uid": "uid-1", "name": "Member"}
DID = "123456789012345678"


class LinkTests(unittest.TestCase):
    def setUp(self):
        self.db = DB({TOKEN_PATH: {
            "discord_id": DID, "expires_at": NOW + timedelta(minutes=10), "consumed_by": None,
        }})

    def consume(self, user=USER):
        transaction = Transaction()
        result = consume_link(transaction, self.db, TOKEN, user, NOW)
        transaction.commit()
        return result

    def test_numeric_id_alone_is_rejected(self):
        with self.assertRaises(ValidationError):
            DiscordVerifyRequest(discord_id=DID)

    def test_token_links_canonical_user(self):
        self.consume()
        self.assertEqual(self.db.data["users/uid-1"]["discord_id"], DID)
        self.assertEqual(self.db.data["users/uid-1"]["discord_link_version"], 1)
        self.assertTrue(self.db.data["users/uid-1"]["is_verified"])
        self.assertNotIn("users/" + USER["email"], self.db.data)
        self.assertNotIn("users/" + DID, self.db.data)
        self.assertEqual(linked_discord_id(self.db, "uid-1", USER["email"]), DID)
        self.consume()
        with self.assertRaises(HTTPException) as error:
            self.consume({"email": "attacker@sst.scaler.com", "uid": "uid-2"})
        self.assertEqual(error.exception.status_code, 409)

    def test_expired_link_writes_nothing(self):
        self.db.data[TOKEN_PATH]["expires_at"] = NOW
        with self.assertRaises(HTTPException):
            self.consume()
        self.assertEqual(len(self.db.data), 1)

    def test_existing_verified_member_cannot_be_overwritten_by_different_discord(self):
        self.db.data["users/uid-1"] = {
            "email": USER["email"], "id": USER["uid"],
            "discord_id": "999999999999999999", "discord_link_version": 1,
        }
        with self.assertRaises(HTTPException) as error:
            self.consume()
        self.assertEqual(error.exception.status_code, 409)
        self.assertIsNone(self.db.data[TOKEN_PATH]["consumed_by"])

    def test_unproven_links_do_not_authorize(self):
        self.db.data["users/uid-1"] = {"email": USER["email"], "discord_id": DID, "is_verified": True}
        self.assertIsNone(linked_discord_id(self.db, "uid-1", USER["email"]))
        self.db.data["users/uid-1"]["discord_link_version"] = 1
        self.assertEqual(linked_discord_id(self.db, "uid-1", USER["email"]), DID)
        self.assertIsNone(linked_discord_id(self.db, "uid-1", "wrong@sst.scaler.com"))

    def test_profile_fields_survive_linking_and_unlinking_invalidates_retry(self):
        self.db.data["users/uid-1"] = {"email": USER["email"], "full_name": "Saved", "skills": ["Python"]}
        self.consume()
        self.assertEqual(self.db.data["users/uid-1"]["skills"], ["Python"])
        self.assertEqual(linked_discord_id(self.db, "uid-1", USER["email"]), DID)
        transaction = Transaction()
        unlink_member(transaction, self.db, USER, NOW)
        transaction.commit()
        self.assertIsNone(linked_discord_id(self.db, "uid-1", USER["email"]))
        with self.assertRaises(HTTPException):
            self.consume()

    def test_token_with_discord_username_syncs_to_social_links(self):
        self.db.data[TOKEN_PATH]["discord_username"] = "DiscordGuru"
        self.consume()
        self.assertEqual(self.db.data["users/uid-1"]["social_links"]["discord"], "DiscordGuru")
        self.assertEqual(self.db.data["users/uid-1"]["discord_username"], "DiscordGuru")

    def test_unlink_clears_discord_social_link(self):
        self.db.data[TOKEN_PATH]["discord_username"] = "DiscordGuru"
        self.consume()
        self.assertEqual(self.db.data["users/uid-1"]["social_links"]["discord"], "DiscordGuru")
        self.assertEqual(self.db.data["users/uid-1"]["discord_username"], "DiscordGuru")
        transaction = Transaction()
        unlink_member(transaction, self.db, USER, NOW)
        transaction.commit()
        self.assertIsNone(self.db.data["users/uid-1"]["social_links"]["discord"])
        self.assertIsNone(self.db.data["users/uid-1"]["discord_username"])

    def test_same_discord_id_cannot_be_linked_to_two_firebase_accounts(self):
        self.consume(USER)
        second_token = "B" * 43
        second_token_path = "discord_link_tokens/" + sha256(second_token.encode()).hexdigest()
        self.db.data[second_token_path] = {
            "discord_id": DID,
            "expires_at": NOW + timedelta(minutes=10),
            "consumed_by": None,
        }
        other_user = {"email": "other@sst.scaler.com", "uid": "uid-2", "name": "Other"}
        with self.assertRaises(HTTPException) as error:
            tx = Transaction()
            consume_link(tx, self.db, second_token, other_user, NOW)
            tx.commit()
        self.assertEqual(error.exception.status_code, 409)

        # After uid-1 unlinks, uid-2 can legitimately link that discord_id
        tx_unlink = Transaction()
        unlink_member(tx_unlink, self.db, USER, NOW)
        tx_unlink.commit()

        tx_relink = Transaction()
        consume_link(tx_relink, self.db, second_token, other_user, NOW)
        tx_relink.commit()
        self.assertEqual(self.db.data["users/uid-2"]["discord_id"], DID)
