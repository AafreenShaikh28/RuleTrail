import pytest

from ruletrail.config import ConfigError, load_config, network_name

GOOD = """
publisher: {id: cascadia-cottage-food, name: Cascadia Dept of Agriculture, jurisdiction: {level: state, name: State of Cascadia}}
document: {title: Cottage Food Rules, version: "2026.1", effective_date: 2026-03-01, synthetic: true}
terms: {license: CC0-1.0, attribution: Cascadia (fictional)}
"""


def test_good_config_and_dates_become_text(tmp_path):
    path = tmp_path / "publisher.yaml"
    path.write_text(GOOD)
    config = load_config(path)
    assert config["document"]["effective_date"] == "2026-03-01"
    assert network_name(config) == "cascadia_cottage_food"


def test_missing_metadata_is_reported(tmp_path):
    path = tmp_path / "publisher.yaml"
    path.write_text(GOOD.replace("terms: {license: CC0-1.0, attribution: Cascadia (fictional)}", ""))
    with pytest.raises(ConfigError, match="'terms' is a required property"):
        load_config(path)


def test_bad_publisher_id_is_reported(tmp_path):
    path = tmp_path / "publisher.yaml"
    path.write_text(GOOD.replace("cascadia-cottage-food", "Bad Id!"))
    with pytest.raises(ConfigError, match="publisher.id"):
        load_config(path)


def test_missing_file_and_bad_yaml(tmp_path):
    with pytest.raises(ConfigError, match="not found"):
        load_config(tmp_path / "nope.yaml")
    bad = tmp_path / "bad.yaml"
    bad.write_text("publisher: [unclosed")
    with pytest.raises(ConfigError, match="not valid YAML"):
        load_config(bad)
