"""ruletrail — command-line entry point.

  ruletrail build <document> --config publisher.yaml --output ./dist [--force]
  ruletrail validate ./dist
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .config import ConfigError
from .document_parser.model import DocumentError
from .packaging.bundle import BuildError, build_bundle


def command_build(args) -> int:
    try:
        report = build_bundle(Path(args.document), Path(args.config), Path(args.output),
                              vendor_dir=Path(args.vendor_dir) if args.vendor_dir else None,
                              node=args.node, force=args.force, allow_missing_peers=args.allow_missing_peers)
    except (ConfigError, DocumentError, BuildError) as error:
        print(f"ruletrail build: {error}", file=sys.stderr)
        return 1
    print(f"Built {report['output']}")
    print(f"  network:    {report['network']}")
    print(f"  sections:   {report['sections']}" + (f" ({report['pages']} pages)" if report["pages"] else ""))
    print(f"  references: {report['references']} {report['reference_status']}")
    if args.verbose:
        print(report["network_build"])
    print(f"Next: ruletrail validate {report['output']}")
    return 0


def command_validate(args) -> int:
    from .validation import validate_bundle
    report = validate_bundle(Path(args.bundle), node=args.node, vendor_dir=Path(args.vendor_dir) if args.vendor_dir else None)
    for line in report.lines():
        print(line)
    return 0 if report.ok else 1


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="ruletrail", description="Publish rulebooks as RuleTrail / Open Agentic Web sites.")
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build", help="Build a publisher bundle from a PDF or Markdown document.")
    build.add_argument("document")
    build.add_argument("--config", required=True, help="publisher.yaml")
    build.add_argument("--output", required=True, help="Output folder for the static site.")
    build.add_argument("--force", action="store_true", help="Replace an existing RuleTrail bundle in --output.")
    build.add_argument("--allow-missing-peers", action="store_true",
                       help="Treat references to peer bundles not built yet as declared (first pass of a circular build).")
    build.add_argument("--verbose", action="store_true")
    validate = sub.add_parser("validate", help="Check a built bundle.")
    validate.add_argument("bundle")
    for sub_parser in (build, validate):
        sub_parser.add_argument("--vendor-dir", help="Folder with the agentify-website runtime/ and scripts/.")
        sub_parser.add_argument("--node", default="node", help="Node.js 22+ executable.")
    args = parser.parse_args(argv)
    return command_build(args) if args.command == "build" else command_validate(args)


if __name__ == "__main__":
    sys.exit(main())
