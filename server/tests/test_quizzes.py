"""Unit tests for Weekly Quizzes service and endpoints."""

import json
import unittest
from datetime import datetime, timedelta, timezone

from app.schemas.quizzes import (
    QuizCreate,
    QuizQuestionInput,
    QuizRevealPolicy,
    QuizStatus,
    QuizUpdate,
)
from app.services import quizzes as quiz_service
from tests.firestore_fake import DB, Ref, Transaction


class _TestRef(Ref):
    @property
    def id(self):
        return self.path.split("/")[-1]


class _TestDB(DB):
    def collection(self, name):
        query = super().collection(name)
        orig_doc = query.document
        query.document = lambda doc_id: _TestRef(self, f"{query.path}/{doc_id}")
        return query


def _run_tx(db, work):
    tx = Transaction()
    result = work(tx)
    tx.commit()
    return result


def _sample_questions(n: int = 3):
    return [
        QuizQuestionInput(
            prompt=f"Question {i}?",
            options=["Alpha", "Beta", "Gamma", "Delta"],
            correct_option_index=i % 4,
            explanation=f"Because option {i % 4} is right.",
        )
        for i in range(1, n + 1)
    ]


class TestWeeklyQuizzes(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 5, 4, 12, 0, tzinfo=timezone.utc)
        self.db = _TestDB(
            {
                "users/student-1": {
                    "id": "student-1",
                    "full_name": "Ada Lovelace",
                    "email": "ada@sst.scaler.com",
                    "is_member": False,  # Open to all signed-in accounts
                },
                "users/student-2": {
                    "id": "student-2",
                    "full_name": "Alan Turing",
                    "email": "alan@sst.scaler.com",
                    "is_member": True,
                },
            }
        )

    def _create_live_quiz(self, **overrides):
        params = dict(
            topic="Neural Networks",
            starts_at=self.now - timedelta(hours=1),
            ends_at=self.now + timedelta(days=6),
            status=QuizStatus.SCHEDULED,
            questions=_sample_questions(3),
            shuffle_questions=False,
        )
        params.update(overrides)
        return quiz_service.create_quiz(
            self.db,
            payload=QuizCreate(**params),
            admin_id="admin-1",
            now=self.now,
        )

    def test_auto_week_numbering_and_linked_event(self):
        q1 = self._create_live_quiz(topic="Backprop")
        self.assertEqual(q1.week_number, 1)
        self.assertEqual(q1.title, "Week 1 Quiz")
        self.assertIsNotNone(q1.event_id)

        event_doc = self.db.data[f"events/{q1.event_id}"]
        self.assertEqual(event_doc["event_type"], "Weekly Quiz")
        self.assertEqual(event_doc["track"], "misc")
        self.assertEqual(event_doc["quiz_id"], q1.id)
        self.assertEqual(event_doc["status"], "published")
        # Linked event must validate cleanly against EventSummary and EventDocument
        from app.schemas.events import EventDocument, EventSummary
        self.assertEqual(EventSummary(**event_doc).quiz_id, q1.id)
        self.assertEqual(EventDocument(**event_doc).quiz_id, q1.id)

        q2 = self._create_live_quiz(topic="Transformers")
        self.assertEqual(q2.week_number, 2)
        self.assertEqual(q2.title, "Week 2 Quiz")

    def test_answer_keys_hidden_before_submit_and_revealed_on_submit(self):
        quiz = self._create_live_quiz()
        started = quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        self.assertEqual(len(started.questions), 3)
        for q in started.questions:
            self.assertFalse(hasattr(q, "correct_option_index"))
            self.assertFalse(hasattr(q, "explanation"))

        # Answer 2 of 3 correctly (q_1 -> 1, q_2 -> 2, q_3 -> wrong 0)
        result = quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1, "q_2": 2, "q_3": 0},
            now=self.now + timedelta(minutes=5),
            runner=_run_tx,
        )
        self.assertEqual(result.attempt.score, 2)
        self.assertEqual(result.attempt.points_awarded, 2)
        self.assertTrue(result.answers_revealed)
        self.assertIsNotNone(result.review)
        self.assertEqual(len(result.review), 3)

        # Merit contribution created in misc track and synced to user points
        contrib_id = result.attempt.contribution_id
        self.assertIsNotNone(contrib_id)
        contrib = self.db.data[f"contributions/{contrib_id}"]
        self.assertEqual(contrib["track"], "misc")
        self.assertEqual(contrib["points"], 2)
        self.assertEqual(contrib["status"], "approved")
        self.assertEqual(contrib["event_id"], quiz.event_id)
        self.assertEqual(self.db.data["users/student-1"]["points"]["misc"], 2)
        self.assertEqual(self.db.data["users/student-1"]["points"]["total"], 2)

        # Second submit or start is rejected
        with self.assertRaises(quiz_service.QuizError) as ctx:
            quiz_service.submit_attempt(
                self.db,
                quiz_id=quiz.id,
                user_id="student-1",
                answers={"q_1": 1},
                now=self.now + timedelta(minutes=6),
                runner=_run_tx,
            )
        self.assertEqual(ctx.exception.status_code, 409)

    def test_zero_score_awards_no_contribution(self):
        quiz = self._create_live_quiz()
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        result = quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 0, "q_2": 0, "q_3": 0},
            now=self.now + timedelta(minutes=2),
            runner=_run_tx,
        )
        self.assertEqual(result.attempt.score, 0)
        self.assertEqual(result.attempt.points_awarded, 0)
        self.assertIsNone(result.attempt.contribution_id)
        contribs = [k for k in self.db.data if k.startswith("contributions/")]
        self.assertEqual(contribs, [])

    def test_after_close_reveal_policy(self):
        quiz = self._create_live_quiz(reveal_answers=QuizRevealPolicy.AFTER_CLOSE)
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        res = quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1},
            now=self.now + timedelta(minutes=2),
            runner=_run_tx,
        )
        self.assertFalse(res.answers_revealed)
        self.assertIsNone(res.review)

        # After quiz ends, review unlocks
        detail = quiz_service.get_quiz_for_user(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            now=self.now + timedelta(days=7),
        )
        self.assertTrue(detail.answers_revealed)
        self.assertIsNotNone(detail.review)

    def test_optional_timer_enforced(self):
        quiz = self._create_live_quiz(time_limit_minutes=10)
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        # Submitting after expiry ignores late client answers and finalizes from
        # server-saved progress (empty here -> score 0) instead of stranding the attempt.
        result = quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1},
            now=self.now + timedelta(minutes=11),
            runner=_run_tx,
        )
        self.assertEqual(result.attempt.status, "submitted")
        self.assertEqual(result.attempt.score, 0)
        self.assertEqual(result.attempt.points_awarded, 0)

    def test_cannot_edit_questions_after_attempts_exist(self):
        quiz = self._create_live_quiz()
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        with self.assertRaises(quiz_service.QuizError) as ctx:
            quiz_service.update_quiz(
                self.db,
                quiz_id=quiz.id,
                payload=QuizUpdate(questions=_sample_questions(2)),
                admin_id="admin-1",
                now=self.now,
            )
        self.assertEqual(ctx.exception.status_code, 409)

    def test_bulk_import_json_and_csv(self):
        json_payload = json.dumps(
            [
                {
                    "prompt": "2 + 2?",
                    "options": ["3", "4", "5"],
                    "correct_option_index": 1,
                    "explanation": "Basic arithmetic",
                }
            ]
        )
        parsed_json = quiz_service.parse_bulk_questions("json", json_payload)
        self.assertEqual(len(parsed_json), 1)
        self.assertEqual(parsed_json[0].correct_option_index, 1)

        csv_payload = (
            "prompt,option_a,option_b,option_c,option_d,correct,explanation\n"
            "Capital of France?,Berlin,Paris,Rome,Madrid,B,Paris is the capital.\n"
        )
        parsed_csv = quiz_service.parse_bulk_questions("csv", csv_payload)
        self.assertEqual(len(parsed_csv), 1)
        self.assertEqual(parsed_csv[0].correct_option_index, 1)

    def test_discord_live_announcement_dedup_and_retry(self):
        # Schedule quiz for tomorrow (not live yet)
        quiz = quiz_service.create_quiz(
            self.db,
            payload=QuizCreate(
                topic="RL Basics",
                starts_at=self.now + timedelta(days=1),
                ends_at=self.now + timedelta(days=8),
                status=QuizStatus.SCHEDULED,
                questions=_sample_questions(2),
            ),
            admin_id="admin-1",
            now=self.now,
        )
        sent_payloads = []

        def fake_sender(payload):
            sent_payloads.append(payload)
            return True

        # Before start: nothing announced
        announced = quiz_service.check_and_announce_live_quizzes(
            self.db, now=self.now, runner=_run_tx, sender=fake_sender
        )
        self.assertEqual(announced, [])
        self.assertEqual(len(sent_payloads), 0)

        # Once live: announced exactly once with quiz_url
        live_time = self.now + timedelta(days=1, minutes=1)
        announced = quiz_service.check_and_announce_live_quizzes(
            self.db, now=live_time, runner=_run_tx, sender=fake_sender
        )
        self.assertEqual(announced, [quiz.id])
        self.assertEqual(len(sent_payloads), 1)
        self.assertIn(f"/dashboard/quizzes/{quiz.id}", sent_payloads[0]["quiz_url"])

        # Second poll does not double-announce
        announced_again = quiz_service.check_and_announce_live_quizzes(
            self.db, now=live_time + timedelta(minutes=1), runner=_run_tx, sender=fake_sender
        )
        self.assertEqual(announced_again, [])
        self.assertEqual(len(sent_payloads), 1)

    def test_analytics_breakdown(self):
        quiz = self._create_live_quiz()
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1, "q_2": 2, "q_3": 3},
            now=self.now + timedelta(minutes=1),
            runner=_run_tx,
        )
        analytics = quiz_service.get_quiz_analytics(self.db, quiz_id=quiz.id)
        self.assertEqual(analytics.submitted_attempts, 1)
        self.assertEqual(analytics.average_score, 3.0)
        self.assertEqual(analytics.participants[0].full_name, "Ada Lovelace")
        self.assertEqual(analytics.question_stats[0].accuracy_pct, 100.0)

    def test_admin_only_quiz_hides_from_students_and_skips_auto_announce(self):
        quiz = self._create_live_quiz(topic="Internal Dry Run", admin_only=True)
        # Linked event stays draft
        event_doc = self.db.data[f"events/{quiz.event_id}"]
        self.assertEqual(event_doc["status"], "draft")

        # Regular student cannot see or start it
        student_list = quiz_service.list_quizzes_for_user(
            self.db, user_id="student-1", is_admin=False, now=self.now
        )
        self.assertEqual(student_list, [])
        with self.assertRaises(quiz_service.QuizError) as ctx:
            quiz_service.start_attempt(
                self.db,
                quiz_id=quiz.id,
                user_id="student-1",
                is_admin=False,
                now=self.now,
                runner=_run_tx,
            )
        self.assertEqual(ctx.exception.status_code, 404)

        # Admin can see and start it
        admin_list = quiz_service.list_quizzes_for_user(
            self.db, user_id="student-1", is_admin=True, now=self.now
        )
        self.assertEqual(len(admin_list), 1)
        self.assertTrue(admin_list[0].admin_only)
        started = quiz_service.start_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            is_admin=True,
            now=self.now,
            runner=_run_tx,
        )
        self.assertEqual(len(started.questions), 3)

        # Auto-announcer skips admin-only quizzes
        sent = []
        announced = quiz_service.check_and_announce_live_quizzes(
            self.db,
            now=self.now,
            runner=_run_tx,
            sender=lambda p: sent.append(p) or True,
        )
        self.assertEqual(announced, [])
        self.assertEqual(sent, [])

    def test_save_progress_persists_across_resume(self):
        quiz = self._create_live_quiz()
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        saved = quiz_service.save_progress(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1, "q_2": 2, "invalid_q": 0},
            now=self.now + timedelta(minutes=1),
            runner=_run_tx,
        )
        self.assertEqual(saved.saved_answers, {"q_1": 1, "q_2": 2})

        # Exiting and coming back returns saved answers on GET and on resume start
        detail = quiz_service.get_quiz_for_user(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now + timedelta(minutes=2), runner=_run_tx
        )
        self.assertEqual(detail.saved_answers, {"q_1": 1, "q_2": 2})

        resumed = quiz_service.start_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            now=self.now + timedelta(minutes=3),
            runner=_run_tx,
        )
        self.assertEqual(resumed.saved_answers, {"q_1": 1, "q_2": 2})

        # Cannot save progress after submit
        quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1, "q_2": 2},
            now=self.now + timedelta(minutes=4),
            runner=_run_tx,
        )
        with self.assertRaises(quiz_service.QuizError) as ctx:
            quiz_service.save_progress(
                self.db,
                quiz_id=quiz.id,
                user_id="student-1",
                answers={"q_1": 0},
                now=self.now + timedelta(minutes=5),
                runner=_run_tx,
            )
        self.assertEqual(ctx.exception.status_code, 409)
        # Submitted answers remain untouched
        stored = self.db.collection("quiz_attempts").document(f"{quiz.id}_student-1").get().to_dict()
        self.assertEqual(stored["answers"], {"q_1": 1, "q_2": 2})

    def test_merit_award_failure_is_recoverable_on_retry(self):
        from unittest.mock import patch

        quiz = self._create_live_quiz()
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )

        # Simulate transient award_user failure after attempt commits as submitted
        with patch.object(quiz_service, "award_user", side_effect=RuntimeError("transient failure")):
            with self.assertRaises(RuntimeError):
                quiz_service.submit_attempt(
                    self.db,
                    quiz_id=quiz.id,
                    user_id="student-1",
                    answers={"q_1": 1, "q_2": 2, "q_3": 0},
                    now=self.now + timedelta(minutes=1),
                    runner=_run_tx,
                )

        stored = self.db.collection("quiz_attempts").document(f"{quiz.id}_student-1").get().to_dict()
        self.assertEqual(stored["status"], "submitted")
        self.assertIsNone(stored["contribution_id"])

        # Retrying submit recovers and awards merit points instead of returning 409
        recovered = quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1, "q_2": 2, "q_3": 0},
            now=self.now + timedelta(minutes=2),
            runner=_run_tx,
        )
        self.assertIsNotNone(recovered.attempt.contribution_id)
        self.assertGreater(recovered.attempt.points_awarded, 0)
        self.assertEqual(recovered.attempt.points_awarded, recovered.attempt.score * quiz.points_per_question)

        # Once contribution_id is recorded, a subsequent submit returns 409
        with self.assertRaises(quiz_service.QuizError) as ctx:
            quiz_service.submit_attempt(
                self.db,
                quiz_id=quiz.id,
                user_id="student-1",
                answers={"q_1": 1, "q_2": 2, "q_3": 0},
                now=self.now + timedelta(minutes=3),
                runner=_run_tx,
            )
        self.assertEqual(ctx.exception.status_code, 409)

    def test_expired_timed_attempt_finalizes_from_saved_progress(self):
        quiz = self._create_live_quiz(time_limit_minutes=5)
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        quiz_service.save_progress(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1},  # 1 correct answer = 2 pts
            now=self.now + timedelta(minutes=2),
            runner=_run_tx,
        )

        # Advance past time_limit (5m) + grace (30s)
        after_expiry = self.now + timedelta(minutes=6)
        detail = quiz_service.get_quiz_for_user(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            now=after_expiry,
            runner=_run_tx,
        )
        self.assertEqual(detail.my_attempt.status, "submitted")
        self.assertEqual(detail.my_attempt.score, 1)
        self.assertEqual(detail.my_attempt.points_awarded, quiz.points_per_question)
        self.assertIsNotNone(detail.my_attempt.contribution_id)

    def test_after_close_reveal_waits_for_submission_grace_window(self):
        quiz = self._create_live_quiz(reveal_answers="after_close")
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        quiz_service.submit_attempt(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1},
            now=self.now + timedelta(minutes=1),
            runner=_run_tx,
        )

        ends_at = quiz_service._parse_iso(quiz.ends_at)
        # 10s after ends_at is still within the 30s grace window -> NOT revealed yet
        during_grace = quiz_service.get_quiz_for_user(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            now=ends_at + timedelta(seconds=10),
            runner=_run_tx,
        )
        self.assertFalse(during_grace.answers_revealed)
        self.assertIsNone(during_grace.review)

        # 31s after ends_at is strictly after grace window -> revealed
        after_grace = quiz_service.get_quiz_for_user(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            now=ends_at + timedelta(seconds=31),
            runner=_run_tx,
        )
        self.assertTrue(after_grace.answers_revealed)
        self.assertIsNotNone(after_grace.review)

    def test_background_sweep_finalizes_abandoned_expired_attempts_and_awards_merit(self):
        quiz = self._create_live_quiz(time_limit_minutes=5)
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        quiz_service.save_progress(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1},  # 1 correct answer
            now=self.now + timedelta(minutes=1),
            runner=_run_tx,
        )

        # Before expiry, sweep does NOT touch the active attempt
        early = quiz_service.finalize_expired_quiz_attempts(
            self.db, now=self.now + timedelta(minutes=3), runner=_run_tx
        )
        self.assertEqual(early, [])

        # Student closes browser and never returns; after expiry + grace, sweep finalizes it
        after_expiry = self.now + timedelta(minutes=6)
        finalized = quiz_service.finalize_expired_quiz_attempts(
            self.db, now=after_expiry, runner=_run_tx
        )
        self.assertEqual(finalized, [f"{quiz.id}_student-1"])

        stored = self.db.collection("quiz_attempts").document(f"{quiz.id}_student-1").get().to_dict()
        self.assertEqual(stored["status"], "submitted")
        self.assertEqual(stored["score"], 1)
        self.assertEqual(stored["points_awarded"], quiz.points_per_question)
        self.assertIsNotNone(stored["contribution_id"])

        # Re-running the sweep is a no-op
        second_sweep = quiz_service.finalize_expired_quiz_attempts(
            self.db, now=after_expiry + timedelta(minutes=1), runner=_run_tx
        )
        self.assertEqual(second_sweep, [])

    def test_background_sweep_recovers_stranded_merit_award(self):
        from unittest.mock import patch

        quiz = self._create_live_quiz()
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        with patch.object(quiz_service, "award_user", side_effect=RuntimeError("transient")):
            with self.assertRaises(RuntimeError):
                quiz_service.submit_attempt(
                    self.db,
                    quiz_id=quiz.id,
                    user_id="student-1",
                    answers={"q_1": 1},
                    now=self.now + timedelta(minutes=1),
                    runner=_run_tx,
                )

        # Student never retries; background sweep heals the missing merit award
        quiz_service.finalize_expired_quiz_attempts(
            self.db, now=self.now + timedelta(minutes=2), runner=_run_tx
        )
        stored = self.db.collection("quiz_attempts").document(f"{quiz.id}_student-1").get().to_dict()
        self.assertIsNotNone(stored["contribution_id"])

    def test_analytics_finalizes_expired_attempts_immediately(self):
        quiz = self._create_live_quiz(time_limit_minutes=5)
        quiz_service.start_attempt(
            self.db, quiz_id=quiz.id, user_id="student-1", now=self.now, runner=_run_tx
        )
        quiz_service.save_progress(
            self.db,
            quiz_id=quiz.id,
            user_id="student-1",
            answers={"q_1": 1},
            now=self.now + timedelta(minutes=1),
            runner=_run_tx,
        )

        # Admin checks analytics right after timer expires (before background sweep)
        analytics = quiz_service.get_quiz_analytics(
            self.db,
            quiz_id=quiz.id,
            now=self.now + timedelta(minutes=6),
            runner=_run_tx,
        )
        self.assertEqual(analytics.total_attempts, 1)
        self.assertEqual(analytics.submitted_attempts, 1)
        self.assertEqual(analytics.average_score, 1.0)
        self.assertEqual(analytics.participants[0].status, "submitted")
        self.assertEqual(analytics.participants[0].points_awarded, quiz.points_per_question)


if __name__ == "__main__":
    unittest.main()
