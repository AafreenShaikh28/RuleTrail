import json
from pathlib import Path

import pytest

from ruletrail.hashing import canonical_text, section_hash

VECTORS = json.loads((Path(__file__).parents[2] / "shared/fixtures/hash_vectors.json").read_text("utf-8"))["vectors"]


@pytest.mark.parametrize("vector", VECTORS, ids=[v["name"] for v in VECTORS])
def test_shared_vectors(vector):
    assert canonical_text(vector["input"]) == vector["canonical"]
    assert section_hash(vector["input"]) == vector["sha256"]


def test_nfd_and_nfc_hash_the_same():
    assert section_hash("Cafe\u0301") == section_hash("Caf\u00e9")


def test_non_string_refused():
    with pytest.raises(TypeError):
        canonical_text(None)


def test_browser_verifier_copies_are_identical():
    """The CLI ships templates/canonical.js into bundles; the frontend has its own copy."""
    root = Path(__file__).parents[2]
    shipped = (root / "publisher/ruletrail/templates/canonical.js").read_text("utf-8")
    frontend = (root / "frontend/src/verification/canonical.js").read_text("utf-8")
    assert shipped == frontend, "Update both copies of canonical.js together."
