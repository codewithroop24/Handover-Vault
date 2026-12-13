from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.lib.secret_scanner import scan_handover_payload, scan_text


class TestSecretScanner(unittest.TestCase):
    def test_detects_credential_assignments(self) -> None:
        self.assertTrue(scan_text("club portal password=winter2026"))
        self.assertTrue(scan_text("api_key: demo_val_998877"))

    def test_detects_aws_and_api_keys(self) -> None:
        self.assertTrue(scan_text("AKIAIOSFODNN7EXAMPLE"))
        self.assertTrue(scan_text("sk-abcdefghijklmnop"))
        self.assertTrue(scan_text("AIzaSyDummyTokenValue1234567890"))

    def test_detects_cards_bank_pins_and_private_keys(self) -> None:
        self.assertTrue(scan_text("card 4111 2222 3333 4444"))
        self.assertTrue(scan_text("bank debit pin is 4591 for treasurer"))
        self.assertTrue(scan_text("-----BEGIN RSA PRIVATE KEY-----"))

    def test_allows_clean_operational_text(self) -> None:
        self.assertEqual(
            scan_text("Total budget for last year fest was INR 645000. Call +91 98201 44120."),
            [],
        )
        self.assertEqual(
            scan_handover_payload({"title": "Treasurer Handover", "roleNotes": "Submit forms by Aug 15"}),
            [],
        )


if __name__ == "__main__":
    unittest.main()
