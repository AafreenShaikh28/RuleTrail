"""Canonical section text and its SHA-256 hash.

The browser verifier (frontend/src/verification/canonical.js) implements the same
rule. Both are tested against shared/fixtures/hash_vectors.json, so a change here
must be made there too.

Rule, in order:
  1. Unicode NFC normalization (so "é" typed two ways hashes the same).
  2. CRLF and lone CR become LF.
  3. Trailing spaces and tabs are removed from every line.
  4. Leading and trailing newlines are removed from the whole text.
  5. The result is encoded as UTF-8 and hashed with SHA-256 (lowercase hex).

The hash covers only the text, never a JSON serialization of it.
"""
import hashlib
import unicodedata


def canonical_text(text: str) -> str:
    """Return the canonical form of a section's text."""
    if not isinstance(text, str):
        raise TypeError(f"section text must be a string, not {type(text).__name__}")
    text = unicodedata.normalize("NFC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.rstrip(" \t") for line in text.split("\n")]
    return "\n".join(lines).strip("\n")


def section_hash(text: str) -> str:
    """Return the lowercase hex SHA-256 of the canonical text."""
    return hashlib.sha256(canonical_text(text).encode("utf-8")).hexdigest()
