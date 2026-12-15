"""Byte-identical copies of scripts/nas-connector/{krutidev,id_documents,id_content,docx_clean}.py.

Copied, not imported from the connector folder, so the ingest service deploys
on its own (~/forge-ingest) and never loads the running connector's code.
tests/test_vendor_drift.py fails when a copy and its original differ.
"""
