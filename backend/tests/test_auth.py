import unittest

from src.lib.auth import get_user_from_event


class TestAuthDefaults(unittest.TestCase):
    def test_user_without_group_is_least_privileged_member(self):
        user = get_user_from_event({
            "requestContext": {
                "authorizer": {
                    "jwt": {
                        "claims": {
                            "sub": "cognito-sub-123",
                            "email": "student@example.edu",
                            "custom:societyId": "soc-tech",
                        }
                    }
                }
            }
        })
        self.assertEqual(user.id, "cognito-sub-123")
        self.assertEqual(user.group, "Member")

    def test_missing_society_assignment_is_rejected(self):
        with self.assertRaisesRegex(Exception, "no society assignment"):
            get_user_from_event({
                "requestContext": {
                    "authorizer": {"jwt": {"claims": {"sub": "unassigned-sub"}}}
                }
            })

    def test_admin_group_is_retained(self):
        user = get_user_from_event({
            "requestContext": {
                "authorizer": {
                    "jwt": {
                        "claims": {
                            "sub": "admin-sub",
                            "cognito:groups": ["Admin"],
                            "custom:societyId": "soc-tech",
                        }
                    }
                }
            }
        })
        self.assertEqual(user.group, "Admin")


if __name__ == "__main__":
    unittest.main()
