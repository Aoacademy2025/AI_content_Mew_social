"""Inspect an unpublished release without extracting files or running project code.

Exit 2 means rejected input, exit 3 means the inspector is unavailable.
Usage: python3 -I scripts/inspect-ai-template.py ZIP MP4 [slug] [slot-or-0]
"""
import hashlib
import io
import json
import math
import os
import re
import resource
import stat
import struct
import subprocess
import sys
import unicodedata
import zipfile
import zlib
from pathlib import Path

MIB = 1024 ** 2
FONT_DIR = Path(__file__).resolve().parents[1] / "src/remotion/fonts/bai-jamjuree"
LICENSE_HASH = "74b7deafa632a5ed301dc322fcc2867ac200402e06b6d0b0b01faf09b8514e3e"
BLOCKED = {"agents.md", "claude.md", "hooks", "hooks.json", "settings.json", "mcp.json",
           "config.toml", "package.json", "node_modules", "autorun.inf", "desktop.ini"}


def require(ok):
    if not ok:
        raise ValueError("invalid release")


def distinct(items):
    result = {}
    for key, value in items:
        require(key not in result)
        result[key] = value
    return result


def check_path(entry, paths):
    name = entry.orig_filename
    require(name == entry.filename and len(name) <= 230)
    # Deliberately narrow portable paths. Reject NTFS ADS, device names,
    # invisible/bidi characters, path aliases and hidden configuration.
    parts = name.removesuffix("/").split("/")
    require(len(parts) <= 16)
    if parts[0] in (".claude", ".agents"):
        require(len(parts) <= 4 and
                (len(parts) < 2 or parts[1] == "skills") and
                (len(parts) < 3 or re.fullmatch(r"hero-[a-z0-9-]+", parts[2])) and
                ((entry.is_dir() and len(parts) < 4) or
                 (not entry.is_dir() and len(parts) == 4 and parts[-1] == "SKILL.md")))
    for index, part in enumerate(parts):
        key = unicodedata.normalize("NFKC", part).casefold()
        require(key not in BLOCKED and part.strip() == part and not part.endswith("."))
        require(key == part.casefold() and not re.fullmatch(
            r"(?:con|prn|aux|nul|com[0-9]|lpt[0-9]) *(?:\..*)?", key))
        require((index == 0 and part in (".claude", ".agents")) or
                (not part.startswith(".") and re.fullmatch(r"[\w\u0e00-\u0e7f. ()-]+", part)))
        prefix = "/".join(parts[:index+1])
        folded = unicodedata.normalize("NFC", prefix).casefold()
        kind = "dir" if index < len(parts)-1 or entry.is_dir() else "file"
        require(paths.setdefault(folded, (prefix, kind)) == (prefix, kind))


def check_payload(name, data):
    # File types allowed in this product. Text also has to be valid UTF-8.
    require(not data.startswith((b"MZ", b"\x7fELF", b"#!", b"PK\x03\x04", b"\x1f\x8b",
                                 b"7z\xbc\xaf", b"Rar!", b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe")))
    require(not zipfile.is_zipfile(io.BytesIO(data)))
    suffix = Path(name).suffix.lower()
    if suffix in (".woff2",) or Path(name).name == "LICENSE":
        require(re.fullmatch(r"bai-jamjuree-[a-z-]+-[467]00-normal\.woff2|LICENSE", Path(name).name))
        if suffix == ".woff2":
            require(data == (FONT_DIR / Path(name).name).read_bytes())
        else:
            require(hashlib.sha256(data).hexdigest() == LICENSE_HASH)
    elif suffix == ".png":
        require(data.startswith(b"\x89PNG\r\n\x1a\n") and data.endswith(b"IEND\xaeB`\x82"))
    elif suffix == ".mp4":
        require(data[4:8] == b"ftyp")
    elif suffix == ".wav":
        require(data[:4] == b"RIFF" and data[8:12] == b"WAVE")
    else:
        require(suffix in {".md", ".mjs", ".js", ".json", ".html", ".css"})
        require(len(data) <= 4 * MIB and b"\0" not in data and data.decode("utf-8").strip())


def read_member(raw, archive, entry, offset):
    # zipfile alone can silently stop at a forged uncompressed size. For
    # deflate, verify the real end marker and the output cap independently.
    raw.seek(offset)
    header = struct.unpack("<4s5H3L2H", raw.read(30))
    require(entry.header_offset == offset and header[0] == b"PK\x03\x04")
    require(header[2:4] == (entry.flag_bits, entry.compress_type))
    require(header[6:9] == (entry.CRC, entry.compress_size, entry.file_size) and not header[10])
    require(raw.read(header[9]) == entry.filename.encode("utf-8"))
    end = raw.tell() + entry.compress_size
    if entry.compress_type == zipfile.ZIP_DEFLATED:
        decoder = zlib.decompressobj(-15)
        remaining = entry.file_size
        while raw.tell() < end:
            block = raw.read(min(65536, end - raw.tell()))
            require(block)
            while block:
                remaining -= len(decoder.decompress(block, min(remaining + 1, 65536)))
                require(remaining >= 0 and not decoder.unused_data)
                block = decoder.unconsumed_tail
        require(decoder.eof and remaining == 0)
    else:
        require(entry.compress_type == zipfile.ZIP_STORED and entry.compress_size == entry.file_size)
    with archive.open(entry) as member:
        data = member.read(entry.file_size + 1)
        require(len(data) == entry.file_size and not member.read(1))
    return data, end


def inspect_archive(raw):
    # Bound central-directory parsing before allocating ZipInfo objects.
    require(os.fstat(raw.fileno()).st_size >= 22)
    raw.seek(-22, os.SEEK_END)
    pos = raw.tell()
    eocd = struct.unpack("<4s4H2LH", raw.read(22))
    require(eocd[:3] == (b"PK\x05\x06", 0, 0) and not eocd[7])
    require(0 < eocd[3] == eocd[4] <= 500 and eocd[5] <= MIB and eocd[5] + eocd[6] == pos)
    paths, names, essentials = {}, set(), {}
    offset = 0
    with zipfile.ZipFile(raw) as archive:
        require(len(archive.infolist()) == eocd[4] and archive.start_dir == eocd[6])
        require(sum(entry.file_size for entry in archive.infolist()) <= 300 * MIB)
        for entry in archive.infolist():
            name = entry.filename
            require(name not in names)
            names.add(name)
            check_path(entry, paths)
            mode = entry.external_attr >> 16
            require(not (entry.external_attr & 0x406) and not (entry.flag_bits & ~0x800))
            require(not entry.extra and not entry.comment)
            require(stat.S_IFMT(mode) in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG))
            require(entry.is_dir() or not (mode & 0o111))
            data, offset = read_member(raw, archive, entry, offset)
            if entry.is_dir():
                require(not data)
                continue
            check_payload(name, data)
            if name == "manifest.json" or name.startswith("."):
                require(len(data) <= MIB and len(essentials) < 3)
                essentials[name] = data
        require(offset == archive.start_dir)
    require("README.md" in names and "manifest.json" in essentials)
    for name in names:
        if name.endswith(".woff2"):
            require(str(Path(name).with_name("LICENSE")) in names)
    manifest = json.loads(essentials["manifest.json"], object_pairs_hook=distinct)
    require(isinstance(manifest, dict))
    slug, version, slot = (manifest.get(k) for k in ("slug", "version", "launchNumber"))
    require(isinstance(slug, str) and len(slug) <= 128 and re.fullmatch("[a-z0-9]+(-[a-z0-9]+)*", slug))
    require(isinstance(version, str) and re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}", version))
    require(slot is None or type(slot) is int and 1 <= slot <= 10)
    require(manifest.get("inputs") and isinstance(manifest["inputs"], (dict, list)))
    skill = f"/skills/hero-{slug}/SKILL.md"
    require(essentials.get(".agents" + skill) and essentials[".agents" + skill] == essentials.get(".claude" + skill))
    require(all(not n.startswith(".") or any((p + skill).startswith(n) for p in (".claude", ".agents"))
                for n in names))
    if len(sys.argv) > 3:
        require(slug == sys.argv[3] and str(slot or 0) == sys.argv[4])
    return {"slug": slug, "version": version, "launchNumber": slot}


def inspect_movie(raw):
    require(raw.read(8)[4:] == b"ftyp" and not zipfile.is_zipfile(raw))
    # Force MOV on inherited stdin only. Older ffprobe needs fast-start MP4 via pipe.
    def inspect_stream(protocol, source):
        raw.seek(0)
        return subprocess.run([
            "ffprobe", "-v", "error", "-max_alloc", "67108864", "-protocol_whitelist", protocol,
            "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-max_streams", "2",
            "-threads", "1", "-count_frames", "-show_entries",
            "stream=codec_name,width,height,duration,nb_read_frames", "-of", "json", *source
        ], stdin=raw, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=18)

    probe = inspect_stream("fd", ["-fd", "0", "fd:"])
    if probe.returncode and b"option 'fd': Option not found" in probe.stderr:
        probe = inspect_stream("pipe", ["pipe:0"])
    if b"Option not found" in probe.stderr or b"Failed to set value" in probe.stderr:
        raise RuntimeError("unsupported ffprobe")
    require(probe.returncode == 0 and not probe.stderr)
    streams = json.loads(probe.stdout)["streams"]
    require(len(streams) == 2)
    for stream in streams:
        duration = float(stream.get("duration", "0"))
        require(math.isfinite(duration) and duration > 0 and int(stream.get("nb_read_frames", 0)) > 0)
    video, audio = sorted(streams, key=lambda item: item["codec_name"], reverse=True)
    require(video["codec_name"] == "h264" and audio["codec_name"] == "aac")
    require((video["width"], video["height"]) == (1080, 1920))


def inspect(path, limit, check):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb", buffering=0) as raw:
        info = os.fstat(raw.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 0 < info.st_size <= limit)
        return check(raw)


if __name__ == "__main__":
    try:
        resource.setrlimit(resource.RLIMIT_CPU, (20, 21))
        resource.setrlimit(resource.RLIMIT_NOFILE, (64, 64))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        if sys.platform.startswith("linux"):
            resource.setrlimit(resource.RLIMIT_AS, (1024 * MIB, 1024 * MIB))
        result = inspect(sys.argv[1], 100 * MIB, inspect_archive)
        inspect(sys.argv[2], 30 * MIB, inspect_movie)
        print(json.dumps(result))
    except (ValueError, TypeError, KeyError, UnicodeError, EOFError, RecursionError,
            zipfile.BadZipFile, zlib.error, struct.error, NotImplementedError):
        sys.exit(2)
    except (OSError, RuntimeError, subprocess.TimeoutExpired, MemoryError):
        sys.exit(3)
