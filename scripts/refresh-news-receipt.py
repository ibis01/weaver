#!/usr/bin/env python3
"""Run a real exact-byte Gitleaks scan and append its central lineage receipt."""
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
LINEAGE = ROOT / "docs/security/evidence/gitleaks-changeset-scan.json"

def main():
    if len(sys.argv) < 3:
        raise SystemExit("usage: refresh-news-receipt.py GITLEAKS PATH...")
    binary = Path(sys.argv[1]).resolve(strict=True)
    version = subprocess.check_output([str(binary), "version"], text=True).strip()
    if version != "8.30.1":
        raise SystemExit("unexpected Gitleaks version")
    x = json.loads(LINEAGE.read_text())
    previous = next(s for s in reversed(x["scans"])
                    if s.get("kind") == "executed"
                    and s["id"].startswith("dependency-maintenance-final-byte-receipt-")
                    and "sha256Manifest" in s)
    paths = sorted(set(previous["sha256Manifest"]) | set(sys.argv[2:]))
    b = {}
    for name in paths:
        if name == LINEAGE.relative_to(ROOT).as_posix():
            raise SystemExit("self-referential receipt scope")
        p = (ROOT / name).resolve(strict=True)
        if not p.is_relative_to(ROOT) or not p.is_file():
            raise SystemExit(f"invalid scan path: {name}")
        b[name] = p.read_bytes()
    with tempfile.TemporaryDirectory(prefix="news-gitleaks-") as tmp:
        staged = Path(tmp) / "scope"
        for name, data in b.items():
            p = staged / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        report = Path(tmp) / "report.json"
        subprocess.run([str(binary), "dir", str(staged), "--config",
                        str(ROOT / ".gitleaks.toml"), "--redact", "--report-format", "json",
                        "--report-path", str(report)], check=True, cwd=ROOT)
        if json.loads(report.read_text()) != []:
            raise SystemExit("nonzero or invalid scan report")
    for name, data in b.items():
        if (ROOT / name).read_bytes() != data:
            raise SystemExit(f"scan bytes changed: {name}")
    now = datetime.datetime.now(datetime.timezone.utc)
    baseline = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True, cwd=ROOT).strip()
    scan = dict(
        id="dependency-maintenance-final-byte-receipt-news-" + now.strftime("%Y%m%dT%H%M%S"),
        kind="executed", executedAt=now.isoformat(), baseline=baseline,
        tool=dict(name="gitleaks", version=version, mode="dir staged scope", config=".gitleaks.toml"),
        scope="Exact changed bytes and prior maintenance receipt paths; central receipt excluded from its own scope; repository-configured exclusions apply.",
        filesScanned=len(b), bytesScanned=sum(map(len, b.values())),
        findings=0, result="no leaks found",
        manifest=[f"{name} {len(data)}" for name, data in b.items()],
        sha256Manifest={name: hashlib.sha256(data).hexdigest() for name, data in b.items()},
        gitBlobShaManifest={name: hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() for name, data in b.items()},
    )
    x["scans"].append(scan)
    LINEAGE.write_text(json.dumps(x, indent=2) + "\n")

if __name__ == "__main__":
    main()
