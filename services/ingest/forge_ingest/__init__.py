"""RIG Forge single document-reading pipeline (plan P3 S3.1-S3.3).

One code path for every file: intake -> ID filter -> page triage -> convert /
OCR -> layout and tables (Docling, pinned) -> structure-aware chunks ->
embed -> write to a NEW versioned collection -> audit record.
"""
PARSER_VERSION = "forge-ingest 1.0"
