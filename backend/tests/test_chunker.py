from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.lib.chunker import chunk_text, tokenize


class TestChunker(unittest.TestCase):
    def test_tokenize_lowercases_and_removes_stopwords(self) -> None:
        tokens = tokenize("The Annual Fest Budget was INR 645000 and balanced.")
        self.assertIn("annual", tokens)
        self.assertIn("645000", tokens)
        self.assertNotIn("the", tokens)
        self.assertNotIn("and", tokens)

    def test_chunk_text_respects_800_char_limit(self) -> None:
        paragraph = ("Venue booking requires Form VB-04 signed 21 days prior. " * 30).strip()
        chunks = chunk_text(paragraph, "[doc:venue.txt]")
        self.assertGreater(len(chunks), 1)
        for ch in chunks:
            self.assertLessEqual(len(ch["text"]), 800)
            self.assertTrue(len(ch["tokens"]) > 0)
            self.assertEqual(ch["sourceRef"], "[doc:venue.txt]")


if __name__ == "__main__":
    unittest.main()
