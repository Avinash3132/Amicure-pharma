"""Private stdin/stdout worker for one document. Never write clinical content to logs."""
import io
import json
import sys
import warnings

import cv2
import numpy as np
import pymupdf
from PIL import Image
from rapidocr_onnxruntime import RapidOCR

MAX_BYTES = 8 * 1024 * 1024
MAX_PIXELS = 8_000_000
MAX_PAGES = 4
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
warnings.simplefilter("error", Image.DecompressionBombWarning)


def pages(data):
    if data.startswith(b"%PDF-"):
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            if doc.needs_pass or not 1 <= len(doc) <= MAX_PAGES:
                raise ValueError("unsupported")
            for page in doc:
                if page.rect.is_empty or max(page.rect.width, page.rect.height) > 3500:
                    raise ValueError("unsupported")
                zoom = min(2, 2200 / max(page.rect.width, page.rect.height))
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), colorspace=pymupdf.csGRAY, alpha=False)
                yield np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
    else:
        with Image.open(io.BytesIO(data)) as image:
            if image.format not in ("JPEG", "PNG") or image.width * image.height > MAX_PIXELS or getattr(image, "n_frames", 1) != 1:
                raise ValueError("unsupported")
            yield np.asarray(image.convert("L"))


def extract(data):
    if not 0 < len(data) <= MAX_BYTES:
        raise ValueError("unsupported")
    engine = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1)
    result = []
    for number, gray in enumerate(pages(data), 1):
        enhanced = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)
        lines, _ = engine(cv2.cvtColor(enhanced, cv2.COLOR_GRAY2BGR))
        height, width = enhanced.shape
        if len(lines or []) > 400:
            raise ValueError("unsupported")
        result.append({"page": number, "width": width, "height": height,
                       "regions": [{"text": str(text)[:400], "confidence": float(confidence),
                                    "box": [[float(x), float(y)] for x, y in box]}
                                   for box, text, confidence in (lines or [])]})
    return {"engine": "RapidOCR 1.4.4 / PP-OCRv4 ONNX", "transform": "grayscale + CLAHE 2.0/8x8",
            "coordinates": "pixels in rendered page", "pages": result}


if __name__ == "__main__":
    try:
        print(json.dumps(extract(sys.stdin.buffer.read(MAX_BYTES + 1)), allow_nan=False))
    except Exception:
        sys.exit(2)
