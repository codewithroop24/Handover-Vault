from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.lib.state_machine import can_transition, validate_send_requirements


class TestStateMachine(unittest.TestCase):
    def setUp(self) -> None:
        self.admin = {"id": "u-admin", "group": "Admin", "societyId": "soc-tech"}
        self.author = {"id": "u-out-1", "group": "OutgoingLead", "societyId": "soc-tech"}
        self.recipient = {"id": "u-in-1", "group": "IncomingLead", "societyId": "soc-tech"}
        self.other = {"id": "u-in-2", "group": "IncomingLead", "societyId": "soc-tech"}

    def test_draft_to_sent_requires_author_or_admin(self) -> None:
        ho = {"id": "h1", "societyId": "soc-tech", "status": "draft", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": False}
        self.assertTrue(can_transition(self.author, ho, "sent")[0])
        self.assertTrue(can_transition(self.admin, ho, "sent")[0])
        self.assertFalse(can_transition(self.recipient, ho, "sent")[0])

    def test_sent_to_received_only_recipient(self) -> None:
        ho = {"id": "h1", "societyId": "soc-tech", "status": "sent", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": False}
        self.assertTrue(can_transition(self.recipient, ho, "received")[0])
        self.assertFalse(can_transition(self.author, ho, "received")[0])
        self.assertFalse(can_transition(self.other, ho, "received")[0])

    def test_recall_only_author_while_sent(self) -> None:
        ho = {"id": "h1", "societyId": "soc-tech", "status": "sent", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": False}
        self.assertTrue(can_transition(self.author, ho, "draft")[0])
        self.assertFalse(can_transition(self.recipient, ho, "draft")[0])

    def test_clarification_received_to_draft_by_recipient_or_admin(self) -> None:
        ho_rec = {
            "id": "h1",
            "societyId": "soc-tech",
            "status": "received",
            "fromUserId": "u-out-1",
            "toUserId": "u-in-1",
            "locked": False,
        }
        self.assertFalse(can_transition({**self.author, "societyId": "soc-tech"}, ho_rec, "draft")[0])
        self.assertTrue(can_transition({**self.recipient, "societyId": "soc-tech"}, ho_rec, "draft")[0])
        self.assertTrue(can_transition({**self.admin, "societyId": "soc-tech"}, ho_rec, "draft")[0])
        self.assertFalse(can_transition({**self.other, "societyId": "soc-tech"}, ho_rec, "draft")[0])
        self.assertFalse(can_transition({"id": "u-r1", "group": "Admin", "societyId": "soc-robotics"}, ho_rec, "draft")[0])

    def test_locked_handover_rejects_all_transitions(self) -> None:
        ho = {"id": "h1", "societyId": "soc-tech", "status": "accepted", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": True}
        self.assertFalse(can_transition(self.admin, ho, "draft")[0])
        self.assertFalse(can_transition(self.recipient, ho, "received")[0])

    def test_validate_send_requirements(self) -> None:
        ho = {
            "title": "Treasurer Handover",
            "toUserId": "u-in-1",
            "roleNotes": "Clean notes",
            "lessons": [{"title": "Tip", "body": "Keep receipts"}],
        }
        ok, _ = validate_send_requirements(ho, [])
        self.assertTrue(ok)

        bad_ho = {**ho, "roleNotes": "password=mysecret123"}
        ok_bad, items = validate_send_requirements(bad_ho, [])
        self.assertFalse(ok_bad)
        self.assertFalse(items[3]["passed"])


if __name__ == "__main__":
    unittest.main()
