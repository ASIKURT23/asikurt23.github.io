#!/usr/bin/env python3
"""Assemble untrusted user uploads as inert Android app assets."""
import argparse
import io
import json
import re
import shutil
import stat
import subprocess
import sys
import zipfile
from pathlib import Path, PurePosixPath

from PIL import Image, UnidentifiedImageError

ROOT = Path(__file__).resolve().parents[1]
MAX_HTML = 1024 * 1024
MAX_JSON = 512 * 1024
MAX_PROJECT_ZIP = 1024 * 1024
MAX_PROJECT_FILES = 200
MAX_PROJECT_UNPACKED = 10 * 1024 * 1024
PACKAGE_PATTERN = re.compile(r"[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+")
PAYLOAD_FILES = {
    "payload/index.html",
    "payload/data.json",
    "payload/project.zip",
    "payload/icon.png",
    "payload/logo.png",
    "payload/metadata.json",
}
PAYLOAD_LIMITS = {
    "payload/index.html": MAX_HTML,
    "payload/data.json": MAX_JSON,
    "payload/project.zip": MAX_PROJECT_ZIP,
    "payload/icon.png": 5 * 1024 * 1024,
    "payload/logo.png": 5 * 1024 * 1024,
    "payload/metadata.json": 4096,
}


def fail(message):
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def read_payload(archive_path):
    try:
        with zipfile.ZipFile(archive_path) as archive:
            files = {}
            for info in archive.infolist():
                name = info.filename
                if info.is_dir():
                    if name != "payload/":
                        fail(f"Unexpected directory in payload: {name}")
                    continue
                if name not in PAYLOAD_FILES or name in files:
                    fail(f"Unexpected or duplicate payload file: {name}")
                if info.flag_bits & 0x1:
                    fail(f"Encrypted payload entries are not supported: {name}")
                if info.file_size > PAYLOAD_LIMITS[name]:
                    fail(f"Payload entry exceeds its size limit: {name}")
                files[name] = archive.read(info)
    except (OSError, zipfile.BadZipFile, RuntimeError) as error:
        fail(f"Cannot read uploaded payload ZIP: {error}")
    missing = PAYLOAD_FILES.difference(files)
    if missing:
        fail("Required payload entries are missing: " + ", ".join(sorted(missing)))
    return files


def decode_text(value, label, maximum):
    if len(value) > maximum:
        fail(f"{label} exceeds the {maximum // 1024} KB limit")
    try:
        return value.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        fail(f"{label} must be UTF-8 encoded: {error}")


def validate_project_zip(data, assets):
    if len(data) > MAX_PROJECT_ZIP:
        fail("project.zip exceeds the 1 MB upload limit")
    total = 0
    count = 0
    root = assets.resolve()
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for info in archive.infolist():
                name = info.filename.replace("\\", "/")
                path = PurePosixPath(name)
                mode = info.external_attr >> 16
                if path.is_absolute() or ".." in path.parts or not path.parts:
                    fail(f"Unsafe path inside project.zip: {info.filename}")
                if stat.S_ISLNK(mode):
                    fail(f"Symlinks are not allowed in project.zip: {info.filename}")
                if info.flag_bits & 0x1:
                    fail(f"Encrypted project entries are not supported: {info.filename}")
                if info.is_dir():
                    continue
                count += 1
                total += info.file_size
                if count > MAX_PROJECT_FILES:
                    fail("project.zip may contain at most 200 files")
                if info.file_size > MAX_PROJECT_UNPACKED or total > MAX_PROJECT_UNPACKED:
                    fail("Unpacked project.zip may not exceed 10 MB")
                if info.file_size and info.compress_size == 0:
                    fail(f"Invalid compressed size in project.zip: {info.filename}")
                if info.compress_size and info.file_size / info.compress_size > 250:
                    fail(f"Suspicious compression ratio in project.zip: {info.filename}")
                target = assets / "project" / Path(*path.parts)
                if not target.resolve().is_relative_to(root):
                    fail(f"Unsafe destination inside project.zip: {info.filename}")
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as source, target.open("wb") as destination:
                    shutil.copyfileobj(source, destination, length=64 * 1024)
    except (OSError, zipfile.BadZipFile, RuntimeError) as error:
        fail(f"Cannot read project.zip: {error}")


def normalized_icon(data, destination):
    try:
        with Image.open(io.BytesIO(data)) as source:
            source.verify()
        with Image.open(io.BytesIO(data)) as source:
            if source.width > 4096 or source.height > 4096:
                fail("Logo dimensions may not exceed 4096 by 4096")
            icon = source.convert("RGBA")
            canvas = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
            scale = min(448 / max(icon.width, icon.height), 1)
            size = (
                max(1, round(icon.width * scale)),
                max(1, round(icon.height * scale)),
            )
            resized = icon.resize(size, Image.Resampling.LANCZOS)
            canvas.alpha_composite(resized, ((512 - size[0]) // 2, (512 - size[1]) // 2))
            canvas.save(destination, format="PNG", optimize=True)
    except (OSError, ValueError, UnidentifiedImageError, Image.DecompressionBombError) as error:
        fail(f"Uploaded logo is not a valid raster PNG: {error}")


def load_config(args, metadata):
    app_name = args.app_name.strip()
    package_name = args.package_name.strip()
    logo_name = args.logo_name.strip()
    if not app_name or len(app_name) > 40 or any(ord(char) < 32 for char in app_name):
        fail("app_name must contain 1 to 40 printable characters")
    if not PACKAGE_PATTERN.fullmatch(package_name):
        fail("package_name is not a valid Android package identifier")
    if not logo_name or len(logo_name) > 180 or any(ord(char) < 32 for char in logo_name):
        fail("logo_name is invalid")
    if metadata.get("app_name") != app_name or metadata.get("package_name") != package_name:
        fail("Workflow inputs do not match payload metadata")
    if metadata.get("logo_name") != logo_name:
        fail("Workflow logo name does not match payload metadata")
    return app_name, package_name


def install_template():
    manifest_path = ROOT / "apk-template" / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"Cannot read Android template manifest: {error}")
    for item in manifest.get("files", []):
        source = (ROOT / "apk-template" / item["source"]).resolve()
        target = (ROOT / item["target"]).resolve()
        if not source.is_relative_to((ROOT / "apk-template").resolve()):
            fail(f"Unsafe template source path: {item['source']}")
        if not target.is_relative_to(ROOT):
            fail(f"Unsafe template destination path: {item['target']}")
        if not source.is_file():
            fail(f"Android template file is missing: {item['source']}")
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--build-id", required=True)
    parser.add_argument("--app-name", required=True)
    parser.add_argument("--package-name", required=True)
    parser.add_argument("--logo-name", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{32}", args.build_id):
        fail("Invalid build id")

    payload_path = ROOT / ".apk-builds" / args.build_id / "payload.zip"
    if not payload_path.is_file():
        fail("Payload ZIP was not found on the build branch")
    files = read_payload(payload_path)
    html = decode_text(files["payload/index.html"], "HTML", MAX_HTML)
    data_json = decode_text(files["payload/data.json"], "JSON", MAX_JSON)
    try:
        json.loads(data_json)
    except json.JSONDecodeError as error:
        fail(f"Uploaded JSON is invalid: {error}")
    try:
        metadata = json.loads(files["payload/metadata.json"].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        fail(f"Payload metadata is invalid: {error}")
    app_name, package_name = load_config(args, metadata)

    project_zip = files["payload/project.zip"]
    icon_data = files["payload/icon.png"]
    if files["payload/logo.png"] != icon_data:
        fail("Normalized logo payload does not match icon.png")
    if len(icon_data) > 5 * 1024 * 1024:
        fail("Normalized logo exceeds the 5 MB limit")

    install_template()
    (ROOT / "index.html").write_text(html, encoding="utf-8")
    (ROOT / "icon.png").write_bytes(icon_data)
    (ROOT / "apk-config.json").write_text(json.dumps({
        "app_name": app_name,
        "package_name": package_name,
        "icon_background": "#0B1220",
        "start_url": ""
    }, ensure_ascii=False), encoding="utf-8")

    assets = ROOT / "app" / "src" / "main" / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    (assets / "data.json").write_text(data_json, encoding="utf-8")
    (assets / "project.zip").write_bytes(project_zip)
    (assets / "logo.png").write_bytes(icon_data)
    normalized_icon(icon_data, ROOT / "icon.png")
    validate_project_zip(project_zip, assets)

    result = subprocess.run(
        [sys.executable, "scripts/prepare.py"],
        cwd=ROOT,
        check=False,
        text=True,
        capture_output=True
    )
    if result.stdout:
        print(result.stdout, end="")
    if result.returncode:
        if result.stderr:
            print(result.stderr, end="", file=sys.stderr)
        fail("Android resources could not be prepared")
    print(f'Prepared APK project for "{app_name}" ({package_name})')


if __name__ == "__main__":
    main()
