import hashlib
import json
import struct
import sys
from pathlib import Path

BLOCK_SIZE = 4 * 1024 * 1024


def compute_integrity(data: bytes) -> dict:
    h = hashlib.sha256(data).hexdigest()
    blocks = []
    if len(data) == 0:
        blocks.append(hashlib.sha256(b"").hexdigest())
    else:
        for i in range(0, len(data), BLOCK_SIZE):
            blocks.append(hashlib.sha256(data[i : i + BLOCK_SIZE]).hexdigest())
    return {
        "algorithm": "SHA256",
        "hash": h,
        "blockSize": BLOCK_SIZE,
        "blocks": blocks,
    }


def unpack_asar(asar_path: Path, out_dir: Path):
    with asar_path.open("rb") as f:
        _, header_size, _, json_size = struct.unpack("<IIII", f.read(16))
        meta = json.loads(f.read(json_size).decode("utf-8"))
        base_offset = 8 + header_size

        def walk(node, dest_dir: Path):
            for name, entry in node.get("files", {}).items():
                target = dest_dir / name
                if "files" in entry:
                    target.mkdir(parents=True, exist_ok=True)
                    walk(entry, target)
                elif not entry.get("unpacked"):
                    target.parent.mkdir(parents=True, exist_ok=True)
                    f.seek(base_offset + int(entry["offset"]))
                    target.write_bytes(f.read(int(entry["size"])))

        out_dir.mkdir(parents=True, exist_ok=True)
        walk(meta, out_dir)


def pack_asar(src_dir: Path, asar_path: Path):
    chunks = []
    offset = 0

    def build_dir(d: Path) -> dict:
        nonlocal offset
        files = {}
        for item in sorted(d.iterdir(), key=lambda p: p.name):
            if item.is_dir():
                files[item.name] = build_dir(item)
            elif item.is_file():
                data = item.read_bytes()
                size = len(data)
                files[item.name] = {
                    "size": size,
                    "offset": str(offset),
                    "integrity": compute_integrity(data),
                }
                chunks.append(data)
                offset += size
        return {"files": files}

    meta = build_dir(src_dir)
    json_bytes = json.dumps(meta, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_size = len(json_bytes)
    aligned_size = (json_size + 3) & ~3
    pad = b"\x00" * (aligned_size - json_size)
    header = struct.pack("<IIII", 4, aligned_size + 8, aligned_size + 4, json_size)

    tmp_path = asar_path.with_suffix(".asar.tmp")
    with tmp_path.open("wb") as f:
        f.write(header)
        f.write(json_bytes)
        f.write(pad)
        for c in chunks:
            f.write(c)
    tmp_path.replace(asar_path)


if __name__ == "__main__":
    cmd = sys.argv[1]
    if cmd == "unpack":
        unpack_asar(Path(sys.argv[2]), Path(sys.argv[3]))
        print("Unpacked OK")
    elif cmd == "pack":
        pack_asar(Path(sys.argv[2]), Path(sys.argv[3]))
        print("Packed OK")
    else:
        raise SystemExit(f"Unknown cmd: {cmd}")
