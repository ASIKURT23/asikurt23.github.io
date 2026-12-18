#!/usr/bin/env python3
"""Prepare app assets, launcher icons, package name and Android resources."""
import json
import os
import re
import shutil
import sys
from xml.sax.saxutils import escape
from urllib.parse import urlsplit
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "app/src/main/res")
ASSETS = os.path.join(ROOT, "app/src/main/assets")


def fail(message):
    print("ERROR:", message)
    sys.exit(1)


try:
    with open(os.path.join(ROOT, "apk-config.json"), encoding="utf-8") as file:
        config = json.load(file)
except (OSError, json.JSONDecodeError) as error:
    fail(f"Could not read apk-config.json: {error}")

name = str(config.get("app_name", "")).strip()
package = str(config.get("package_name", "")).strip()
background = str(config.get("icon_background", "")).strip()
start_url = str(config.get("start_url", "")).strip()

if not name or len(name) > 40:
    fail("app_name must contain 1 to 40 characters")
if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+", package):
    fail("package_name is not a valid Android package identifier")
if not re.fullmatch(r"#[0-9A-Fa-f]{6}", background):
    fail("icon_background must use #RRGGBB format")
if len(start_url) > 2048:
    fail("start_url must be 2048 characters or fewer")
if start_url:
    try:
        parsed_url = urlsplit(start_url)
        if parsed_url.scheme != "https" or not parsed_url.hostname or parsed_url.username or parsed_url.password:
            fail("start_url must be an HTTPS URL without embedded credentials")
        parsed_url.port
    except ValueError:
        fail("start_url is not a valid HTTPS URL")

gradle_path = os.path.join(ROOT, "app/build.gradle")
with open(gradle_path, encoding="utf-8") as file:
    gradle = file.read()
if "__PACKAGE_NAME__" not in gradle:
    fail("Package placeholder is missing from app/build.gradle")
with open(gradle_path, "w", encoding="utf-8") as file:
    file.write(gradle.replace("__PACKAGE_NAME__", package))

java_template = os.path.join(ROOT, "scripts/templates/MainActivity.java")
with open(java_template, encoding="utf-8") as file:
    java = file.read()
if "__PACKAGE_NAME__" not in java:
    fail("Package placeholder is missing from MainActivity.java")
java = java.replace("__PACKAGE_NAME__", package)
java_path = os.path.join(ROOT, "app/src/main/java", package.replace(".", "/"), "MainActivity.java")
os.makedirs(os.path.dirname(java_path), exist_ok=True)
with open(java_path, "w", encoding="utf-8") as file:
    file.write(java)

index_path = os.path.join(ROOT, "index.html")
if not os.path.isfile(index_path):
    fail("index.html was not found")
os.makedirs(ASSETS, exist_ok=True)
shutil.copyfile(index_path, os.path.join(ASSETS, "index.html"))
with open(os.path.join(ASSETS, "start-url.txt"), "w", encoding="utf-8") as file:
    file.write(start_url + "\n")

icon_path = os.path.join(ROOT, "icon.png")
if not os.path.isfile(icon_path):
    fail("icon.png was not found")
try:
    icon = Image.open(icon_path).convert("RGBA")
except (OSError, ValueError, Image.DecompressionBombError) as error:
    fail(f"Could not read icon.png: {error}")

width, height = icon.size
side = max(width, height)
square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
square.alpha_composite(icon, ((side - width) // 2, (side - height) // 2))
if side < 192:
    print("Warning: icon.png is small; 512x512 or larger is recommended.")


def save_icon(image, size, fill, path):
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    edge = max(1, int(size * fill))
    resized = image.resize((edge, edge), Image.Resampling.LANCZOS)
    canvas.alpha_composite(resized, ((size - edge) // 2, (size - edge) // 2))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    canvas.save(path, optimize=True)


for density, legacy_size, adaptive_size in [
    ("mdpi", 48, 108),
    ("hdpi", 72, 162),
    ("xhdpi", 96, 216),
    ("xxhdpi", 144, 324),
    ("xxxhdpi", 192, 432),
]:
    for icon_name in ("ic_launcher", "ic_launcher_round"):
        save_icon(square, legacy_size, 0.94, f"{RES}/mipmap-{density}/{icon_name}.png")
    save_icon(square, adaptive_size, 0.72, f"{RES}/mipmap-{density}/ic_launcher_foreground.png")

values = os.path.join(RES, "values")
os.makedirs(values, exist_ok=True)
with open(os.path.join(values, "strings.xml"), "w", encoding="utf-8") as file:
    file.write(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'    <string name="app_name">{escape(name)}</string>\n</resources>\n'
    )
with open(os.path.join(values, "colors.xml"), "w", encoding="utf-8") as file:
    file.write(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'    <color name="ic_background">{background}</color>\n</resources>\n'
    )

print(f'Prepared "{name}" ({package}), icon {side}px')
