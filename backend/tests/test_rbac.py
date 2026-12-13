from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.lib.rbac import can, same_society


class TestRbac(unittest.TestCase):
    def setUp(self) -> None:
        self.admin = {"id": "u-admin", "group": "Admin", "societyId": "soc-tech"}
        self.soc_admin = {"id": "u-sa", "group": "SocietyAdmin", "societyId": "soc-tech"}
        self.out = {"id": "u-out-1", "group": "OutgoingLead", "societyId": "soc-tech"}
        self.inc = {"id": "u-in-1", "group": "IncomingLead", "societyId": "soc-tech"}
        self.member = {"id": "u-mem-1", "group": "Member", "societyId": "soc-tech"}
        self.fac = {"id": "u-fac-1", "group": "FacultyAdvisor", "societyId": "soc-tech"}

    def test_draft_visibility_restricted_to_author_and_admin(self) -> None:
        draft = {"id": "h1", "societyId": "soc-tech", "status": "draft", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": False}
        self.assertTrue(can(self.admin, "handover:view", draft))
        self.assertTrue(can(self.soc_admin, "handover:view", draft))
        self.assertTrue(can(self.out, "handover:view", draft))
        self.assertFalse(can(self.inc, "handover:view", draft))
        self.assertFalse(can(self.member, "handover:view", draft))
        self.assertFalse(can(self.fac, "handover:view", draft))

    def test_sent_visibility_for_recipient_and_faculty(self) -> None:
        sent = {"id": "h1", "societyId": "soc-tech", "status": "sent", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": False}
        self.assertTrue(can(self.inc, "handover:view", sent))
        self.assertTrue(can(self.fac, "handover:view", sent))
        self.assertFalse(can(self.member, "handover:view", sent))
        self.assertFalse(can(self.inc, "handover:edit", sent))
        self.assertFalse(can(self.fac, "handover:edit", sent))

    def test_locked_blocks_edits_even_for_admin(self) -> None:
        accepted = {"id": "h1", "societyId": "soc-tech", "status": "accepted", "fromUserId": "u-out-1", "toUserId": "u-in-1", "locked": True}
        self.assertFalse(can(self.admin, "handover:edit", accepted))
        self.assertFalse(can(self.admin, "document:upload", accepted))
        self.assertFalse(can(self.admin, "handover:delete", accepted))
        self.assertTrue(can(self.member, "handover:view", accepted))

    def test_audit_members_and_secret_ref_permissions(self) -> None:
        self.assertTrue(can(self.admin, "audit:view"))
        self.assertTrue(can(self.soc_admin, "audit:view"))
        self.assertTrue(can(self.fac, "audit:view"))
        self.assertFalse(can(self.out, "audit:view"))
        self.assertFalse(can(self.member, "audit:view"))
        self.assertTrue(can(self.admin, "members:manage"))
        self.assertTrue(can(self.soc_admin, "members:manage"))
        self.assertFalse(can(self.fac, "members:manage"))
        self.assertFalse(can(self.member, "members:manage"))
        self.assertTrue(can(self.out, "secretRef:view"))
        self.assertTrue(can(self.out, "secretRef:manage"))
        self.assertFalse(can(self.member, "secretRef:view"))
        self.assertFalse(can(self.member, "secretRef:manage"))
        self.assertFalse(can(self.fac, "secretRef:manage"))

    def test_missing_society_id_fails_closed(self) -> None:
        legacy_resource = {"id": "h-legacy", "status": "accepted", "fromUserId": "u-out-1", "toUserId": "u-in-1"}
        self.assertFalse(same_society(self.admin, legacy_resource))
        self.assertFalse(can(self.admin, "handover:view", legacy_resource))

    def test_society_isolation(self) -> None:
        robotics_ho = {
            "id": "h-rob",
            "societyId": "soc-robotics",
            "status": "accepted",
            "fromUserId": "u-r1",
            "toUserId": "u-r2",
            "locked": True,
        }
        self.assertFalse(same_society(self.admin, robotics_ho))
        self.assertFalse(can(self.admin, "handover:view", robotics_ho))
        self.assertFalse(can(self.member, "handover:view", robotics_ho))


if __name__ == "__main__":
    unittest.main()
