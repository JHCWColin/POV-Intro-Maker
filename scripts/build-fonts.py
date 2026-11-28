#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build-fonts.py - build the OFFLINE FONT PACK for POV Intro Maker.

What it does
  1. downloads open-licensed TTFs from the Google Fonts repository
     (https://github.com/google/fonts) - raw.githubusercontent.com first,
     jsDelivr / github.com mirrors as automatic fallbacks;
  2. converts every TTF to WOFF2 with fontTools + brotli
     (NO subsetting, variable axes untouched - users type arbitrary text);
  3. copies each family's licence text (OFL.txt / LICENSE.txt);
  4. writes   src/renderer/fonts/fonts.css   (one @font-face per file)
              src/renderer/fonts/fonts.json  (manifest for the font picker);
  5. verifies every produced WOFF2 (loads it, checks glyph count / axes against
     the source TTF and checks that the cmap covers the characters the app needs).

Layout produced (all paths relative to the project root)
  src/renderer/fonts/files/<Family>-<Style>.woff2     (variable: <Family>-VF.woff2)
  src/renderer/fonts/licenses/<Family>-OFL.txt        (Apache fonts: <Family>-LICENSE.txt)
  src/renderer/fonts/fonts.css
  src/renderer/fonts/fonts.json

Usage
  python scripts/build-fonts.py                    # download + convert + css/json + verify
  python scripts/build-fonts.py --only "Noto Sans JP,Oswald"   # (re)build just these families
  python scripts/build-fonts.py --verify-only      # only re-run the cmap/integrity checks
  python scripts/build-fonts.py --list             # print the plan and exit
  python scripts/build-fonts.py --prune            # also delete files in files/ + licenses/ that are not in the plan
  python scripts/build-fonts.py --ref main         # float to the newest upstream commit (default: pinned SHA)

Requirements: Python 3.10+, `pip install fonttools brotli`.
Downloads are cached in %TEMP%/font-pack-cache (override with --cache-dir); the cache
is NOT inside the project, so it never ends up in the packaged app.

To drop or add a family edit the FAMILIES table below and re-run (with --prune).
"""

from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import re
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

# --------------------------------------------------------------------------- paths
ROOT = Path(__file__).resolve().parent.parent
FONT_DIR = ROOT / "src" / "renderer" / "fonts"
FILES_DIR = FONT_DIR / "files"
LIC_DIR = FONT_DIR / "licenses"
CSS_PATH = FONT_DIR / "fonts.css"
JSON_PATH = FONT_DIR / "fonts.json"
DEFAULT_CACHE = Path(tempfile.gettempdir()) / "font-pack-cache"

# Pinned tip of google/fonts `main` at the time the pack was first built
# (2026-11-28).  Pass `--ref main` to float to the newest upstream state.
DEFAULT_REF = "5026800714d07231937d92eb4cceabf06e05d74e"

# Generic client name on purpose: nothing about the app/user is sent to the CDNs.
USER_AGENT = "Mozilla/5.0 (compatible; font-fetcher/1.0)"

# --------------------------------------------------------------------------- samples
SAMPLE_JP = "さようなら、花泥棒さん"
SAMPLE_CN = "下花园 → 地铁朱辛庄站"
SAMPLE_LATIN = "645 899 0123456789"
SAMPLES = {"jp-serif": SAMPLE_JP, "jp-sans": SAMPLE_JP, "jp-display": SAMPLE_JP,
           "cn": SAMPLE_CN, "latin": SAMPLE_LATIN}
GROUP_ORDER = ["jp-serif", "jp-sans", "jp-display", "cn", "latin"]

WEIGHTS = {"Thin": 100, "ExtraLight": 200, "Light": 300, "Regular": 400, "Medium": 500,
           "SemiBold": 600, "Bold": 700, "ExtraBold": 800, "Black": 900}


def fam(family, slug, folder, group, label, styles=None, variable=None,
        license_id="OFL-1.1", license_src="OFL.txt", license_tag="OFL"):
    """Declare one family.

    styles   - static TTF style names as they appear in the file name
               (``Slug-<Style>.ttf``); a trailing ``Italic`` marks an italic face.
    variable - file name of the variable TTF (e.g. ``NotoSansJP[wght].ttf``).
    """
    return dict(family=family, slug=slug, folder=folder, group=group, label=label,
                styles=list(styles or []), variable=variable, license_id=license_id,
                license_src=license_src, license_tag=license_tag)


# --------------------------------------------------------------------------- families
# SIZE BUDGET: the pack is kept under ~110 MB (CJK static weights cost 1-4 MB each).
# The full wish-list was ~128 MiB, so these were left out - add the style name back to
# the `styles` list (or un-comment the family) and re-run to restore them:
#   Shippori Mincho B1  : Medium, SemiBold, ExtraBold   (+12.6 MiB)
#   Zen Old Mincho      : Medium, SemiBold               (+ 4.2 MiB)
#   Shippori Mincho     : SemiBold                       (+ 3.1 MiB)
#   Kaisei Decol        : Medium                         (+ 1.8 MiB)
#   Zen Kaku Gothic New : Medium                         (+ 1.0 MiB)
#   Rampart One         : whole family                   (+ 1.8 MiB)
FAMILIES = [
    # ---------------------------------------------------------------- Japanese serif / mincho
    fam("Shippori Mincho", "ShipporiMincho", "ofl/shipporimincho", "jp-serif",
        "しっぽり明朝 / Shippori Mincho",
        ["Regular", "Medium", "Bold", "ExtraBold"]),                 # (SemiBold dropped)
    fam("Shippori Mincho B1", "ShipporiMinchoB1", "ofl/shipporiminchob1", "jp-serif",
        "しっぽり明朝 B1 / Shippori Mincho B1",
        ["Regular", "Bold"]),                                         # (Medium/SemiBold/ExtraBold dropped)
    fam("Zen Old Mincho", "ZenOldMincho", "ofl/zenoldmincho", "jp-serif",
        "Zen オールド明朝 / Zen Old Mincho",
        ["Regular", "Bold", "Black"]),                                # (Medium/SemiBold dropped)
    fam("Kaisei Decol", "KaiseiDecol", "ofl/kaiseidecol", "jp-serif",
        "カイセイ デコール / Kaisei Decol",
        ["Regular", "Bold"]),                                         # (Medium dropped)
    fam("Zen Antique", "ZenAntique", "ofl/zenantique", "jp-serif",
        "Zen アンティーク / Zen Antique", ["Regular"]),
    fam("Yuji Syuku", "YujiSyuku", "ofl/yujisyuku", "jp-serif",
        "ユウジ シュク / Yuji Syuku", ["Regular"]),
    fam("Noto Serif JP", "NotoSerifJP", "ofl/notoserifjp", "jp-serif",
        "源ノ明朝 / Noto Serif JP", variable="NotoSerifJP[wght].ttf"),

    # ---------------------------------------------------------------- Japanese sans / rounded
    fam("Zen Maru Gothic", "ZenMaruGothic", "ofl/zenmarugothic", "jp-sans",
        "Zen 丸ゴシック / Zen Maru Gothic",
        ["Light", "Regular", "Medium", "Bold", "Black"]),
    fam("Zen Kaku Gothic New", "ZenKakuGothicNew", "ofl/zenkakugothicnew", "jp-sans",
        "Zen 角ゴシック New / Zen Kaku Gothic New",
        ["Regular", "Bold", "Black"]),                                # (Medium dropped)
    fam("Noto Sans JP", "NotoSansJP", "ofl/notosansjp", "jp-sans",
        "源ノ角ゴシック / Noto Sans JP", variable="NotoSansJP[wght].ttf"),
    fam("Murecho", "Murecho", "ofl/murecho", "jp-sans",
        "ムレチョ / Murecho", variable="Murecho[wght].ttf"),

    # ---------------------------------------------------------------- Japanese hand-written / display / pop
    fam("Klee One", "KleeOne", "ofl/kleeone", "jp-display",
        "クレー One / Klee One", ["Regular", "SemiBold"]),
    fam("Zen Kurenaido", "ZenKurenaido", "ofl/zenkurenaido", "jp-display",
        "Zen 紅道 / Zen Kurenaido", ["Regular"]),
    fam("Hachi Maru Pop", "HachiMaruPop", "ofl/hachimarupop", "jp-display",
        "はちまるポップ / Hachi Maru Pop", ["Regular"]),
    fam("Yusei Magic", "YuseiMagic", "ofl/yuseimagic", "jp-display",
        "油性マジック / Yusei Magic", ["Regular"]),
    fam("DotGothic16", "DotGothic16", "ofl/dotgothic16", "jp-display",
        "ドットゴシック16 / DotGothic16", ["Regular"]),
    fam("Dela Gothic One", "DelaGothicOne", "ofl/delagothicone", "jp-display",
        "デラゴシック One / Dela Gothic One", ["Regular"]),
    fam("Reggae One", "ReggaeOne", "ofl/reggaeone", "jp-display",
        "レゲエ One / Reggae One", ["Regular"]),
    fam("RocknRoll One", "RocknRollOne", "ofl/rocknrollone", "jp-display",
        "ロックンロール One / RocknRoll One", ["Regular"]),
    fam("Potta One", "PottaOne", "ofl/pottaone", "jp-display",
        "ポッタ One / Potta One", ["Regular"]),
    fam("Mochiy Pop One", "MochiyPopOne", "ofl/mochiypopone", "jp-display",
        "もちぃポップ One / Mochiy Pop One", ["Regular"]),
    # Rampart One dropped for the size budget (1.8 MiB):
    # fam("Rampart One", "RampartOne", "ofl/rampartone", "jp-display",
    #     "ランパート One / Rampart One", ["Regular"]),

    # ---------------------------------------------------------------- Simplified Chinese
    fam("Noto Sans SC", "NotoSansSC", "ofl/notosanssc", "cn",
        "思源黑体 / Noto Sans SC", variable="NotoSansSC[wght].ttf"),
    fam("Noto Serif SC", "NotoSerifSC", "ofl/notoserifsc", "cn",
        "思源宋体 / Noto Serif SC", variable="NotoSerifSC[wght].ttf"),
    fam("ZCOOL KuaiLe", "ZCOOLKuaiLe", "ofl/zcoolkuaile", "cn",
        "站酷快乐体 / ZCOOL KuaiLe", ["Regular"]),
    fam("ZCOOL QingKe HuangYou", "ZCOOLQingKeHuangYou", "ofl/zcoolqingkehuangyou", "cn",
        "站酷庆科黄油体 / ZCOOL QingKe HuangYou", ["Regular"]),
    fam("ZCOOL XiaoWei", "ZCOOLXiaoWei", "ofl/zcoolxiaowei", "cn",
        "站酷小薇LOGO体 / ZCOOL XiaoWei", ["Regular"]),
    fam("Ma Shan Zheng", "MaShanZheng", "ofl/mashanzheng", "cn",
        "马善政毛笔楷书 / Ma Shan Zheng", ["Regular"]),

    # ---------------------------------------------------------------- Latin / numerals
    fam("Barlow Condensed", "BarlowCondensed", "ofl/barlowcondensed", "latin",
        "窄体无衬线 / Barlow Condensed",
        ["Medium", "SemiBold", "Bold", "ExtraBold", "Black",
         "SemiBoldItalic", "BoldItalic", "ExtraBoldItalic", "BlackItalic"]),
    fam("Oswald", "Oswald", "ofl/oswald", "latin",
        "窄体粗黑 / Oswald", variable="Oswald[wght].ttf"),
    fam("Bebas Neue", "BebasNeue", "ofl/bebasneue", "latin",
        "大写窄体 / Bebas Neue", ["Regular"]),
    fam("Orbitron", "Orbitron", "ofl/orbitron", "latin",
        "科幻几何 / Orbitron", variable="Orbitron[wght].ttf"),
    fam("Rajdhani", "Rajdhani", "ofl/rajdhani", "latin",
        "科技方圆 / Rajdhani", ["Medium", "SemiBold", "Bold"]),
    fam("Michroma", "Michroma", "ofl/michroma", "latin",
        "宽体科技 / Michroma", ["Regular"]),
    # Syncopate is the one family that lives under apache/ (Apache-2.0), not ofl/.
    fam("Syncopate", "Syncopate", "apache/syncopate", "latin",
        "宽体大写 / Syncopate", ["Regular", "Bold"],
        license_id="Apache-2.0", license_src="LICENSE.txt", license_tag="LICENSE"),
    fam("Montserrat", "Montserrat", "ofl/montserrat", "latin",
        "几何无衬线 / Montserrat", variable="Montserrat[wght].ttf"),   # upright only
    fam("Outfit", "Outfit", "ofl/outfit", "latin",
        "现代几何 / Outfit", variable="Outfit[wght].ttf"),
    fam("Teko", "Teko", "ofl/teko", "latin",
        "窄体科技 / Teko", variable="Teko[wght].ttf"),
    fam("Big Shoulders Display", "BigShouldersDisplay", "ofl/bigshouldersdisplay", "latin",
        "芝加哥窄体 / Big Shoulders Display", variable="BigShouldersDisplay[wght].ttf"),
    fam("Anton", "Anton", "ofl/anton", "latin",
        "重磅窄体 / Anton", ["Regular"]),
    fam("Russo One", "RussoOne", "ofl/russoone", "latin",
        "硬朗粗黑 / Russo One", ["Regular"]),
    fam("Chakra Petch", "ChakraPetch", "ofl/chakrapetch", "latin",
        "泰式科技 / Chakra Petch", ["Medium", "SemiBold", "Bold"]),
]

# --------------------------------------------------------------------------- coverage tests
# name -> characters.  Which tests are *required* depends on the family group.
TESTS = {
    "jp_title":     "さようなら、花泥棒さん",
    # Japanese-specific characters of "メル 初音ミク 作曲 作词 编曲"
    # (词 / 编 are simplified-only forms, tested separately as "cn_credits").
    "jp_credits":   "メル初音ミク作曲",
    "cn_credits":   "作词编曲",
    "cn_station":   "下花园地铁朱辛庄站路公交",
    "digits":       "0123456789",
    "space":        " ",
    "hyphen":       "-",
    "gt":           ">",
    "arrow":        "→",
    "middot":       "·",
    "katakana_dot": "・",
}
REQUIRED = {
    "jp": ["jp_title", "jp_credits", "digits", "space", "hyphen", "gt"],
    "cn": ["cn_station", "cn_credits", "digits", "space", "hyphen", "gt"],
    "latin": ["digits", "space", "hyphen", "gt"],
}


def kind_of(group: str) -> str:
    return "jp" if group.startswith("jp-") else group


# --------------------------------------------------------------------------- plan
def expand(f: dict) -> list[dict]:
    """Expand a family declaration into its individual font files."""
    faces = []
    if f["variable"]:
        remote = f["variable"]
        out = remote.replace("[wght]", "-VF").rsplit(".", 1)[0] + ".woff2"
        faces.append(dict(remote=remote, out=out, weight=None, italic=False))
    for style in f["styles"]:
        italic = style.endswith("Italic")
        base = style[:-len("Italic")] if italic else style
        base = base or "Regular"
        faces.append(dict(remote=f"{f['slug']}-{style}.ttf", out=f"{f['slug']}-{style}.woff2",
                          weight=WEIGHTS[base], italic=italic))
    for face in faces:
        face["family"] = f["family"]
        face["folder"] = f["folder"]
    return faces


def license_out_name(f: dict) -> str:
    return f"{f['slug']}-{f['license_tag']}.txt"


# --------------------------------------------------------------------------- helpers
def log(*a):
    print(*a, flush=True)


def mb(n: float) -> str:
    return f"{n / (1024 * 1024):7.2f} MB"


def repo_urls(ref: str, repo_path: str) -> list[str]:
    q = urllib.parse.quote(repo_path)  # keeps "/", encodes "[" "]"
    return [
        f"https://raw.githubusercontent.com/google/fonts/{ref}/{q}",
        f"https://cdn.jsdelivr.net/gh/google/fonts@{ref}/{q}",
        f"https://fastly.jsdelivr.net/gh/google/fonts@{ref}/{q}",
        f"https://github.com/google/fonts/raw/{ref}/{q}",
    ]


FONT_MAGICS = (b"\x00\x01\x00\x00", b"true", b"OTTO", b"ttcf")


def is_font_blob(data: bytes) -> bool:
    return len(data) > 1024 and data[:4] in FONT_MAGICS


def is_cached_font(path: Path) -> bool:
    if not path.is_file() or path.stat().st_size <= 1024:
        return False
    with open(path, "rb") as fh:
        return fh.read(4) in FONT_MAGICS


def is_license_blob(data: bytes) -> bool:
    up = data.upper()
    return len(data) > 500 and (b"SIL OPEN FONT LICENSE" in up or b"APACHE LICENSE" in up)


def fetch(urls, dest: Path, validate, retries: int = 4) -> str:
    """Download the first working URL to dest (atomically). Returns the URL used."""
    last = None
    for attempt in range(retries):
        for url in urls:
            try:
                req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=90) as r:
                    data = r.read()
                if not validate(data):
                    raise IOError(f"unexpected content ({len(data)} bytes)")
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_name(dest.name + ".part")
                tmp.write_bytes(data)
                os.replace(tmp, dest)
                return url
            except Exception as exc:  # noqa: BLE001 - try next mirror
                last = exc
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"all mirrors failed for {dest.name}: {last}")


def cache_path(cache: Path, ref: str, folder: str, name: str) -> Path:
    return cache / ref[:12] / folder.replace("/", "_") / name


# --------------------------------------------------------------------------- download
def download_all(fams, cache: Path, ref: str, workers: int) -> list[str]:
    tasks = []  # (label, urls, dest, validator)
    for f in fams:
        for face in expand(f):
            dest = cache_path(cache, ref, f["folder"], face["remote"])
            if is_cached_font(dest):
                continue
            tasks.append((face["remote"], repo_urls(ref, f"{f['folder']}/{face['remote']}"),
                          dest, is_font_blob))
        dest = cache_path(cache, ref, f["folder"], f["license_src"])
        if dest.is_file() and dest.stat().st_size > 500:
            continue
        tasks.append((f"{f['slug']} {f['license_src']}",
                      repo_urls(ref, f"{f['folder']}/{f['license_src']}"), dest, is_license_blob))
    if not tasks:
        log("download: everything already cached")
        return []
    log(f"download: {len(tasks)} files -> {cache}")
    failures = []
    with cf.ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(fetch, urls, dest, val): (label, dest) for label, urls, dest, val in tasks}
        for fut in cf.as_completed(futs):
            label, dest = futs[fut]
            try:
                url = fut.result()
                host = urllib.parse.urlsplit(url).netloc
                log(f"  ok    {label:42s} {mb(dest.stat().st_size)}  via {host}")
            except Exception as exc:  # noqa: BLE001
                failures.append(f"{label}: {exc}")
                log(f"  FAIL  {label}: {exc}")
    return failures


# --------------------------------------------------------------------------- convert
def _convert_one(job):
    src, dst = job
    from fontTools.ttLib import woff2  # imported in the worker process

    t0 = time.time()
    tmp = dst.with_name(dst.name + ".part")
    woff2.compress(str(src), str(tmp))
    os.replace(tmp, dst)
    return dst.name, Path(src).stat().st_size, dst.stat().st_size, time.time() - t0


def convert_all(fams, cache: Path, ref: str, workers: int, force: bool) -> list[str]:
    FILES_DIR.mkdir(parents=True, exist_ok=True)
    jobs, failures = [], []
    for f in fams:
        for face in expand(f):
            src = cache_path(cache, ref, f["folder"], face["remote"])
            dst = FILES_DIR / face["out"]
            if not src.exists():
                failures.append(f"{face['remote']}: source TTF missing (download failed?)")
                continue
            if dst.exists() and not force and dst.stat().st_mtime >= src.stat().st_mtime:
                continue
            jobs.append((src, dst))
    if not jobs:
        log("convert: all WOFF2 files up to date")
        return failures
    # biggest first so the long CJK jobs start early
    jobs.sort(key=lambda j: j[0].stat().st_size, reverse=True)
    log(f"convert: {len(jobs)} fonts -> WOFF2 ({workers} workers)")
    with cf.ProcessPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(_convert_one, j): j for j in jobs}
        for fut in cf.as_completed(futs):
            src, dst = futs[fut]
            try:
                name, a, b, secs = fut.result()
                log(f"  ok    {name:42s} {mb(a)} -> {mb(b)}  ({secs:5.1f}s)")
            except Exception as exc:  # noqa: BLE001
                failures.append(f"{dst.name}: {exc!r}")
                log(f"  FAIL  {dst.name}: {exc!r}")
    return failures


# --------------------------------------------------------------------------- licences
def copy_licenses(fams, cache: Path, ref: str) -> list[str]:
    LIC_DIR.mkdir(parents=True, exist_ok=True)
    failures = []
    for f in fams:
        src = cache_path(cache, ref, f["folder"], f["license_src"])
        if not src.exists():
            failures.append(f"{f['family']}: licence {f['license_src']} missing")
            continue
        (LIC_DIR / license_out_name(f)).write_bytes(src.read_bytes())
    log(f"licenses: {len(fams) - len(failures)} copied -> {LIC_DIR}")
    return failures


def prune_unlisted():
    keep_files = {face["out"] for f in FAMILIES for face in expand(f)}
    keep_lic = {license_out_name(f) for f in FAMILIES}
    for folder, keep in ((FILES_DIR, keep_files), (LIC_DIR, keep_lic)):
        if not folder.is_dir():
            continue
        for p in folder.iterdir():
            if p.is_file() and p.name not in keep:
                log(f"prune: removing {p.relative_to(ROOT)}")
                p.unlink()


# --------------------------------------------------------------------------- font inspection
def _axes(font):
    if "fvar" not in font:
        return None
    return {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes}


def _num(v):
    return int(v) if float(v).is_integer() else float(v)


def inspect_font(job):
    """Worker: load a WOFF2 (and its source TTF if present) and collect facts."""
    path, src = job
    from fontTools.ttLib import TTFont

    res = {"path": str(path), "error": None}
    try:
        font = TTFont(str(path), lazy=True)
        res["flavor"] = font.flavor
        res["glyphs"] = font["maxp"].numGlyphs
        res["weightClass"] = font["OS/2"].usWeightClass if "OS/2" in font else None
        res["italicBit"] = bool(font["OS/2"].fsSelection & 1) if "OS/2" in font else None
        res["axes"] = _axes(font)
        cmap = font.getBestCmap() or {}
        res["cmap_size"] = len(cmap)
        if "glyf" in font:
            font["glyf"]  # forces the WOFF2 glyf/loca reconstruction => integrity check
        res["missing"] = {k: [c for c in chars if ord(c) not in cmap] for k, chars in TESTS.items()}
        if src and Path(src).exists():
            s = TTFont(str(src), lazy=True)
            res["src_glyphs"] = s["maxp"].numGlyphs
            res["src_axes"] = _axes(s)
    except Exception as exc:  # noqa: BLE001
        res["error"] = repr(exc)
    return res


def inspect_all(fams, cache: Path | None, ref: str, workers: int):
    jobs = []
    for f in fams:
        for face in expand(f):
            p = FILES_DIR / face["out"]
            if not p.exists():
                continue
            src = cache_path(cache, ref, f["folder"], face["remote"]) if cache else None
            jobs.append((p, src))
    results = {}
    with cf.ProcessPoolExecutor(max_workers=workers) as ex:
        for res in ex.map(inspect_font, jobs):
            results[Path(res["path"]).name] = res
    return results


# --------------------------------------------------------------------------- css / json
def build_entries(fams, info):
    """Merge declarations with facts read from the produced WOFF2 files."""
    entries, warnings = [], []
    for f in fams:
        faces = []
        for face in expand(f):
            r = info.get(face["out"])
            if r is None or r.get("error"):
                warnings.append(f"{f['family']}: {face['out']} unusable ({r and r.get('error') or 'missing'})")
                continue
            face = dict(face)
            axes = r.get("axes") or {}
            if face["weight"] is None:  # variable
                if "wght" not in axes:
                    warnings.append(f"{f['family']}: {face['out']} has no wght axis")
                    continue
                face["range"] = (_num(axes["wght"][0]), _num(axes["wght"][2]))
            elif r.get("weightClass") not in (None, face["weight"]):
                warnings.append(f"note: {face['out']} OS/2 weight {r['weightClass']} != declared "
                                f"{face['weight']} (declared value is used)")
            faces.append(face)
        if not faces:
            # one line per omitted family instead of one per missing file
            warnings = [w for w in warnings if not w.startswith(f"{f['family']}: ")]
            warnings.append(f"{f['family']}: no usable files - family omitted from css/json")
            continue
        entries.append(dict(f=f, faces=faces))
    return entries, warnings


def write_css(entries, ref: str):
    out = [
        "/*",
        " * Offline font pack for POV Intro Maker - GENERATED by scripts/build-fonts.py, do not edit by hand.",
        f" * Source: https://github.com/google/fonts @ {ref}",
        " * All files are lossless WOFF2 conversions (no subsetting, variable axes kept).",
        " * Licences: see licenses/ (SIL OFL 1.1; Syncopate is Apache-2.0).",
        " * font-display is `block`: before drawing on a canvas call",
        " *   await document.fonts.load('700 48px \"Family Name\"', text)  /  document.fonts.ready",
        " */",
        "",
    ]
    for e in entries:
        f = e["f"]
        out.append(f"/* ---- {f['family']}  [{f['group']}] ---- */")
        for face in e["faces"]:
            weight = f"{face['range'][0]} {face['range'][1]}" if face["weight"] is None else str(face["weight"])
            out += [
                "@font-face {",
                f'  font-family: "{f["family"]}";',
                f"  font-style: {'italic' if face['italic'] else 'normal'};",
                f"  font-weight: {weight};",
                "  font-display: block;",
                f'  src: url("files/{face["out"]}") format("woff2");',
                "}",
            ]
        out.append("")
    CSS_PATH.write_text("\n".join(out), encoding="utf-8", newline="\n")


def collapse_number_arrays(text: str) -> str:
    pat = re.compile(r"\[\s*((?:-?\d+(?:\.\d+)?\s*,\s*)*-?\d+(?:\.\d+)?)\s*\]")
    return pat.sub(lambda m: "[" + re.sub(r"\s*,\s*", ", ", m.group(1).strip()) + "]", text)


def write_manifest(entries):
    families = []
    for e in entries:
        f, faces = e["f"], e["faces"]
        item = {"family": f["family"], "label": f["label"], "group": f["group"]}
        variable = [x for x in faces if x["weight"] is None]
        if variable:
            lo = min(x["range"][0] for x in variable)
            hi = max(x["range"][1] for x in variable)
            item["variable"] = [lo, hi]
        else:
            item["weights"] = sorted({x["weight"] for x in faces if not x["italic"]})
        item["italic"] = any(x["italic"] for x in faces)
        if item["italic"]:
            item["italicWeights"] = sorted({x["weight"] for x in faces if x["italic"]})
        item["license"] = f["license_id"]
        item["licenseFile"] = f"licenses/{license_out_name(f)}"
        item["files"] = [f"files/{x['out']}" for x in faces]
        item["sample"] = SAMPLES[f["group"]]
        families.append(item)
    text = json.dumps({"families": families}, ensure_ascii=False, indent=2)
    JSON_PATH.write_text(collapse_number_arrays(text) + "\n", encoding="utf-8", newline="\n")


# --------------------------------------------------------------------------- verification report
def cell(results, key):
    """Summarise one test over all files of a family: 'ok', '-', or 'k/N' missing chars."""
    chars = TESTS[key]
    worst = max(len(r["missing"][key]) for r in results)
    if worst == 0:
        return "ok"
    if worst == len(chars):
        return "-"
    return f"{len(chars) - worst}/{len(chars)}"


INFO_TESTS = {
    "jp": ["cn_station", "cn_credits", "arrow", "middot", "katakana_dot"],
    "cn": ["jp_title", "jp_credits", "arrow", "middot", "katakana_dot"],
    "latin": ["arrow", "middot", "katakana_dot"],
}


def print_missing_details(fams, info):
    """--details: which characters of the *informational* tests each family lacks."""
    log("")
    log("informational detail - characters NOT covered (union over a family's files):")
    for f in fams:
        rs = [info[face["out"]] for face in expand(f) if face["out"] in info and not info[face["out"]].get("error")]
        if not rs:
            continue
        parts = []
        for key in INFO_TESTS[kind_of(f["group"])]:
            miss = "".join(sorted({c for r in rs for c in r["missing"][key]}))
            if miss:
                parts.append(f"{key}={miss}")
        log(f"  {f['family']:26s}" + ("  ".join(parts) if parts else "(nothing missing)"))


def verify(fams, info, details=False) -> list[str]:
    cols = ["jp_title", "jp_credits", "cn_station", "cn_credits", "digits", "hyphen", "gt",
            "arrow", "middot", "katakana_dot"]
    head = {"jp_title": "JPtitle", "jp_credits": "JPcred", "cn_station": "CNstn", "cn_credits": "CNcred",
            "digits": "0-9", "hyphen": "-", "gt": ">", "arrow": "->arrow", "middot": "mid.", "katakana_dot": "kana."}
    problems, lacks_arrow = [], []
    log("")
    log("verification (ok = all chars present, - = none, k/N = k of N chars present;"
        "  JP* needed by jp groups, CN* by cn group)")
    log(f"{'family':26s}{'group':11s}{'files':>6s}{'glyphs':>8s}  " + " ".join(f"{head[c]:>7s}" for c in cols))
    for f in fams:
        rs = [info[face["out"]] for face in expand(f) if face["out"] in info]
        if not rs:
            problems.append(f"{f['family']}: no files to verify")
            continue
        bad = [r for r in rs if r.get("error")]
        if bad:
            for r in bad:
                problems.append(f"{f['family']}: cannot load {Path(r['path']).name}: {r['error']}")
            continue
        good = rs
        for r in good:
            name = Path(r["path"]).name
            if r.get("flavor") != "woff2":
                problems.append(f"{f['family']}: {name} is not WOFF2 (flavor={r.get('flavor')})")
            if "src_glyphs" in r and r["src_glyphs"] != r["glyphs"]:
                problems.append(f"{f['family']}: {name} glyph count {r['glyphs']} != source {r['src_glyphs']}")
            if "src_axes" in r and r["src_axes"] != r["axes"]:
                problems.append(f"{f['family']}: {name} variation axes differ from source")
        for key in REQUIRED[kind_of(f["group"])]:
            for r in good:
                miss = r["missing"][key]
                if miss:
                    problems.append(f"{f['family']}: {Path(r['path']).name} lacks {key}: {''.join(miss)!r}")
        if any(r["missing"]["arrow"] for r in good):
            lacks_arrow.append(f["family"])
        log(f"{f['family']:26s}{f['group']:11s}{len(good):6d}{good[0]['glyphs']:8d}  "
            + " ".join(f"{cell(good, c):>7s}" for c in cols))
    log("")
    log("families WITHOUT the arrow glyph (U+2192):")
    log("  " + (", ".join(lacks_arrow) if lacks_arrow else "(none)"))
    if details:
        print_missing_details(fams, info)
    if problems:
        log("")
        log(f"PROBLEMS ({len(problems)}):")
        for p in sorted(set(problems)):
            log("  - " + p)
    else:
        log("")
        log("all required coverage / integrity checks passed")
    return problems


# --------------------------------------------------------------------------- size report
def size_report(fams):
    total = sum(p.stat().st_size for p in FONT_DIR.rglob("*") if p.is_file())
    log("")
    log(f"size of {FONT_DIR.relative_to(ROOT)}: {total / 1024 / 1024:.2f} MB ({total / 1e6:.2f} MB decimal)")
    by_group = {}
    for f in fams:
        sz = sum((FILES_DIR / face["out"]).stat().st_size for face in expand(f)
                 if (FILES_DIR / face["out"]).exists())
        by_group.setdefault(f["group"], []).append((f["family"], sz))
    for g in GROUP_ORDER:
        rows = by_group.get(g, [])
        log(f"  {g:11s}{sum(s for _, s in rows) / 1024 / 1024:8.2f} MB   ({len(rows)} families)")
        for name, sz in rows:
            log(f"      {name:28s}{sz / 1024 / 1024:8.2f} MB")
    return total


# --------------------------------------------------------------------------- main
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Build the offline font pack (WOFF2 + fonts.css + fonts.json).")
    ap.add_argument("--only", help='comma separated family names to (re)download/convert, e.g. "Oswald,Noto Sans JP"')
    ap.add_argument("--ref", default=DEFAULT_REF, help="google/fonts git ref (commit SHA or branch)")
    ap.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE, help="download cache (default: %%TEMP%%/font-pack-cache)")
    ap.add_argument("--download-workers", type=int, default=8)
    ap.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 2) - 1)),
                    help="parallel WOFF2 conversions (each CJK job needs roughly 0.5-1 GB RAM)")
    ap.add_argument("--force", action="store_true", help="re-convert even if the WOFF2 is newer than the TTF")
    ap.add_argument("--prune", action="store_true", help="delete files in files/ and licenses/ that are not part of FAMILIES")
    ap.add_argument("--verify-only", action="store_true", help="skip download/convert, just regenerate css/json and verify")
    ap.add_argument("--no-verify", action="store_true")
    ap.add_argument("--details", action="store_true", help="in the verification, also list which characters each family lacks")
    ap.add_argument("--list", action="store_true", help="print the plan and exit")
    args = ap.parse_args(argv)

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    fams = FAMILIES
    if args.only:
        wanted = {w.strip().lower() for w in args.only.split(",") if w.strip()}
        fams = [f for f in FAMILIES if f["family"].lower() in wanted]
        unknown = wanted - {f["family"].lower() for f in fams}
        if unknown:
            log("unknown family name(s): " + ", ".join(sorted(unknown)))
            return 2

    if args.list:
        for f in FAMILIES:
            log(f"{f['group']:11s} {f['family']:26s} {f['folder']:34s} "
                + ", ".join(face["out"] for face in expand(f)))
        log(f"{len(FAMILIES)} families, {sum(len(expand(f)) for f in FAMILIES)} files")
        return 0

    failures: list[str] = []
    cache = args.cache_dir
    if not args.verify_only:
        failures += download_all(fams, cache, args.ref, args.download_workers)
        failures += convert_all(fams, cache, args.ref, args.workers, args.force)
        failures += copy_licenses(fams, cache, args.ref)
        if args.prune:
            prune_unlisted()

    info = inspect_all(FAMILIES, cache if cache.exists() else None, args.ref, args.workers)
    entries, warnings = build_entries(FAMILIES, info)
    for w in warnings:
        log("warning: " + w)
    write_css(entries, args.ref)
    write_manifest(entries)
    log(f"wrote {CSS_PATH.relative_to(ROOT)} ({sum(len(e['faces']) for e in entries)} @font-face rules) "
        f"and {JSON_PATH.relative_to(ROOT)} ({len(entries)} families)")

    problems: list[str] = []
    if not args.no_verify:
        problems = verify(FAMILIES, info, args.details)
    size_report(FAMILIES)

    if failures:
        log("")
        log(f"FAILED STEPS ({len(failures)}):")
        for x in failures:
            log("  - " + x)
    return 1 if (failures or problems) else 0


if __name__ == "__main__":
    sys.exit(main())
