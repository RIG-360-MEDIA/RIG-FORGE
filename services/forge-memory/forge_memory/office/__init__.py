"""An office's own documents, in two halves: read_there runs beside the drive, load runs beside the database. Only text travels between them."""

# The reading half as a small folder of its own: these files, beside forge_ingest's four. None of them may need the database.
THERE = ("__init__", "batch", "child", "identity", "limits", "listing", "read_other", "read_pdf", "read_sheets", "read_there", "read_word", "readers",
         "rules", "words")
THERE_INGEST = ("__init__.py", "pdf.py", "convert.py", "triage.py", "vendor/__init__.py", "vendor/krutidev.py", "vendor/id_documents.py", "vendor/id_content.py")
