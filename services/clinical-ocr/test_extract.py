import io
import unittest
import pymupdf
from extract import extract, pages


class ExtractionTest(unittest.TestCase):
    def test_printed_training_label(self):
        with pymupdf.open() as doc:
            page = doc.new_page(width=400, height=140)
            page.insert_text((30, 72), "TRAINING LABEL 123", fontsize=24)
            output = extract(doc.tobytes())
        regions = output["pages"][0]["regions"]
        self.assertIn("TRAINING", " ".join(r["text"].upper() for r in regions))
        self.assertTrue(all(len(r["box"]) == 4 for r in regions))

    def test_page_limit(self):
        with pymupdf.open() as doc:
            for _ in range(5):
                doc.new_page()
            with self.assertRaises(ValueError):
                list(pages(doc.tobytes()))


if __name__ == "__main__":
    unittest.main()
