#!/bin/sh
# Tesseract on one OpenMP thread: forge_ingest OCRs several pages at once.
OMP_THREAD_LIMIT=1 exec "$HOME/ocr/bin/tesseract" "$@"
