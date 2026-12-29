"""Package and check the two local 04 artifacts without including any reference media."""
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED


def digest(data):
    return sha256(data).hexdigest()


def load(path):
    return json.loads(path.read_text())


def indexed(path):
    rows = [json.loads(line) for line in path.read_text().splitlines()]
    table = {r["id"]: r for r in rows}
    assert len(table) == len(rows)
    return table


def package(root, name, paths, verify):
    source = root / name
    filename = root / (name + ".zip")
    assert set(paths) == {p.name for p in source.iterdir()}
    assert all((source / path).is_file() and not (source / path).is_symlink() for path in paths)
    entries = {name + "/" + p: source / p for p in sorted(paths)}
    if not verify:
        with ZipFile(filename, "x") as archive:
            for entry, stored in entries.items():
                header = ZipInfo(entry, date_time=(1980, 1, 1, 0, 0, 0))
                header.create_system = 3
                header.external_attr = 0o100644 << 16
                archive.writestr(header, stored.read_bytes(), ZIP_DEFLATED, compresslevel=9)
    with ZipFile(filename, "r") as archive:
        assert archive.namelist() == list(entries)
        for item, stored in entries.items():
            assert archive.read(item) == stored.read_bytes(), item
    return {"files": len(entries), "bytes": filename.stat().st_size, "sha256": digest(filename.read_bytes())}


def main():
    if not __debug__:
        raise RuntimeError("Enable Python assertions for verification.")
    root = Path(sys.argv[1])
    verify = "--verify" in sys.argv[2:]
    here = Path(__file__).resolve().parent
    index = load(root / "library/index.json")
    assert index["revision"] == load(here / "bytes.json")["catalogRevision"]
    profiles = indexed(here.parent / "profiles.jsonl")
    assert indexed(root / "profiles.jsonl") == profiles
    assert len(profiles) == len(index["contents"]) == 903
    listing = (root / "preview/index.html").read_text()
    assert sorted(re.findall(r'href="sphere\.html\?material=([^"]+)"', listing)) == sorted(profiles)
    assert sorted(re.findall(r'<img [^>]+src="([^"]+)\.png"', listing)) == sorted(profiles)
    packages = {"index.json"}
    preview = {"index.html", "sphere.html"}
    observed = []
    for row in index["contents"]:
        key = row["id"]
        assert re.fullmatch(r"[a-z0-9_-]+", key)
        assert key in profiles and key + ".png" not in preview
        preview.add(key + ".png")
        for i, p in enumerate(row["packages"]):
            assert p["path"] == f"{key}.{i}.json" and p["path"] not in packages
            packages.add(p["path"])
            bundle = load(root / "library" / p["path"])
            assert p["digest"] == bundle["digest"]
            observed.append((key, p.get("variant"), p["digest"]))
    records = [json.loads(line) for line in (here.parent / "replay.jsonl").read_text().splitlines()]
    assert len(observed) == 972
    assert [(r["id"], r.get("variant"), r["digest"]) for r in records] == observed
    proof = {
        "revision": index["revision"],
        "library": package(root, "library", packages, verify),
        "preview": package(root, "preview", preview, verify),
        "sphere": digest((root / "preview/sphere.html").read_bytes()),
    }
    path = root / "archives.json"
    if verify:
        assert load(path) == proof
    else:
        with path.open("x") as output:
            output.write(json.dumps(proof, indent=2) + "\n")
    print(json.dumps(proof))


if __name__ == "__main__":
    main()
