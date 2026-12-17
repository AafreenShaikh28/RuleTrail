"""JSON Schemas for the config and every file in ruletrail/. Shared by build and validate."""
import json
from functools import cache
from importlib import resources

from jsonschema import Draft202012Validator


@cache
def validator(name: str) -> Draft202012Validator:
    text = resources.files(__package__).joinpath(f"{name}.schema.json").read_text("utf-8")
    return Draft202012Validator(json.loads(text))


def schema_errors(name: str, data) -> list[str]:
    """Return readable errors ('at publisher.id: ...'), empty when valid."""
    errors = sorted(validator(name).iter_errors(data), key=lambda e: list(e.absolute_path))
    return [f"at {'.'.join(str(p) for p in e.absolute_path) or '(top)'}: {e.message}" for e in errors]
