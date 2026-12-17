"""Load and check publisher.yaml."""
from __future__ import annotations

from pathlib import Path

import yaml

from .schemas import schema_errors


class ConfigError(ValueError):
    pass


def load_config(path: Path) -> dict:
    if not path.is_file():
        raise ConfigError(f"Config file not found: {path}")
    try:
        data = yaml.safe_load(path.read_text("utf-8"))
    except yaml.YAMLError as error:
        raise ConfigError(f"{path.name} is not valid YAML: {error}") from error
    if not isinstance(data, dict):
        raise ConfigError(f"{path.name} must be a YAML mapping.")
    # YAML turns 2026-03-01 into a date object; the schema expects text.
    for section in ("document",):
        for key in ("effective_date",):
            value = data.get(section, {}).get(key) if isinstance(data.get(section), dict) else None
            if value is not None and not isinstance(value, str):
                data[section][key] = value.isoformat()
    for relation in (data.get("authority") or {}).get("relations", []) or []:
        if isinstance(relation, dict) and relation.get("effective_from") is not None and not isinstance(relation["effective_from"], str):
            relation["effective_from"] = relation["effective_from"].isoformat()
    errors = schema_errors("config", data)
    if errors:
        raise ConfigError(f"{path.name} has problems:\n  - " + "\n  - ".join(errors))
    return data


def network_name(config: dict) -> str:
    """The published network name: config network.name, or the publisher id with _ for -."""
    return (config.get("network") or {}).get("name") or config["publisher"]["id"].replace("-", "_")
