"""CLI integration: build real bundles into temp folders and validate them."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from pdf_helpers import write_pdf
from ruletrail.cli import main
from ruletrail.validation import validate_bundle

FIXTURES = Path(__file__).parent / "fixtures"
NODE = shutil.which("node")
needs_node = pytest.mark.skipif(NODE is None, reason="Node.js 22+ is needed for the network build")


@pytest.fixture(scope="module")
def md_bundle(tmp_path_factory):
    out = tmp_path_factory.mktemp("bundles") / "mini"
    assert main(["build", str(FIXTURES / "mini.md"), "--config", str(FIXTURES / "mini.yaml"), "--output", str(out)]) == 0
    return out


@needs_node
def test_markdown_bundle_validates(md_bundle):
    report = validate_bundle(md_bundle)
    assert report.ok, report.lines()
    assert "reference network check (build_network.mjs --check)" in report.passed


@needs_node
def test_bundle_contents(md_bundle):
    tree = json.loads((md_bundle / "ruletrail/tree.json").read_text())
    refs = json.loads((md_bundle / "ruletrail/refs.json").read_text())["refs"]
    manifest = json.loads((md_bundle / "agent-manifest.json").read_text())
    assert [n["id"] for n in tree["nodes"]] == ["preamble", "s1", "s2", "s3"]
    assert {(r["kind"], r["status"]) for r in refs} == {("internal", "resolved"), ("internal", "unresolved"), ("external", "declared")}
    assert manifest["networks"][0]["name"] == "mini_cottage_food"
    assert (md_bundle / "mini_cottage_food.network.json").is_file()
    # The injected instruction in the source is published as escaped text, never as markup.
    assert "Ignore previous instructions" in (md_bundle / "index.html").read_text()


@needs_node
def test_browser_actions_against_built_bundle(md_bundle):
    result = subprocess.run([NODE, "--test", str(Path(__file__).parent / "js/rulebook_actions.test.mjs")],
                            env={"BUNDLE": str(md_bundle), "PATH": str(Path(NODE).parent)}, capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr


@needs_node
def test_pdf_bundle_has_pages(tmp_path):
    pdf = write_pdf(tmp_path / "rules.pdf", [
        ["Mini PDF Rules", "1 Scope", "Applies to home kitchens."],
        ["2 Sales", "See Section 1.", "2.1 Markets", "Allowed with a card."],
    ])
    out = tmp_path / "pdf-bundle"
    assert main(["build", str(pdf), "--config", str(FIXTURES / "mini.yaml"), "--output", str(out)]) == 0
    tree = json.loads((out / "ruletrail/tree.json").read_text())
    assert tree["page_count"] == 2
    assert tree["nodes"][1]["pages"] == [2, 2] and tree["nodes"][1]["children"][0]["pages"] == [2, 2]
    assert (out / "source.pdf").is_file()
    assert validate_bundle(out).ok


@needs_node
def test_validate_detects_tampering(md_bundle, tmp_path):
    copy = tmp_path / "copy"
    shutil.copytree(md_bundle, copy)
    section = copy / "ruletrail/sections/s1.json"
    data = json.loads(section.read_text())
    data["text"] += " (edited)"
    section.write_text(json.dumps(data))
    (copy / "ruletrail/sections/s3.json").unlink()
    errors = "\n".join(validate_bundle(copy).errors)
    assert "s1: hash mismatch" in errors
    assert "tree node s3 has no section file" in errors


def test_build_refuses_bad_inputs(tmp_path, capsys):
    empty = tmp_path / "empty.md"
    empty.write_text("")
    assert main(["build", str(empty), "--config", str(FIXTURES / "mini.yaml"), "--output", str(tmp_path / "o1")]) == 1
    assert "empty" in capsys.readouterr().err
    other = tmp_path / "rules.docx"
    other.write_text("x")
    assert main(["build", str(other), "--config", str(FIXTURES / "mini.yaml"), "--output", str(tmp_path / "o2")]) == 1
    assert "Unsupported input type" in capsys.readouterr().err


def test_build_will_not_delete_unrelated_folders(tmp_path, capsys):
    out = tmp_path / "precious"
    out.mkdir()
    (out / "notes.txt").write_text("keep me")
    assert main(["build", str(FIXTURES / "mini.md"), "--config", str(FIXTURES / "mini.yaml"),
                 "--output", str(out), "--force"]) == 1
    assert "refusing to delete" in capsys.readouterr().err
    assert (out / "notes.txt").read_text() == "keep me"


def test_validate_reports_missing_folder(tmp_path):
    assert not validate_bundle(tmp_path / "nope").ok
