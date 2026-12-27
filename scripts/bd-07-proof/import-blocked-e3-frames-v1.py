"""Offline one-time parser for the exact pinned blocked E3 artifact.

Checks ZIP/member bytes first. Extracts one original attempt object at a
time. The old pretty JSON is never loaded as a whole; this is not a
general live transport or a way to synthesize missing records.
"""
import hashlib
import io
import json
import sys
import zipfile

ZIP_SHA = "80277465dd67cac4b39d11c04a99cef4e50ccb8198959f4646785b9719017c32"
MEMBER_SHA = "74279dabf352d0fd0076716d5fd639dee6249848b33de889d2d19a375055e659"
CHUNK = 1024 * 1024
MAX_BUFFER = 32 * 1024 * 1024

def stream_sha(f):
    h = hashlib.sha256()
    while True:
        b = f.read(CHUNK)
        if not b:
            break
        h.update(b)
    return h.hexdigest()

def require(ok, code):
    if not ok:
        raise ValueError(code)

def main(p):
    with open(p, "rb") as f:
        require(stream_sha(f) == ZIP_SHA, "LEGACY_ZIP_SHA_MISMATCH")
    with zipfile.ZipFile(p) as z:
        require(sorted(z.namelist()) == ["capture-manifest.json", "capture-process.json", "sha256-manifest.txt"], "LEGACY_ARCHIVE_INVENTORY_MISMATCH")
        with z.open("capture-manifest.json") as f:
            require(stream_sha(f) == MEMBER_SHA, "LEGACY_MEMBER_SHA_MISMATCH")
        with io.TextIOWrapper(z.open("capture-manifest.json"), encoding="utf-8") as f:
            # Exact SHA-pinned pretty JSON layout, not a general archive parser.
            buf, marker = "", '"attempts": ['
            while marker not in buf:
                data = f.read(CHUNK)
                require(data, "LEGACY_ATTEMPTS_MISSING")
                buf += data
                require(len(buf) <= MAX_BUFFER, "LEGACY_PARSE_BUFFER_LIMIT")
            buf = buf.split(marker, 1)[1]
            decoder, n = json.JSONDecoder(), 0
            while True:
                buf = buf.lstrip()
                if not buf:
                    buf = f.read(CHUNK)
                    require(buf, "LEGACY_ATTEMPTS_TRUNCATED")
                    continue
                if buf.startswith(","):
                    buf = buf[1:]
                    continue
                if buf.startswith("]"):
                    break
                try:
                    attempt, end = decoder.raw_decode(buf)
                except json.JSONDecodeError:
                    data = f.read(CHUNK)
                    require(data, "LEGACY_ATTEMPT_TRUNCATED")
                    buf += data
                    require(len(buf) <= MAX_BUFFER, "LEGACY_PARSE_BUFFER_LIMIT")
                    continue
                n += 1
                require(attempt["seq"] == n, "LEGACY_ATTEMPT_SEQUENCE_MISMATCH")
                line = json.dumps(attempt, separators=(",", ":"), ensure_ascii=False)
                require(len(line.encode("utf-8")) <= 16842752, "LEGACY_FRAME_RAW_LIMIT")
                sys.stdout.write(line + "\n")
                buf = buf[end:]
            require(n == 1078, "LEGACY_ATTEMPT_COUNT_MISMATCH")

if __name__ == "__main__":
    try:
        require(len(sys.argv) == 2, "LEGACY_IMPORT_USAGE")
        main(sys.argv[1])
    except Exception:
        print("LEGACY_IMPORT_REFUSED", file=sys.stderr)
        sys.exit(1)
