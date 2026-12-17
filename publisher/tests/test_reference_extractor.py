from types import SimpleNamespace as S

from ruletrail.reference_extractor import ExternalRulebook, extract_references

COUNTY = ExternalRulebook("alder-county-food-code", ["Alder County Food Code", "County Food Code"])


def refs_for(text, books=(COUNTY,), ids=("s1", "s2.1", "s3")):
    sections = [S(id=i, text="") for i in ids] + [S(id="s9", text=text)]
    return extract_references(sections, list(books))


def summary(refs):
    return [(r["kind"], r["target_publisher"], r["target_section"], r["status"]) for r in refs]


def test_internal_reference_resolves():
    assert summary(refs_for("As set out in Section 2.1, sales are allowed.")) == [
        ("internal", None, "s2.1", "resolved")]


def test_list_of_sections():
    assert summary(refs_for("See Sections 1 and 3.")) == [
        ("internal", None, "s1", "resolved"), ("internal", None, "s3", "resolved")]


def test_missing_internal_target_is_kept_unresolved():
    refs = refs_for("Under § 7.4 a fee applies.")
    assert summary(refs) == [("internal", None, "s7.4", "unresolved")]
    assert refs[0]["reason"] == "target_not_found"


def test_external_alias_both_word_orders():
    assert summary(refs_for("Comply with the County Food Code, Section 4.2.")) == [
        ("external", "alder-county-food-code", "s4.2", "declared")]
    assert summary(refs_for("Comply with Section 4.2 of the Alder County Food Code.")) == [
        ("external", "alder-county-food-code", "s4.2", "declared")]


def test_external_checked_against_peer_bundle():
    book = ExternalRulebook("alder-county-food-code", ["County Food Code"], section_ids={"s4.2"})
    assert summary(refs_for("County Food Code Section 4.2 and County Food Code Section 9", books=[book])) == [
        ("external", "alder-county-food-code", "s4.2", "resolved"),
        ("external", "alder-county-food-code", "s9", "unresolved")]


def test_unknown_code_is_never_resolved_to_own_section():
    refs = refs_for("See Section 3 of the Federal Food Safety Act.")
    assert summary(refs) == [("external_unknown", None, "s3", "unresolved")]


def test_self_reference_is_ignored():
    assert refs_for("This Section 9 applies.", ids=()) == []


def test_alias_wrapped_across_lines_is_still_external():
    """Regression: PDF line wrap inside an alias made 'Section 3.1' resolve to our own s3.1."""
    refs = refs_for("For handling, see the County Food\nCode, Section 3.1.")
    assert summary(refs) == [("external", "alder-county-food-code", "s3.1", "declared")]
