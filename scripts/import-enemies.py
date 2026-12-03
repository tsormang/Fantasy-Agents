"""Extract the downloaded enemy packs into aligned runtime strips (requires Pillow).

Original downloads remain in Enemy Packs/; only animation metadata is committed.
Run after import-art.mjs, which clears the runtime art directory.
"""
import json
import math
import re
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PACKS = ROOT / "Enemy Packs"
OUT = ROOT / "web/src/assets/ts"
CELL = 96
ANCHOR = (48, 80)
catalog = []
overview = []


def image(path):
    return Image.open(path).convert("RGBA")


def clip(path, w=None, h=None, row=0, col=0, count=None, vertical=False, pivot=None, fps=10):
    sheet = image(path)
    w, h = w or sheet.height, h or sheet.height
    count = count or (sheet.height // h if vertical else sheet.width // w)
    frames = []
    for n in range(count):
        x, y = (col * w, n * h) if vertical else ((col + n) * w, row * h)
        assert x + w <= sheet.width and y + h <= sheet.height, (path, x, y, w, h)
        frames.append(sheet.crop((x, y, x + w, y + h)))
    return frames, pivot or (w / 2, h - 4), fps


def tagged(path, tag, sheet_path=None, overlay=None):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    tags = {t["name"]: t for t in data["meta"]["frameTags"]}
    if tag not in tags:
        return None
    t = tags[tag]
    entries = data["frames"]
    entries = list(entries.values()) if isinstance(entries, dict) else entries
    selected = entries[t["from"]:t["to"] + 1]
    sheet = image(sheet_path or path.with_suffix(".png"))
    shine = image(overlay) if overlay and overlay.exists() else None
    frames = []
    for f in selected:
        r = f["frame"]
        box = (r["x"], r["y"], r["x"] + r["w"], r["y"] + r["h"])
        assert box[2] <= sheet.width and box[3] <= sheet.height, path
        frame = sheet.crop(box)
        if shine:
            frame.alpha_composite(shine.crop(box))
        frames.append(frame)
    pivot = selected[0].get("pixor", {}).get("pivot")
    if pivot:
        pivot = (pivot["x"], pivot["y"])
    else:
        pivot = (frames[0].width / 2, 47 if frames[0].height == 64 else 28)
    fps = 1000 / (sum(f["duration"] for f in selected) / len(selected))
    return frames, pivot, fps


def add(group, name, idle, run=None, attack=None, death=None, note=""):
    run, attack = run or idle, attack or run or idle
    clips = {"idle": idle, "run": run, "attack": attack}
    if death:
        clips["death"] = death
    # Measure only the body loops, so attack effects do not shrink the creature.
    bounds = []
    for frames, pivot, _ in (idle, run):
        for f in frames:
            b = f.getbbox()
            if b:
                bounds.append((b[0] - pivot[0], b[1] - pivot[1], b[2] - pivot[0], b[3] - pivot[1]))
    assert bounds, (group, name, "empty enemy")
    left, top = min(b[0] for b in bounds), min(b[1] for b in bounds)
    right, bottom = max(b[2] for b in bounds), max(b[3] for b in bounds)
    ratio = min(36 / max(1, right - left), 40 / max(1, bottom - top))
    # Keep the source pivot, horizontally centered and grounded on a common line.
    offset = (-(left + right) / 2, -bottom)
    slug = re.sub(r"[^a-z0-9]+", "_", f"{group}_{name}".lower()).strip("_")
    entry = {"id": f"mob_{slug}", "name": name, "pack": group, "fps": round(run[2], 3), "clips": {}}
    for action, (frames, pivot, fps) in clips.items():
        strip = Image.new("RGBA", (CELL * len(frames), CELL))
        for n, f in enumerate(frames):
            resized = f.resize((max(1, round(f.width * ratio)), max(1, round(f.height * ratio))), Image.Resampling.NEAREST)
            x = ANCHOR[0] + round((-pivot[0] + offset[0]) * ratio)
            y = ANCHOR[1] + round((-pivot[1] + offset[1]) * ratio)
            # Composite through a cell so extended attacks never bleed into their neighbours.
            cell = Image.new("RGBA", (CELL, CELL))
            cell.alpha_composite(resized, (x, y))
            assert cell.getbbox(), (name, action, n, "empty normalized frame")
            strip.alpha_composite(cell, (n * CELL, 0))
        key = f"mob_{slug}_{action}"
        strip.save(OUT / f"{key}.png")
        entry["clips"][action] = {"name": key, "frames": len(frames), "seconds": round(len(frames) / fps, 3)}
        if action == "idle":
            overview.append((group, name, strip.crop((0, 0, CELL, CELL))))
    if note:
        entry["note"] = note
    catalog.append(entry)


def ninja():
    root = PACKS / "Ninja Adventure/Source/Ninja Adventure - Asset Pack/Actor"
    for folder in sorted((root / "Monster").iterdir()):
        png = next(p for p in folder.glob("*.png") if p.name != "Faceset.png")
        run = clip(png, 16, 16, col=3, count=4, vertical=True, pivot=(8, 15), fps=8)
        idle = (run[0][:1], run[1], 8)
        add("Ninja Adventure", folder.name, idle, run, note="Source provides directional movement only; reused for attack motion.")
    for folder in sorted((root / "Boss").iterdir()):
        name = folder.name
        if name.startswith("Dragon"):
            # These dragons are supplied as articulated parts, rather than animation strips.
            frames = []
            for n in range(4):
                f = Image.new("RGBA", (144, 160))
                wing = image(folder / "Wing.png")
                wy = 16 + (0, 3, 6, 3)[n]
                f.alpha_composite(wing.transpose(Image.Transpose.FLIP_LEFT_RIGHT), (9, wy))
                f.alpha_composite(wing, (78, wy))
                for part, xy in [("BodyEnd", (57, 112)), ("Body2", (56, 98)), ("Body2", (56, 80)), ("Body1", (56, 62)), ("Head", (50, 28))]:
                    f.alpha_composite(image(folder / f"{part}.png"), xy)
                frames.append(f)
            add("Ninja Adventure", name, (frames, (72, 152), 6), note="Assembled from supplied articulated parts; wing bob uses those same parts.")
            continue
        idle_file = folder / ("Idle40x40.png" if name == "GiantFrog" else "Idle.png")
        # Most boss frames are square. Exceptions retain their documented rectangular cells.
        fw = 62 if name.startswith("GiantSlime") else 96 if "Samurai" in name else image(idle_file).height
        idle = clip(idle_file, fw)
        move_file = next((folder / f for f in ["Walk.png", "Jump.png"] if (folder / f).exists()), idle_file)
        move_w = 62 if name.startswith("GiantSlime") else 96 if "Samurai" in name else image(move_file).height
        run = clip(move_file, move_w)
        attack_file = next((folder / f for f in ["AttackRight.png", "Attack.png", "Shoot.png"] if (folder / f).exists()), None)
        attack = clip(attack_file) if attack_file else None
        add("Ninja Adventure", name, idle, run, attack, note="Source boss scaled and balanced as a normal enemy.")


def questers():
    root = PACKS / "Tiny Questers/Source/tiny-questers-free-starter-pack"
    for name in ["bat", "slime"]:
        folder = root / f"{name}_free/png/atlas"
        def c(action, width=64):
            return clip(folder / f"{name}_{action}.png", width, pivot=(32, 48), fps=1000 / 150)
        add("Tiny Questers", name, c("idle_down"), c("walk_right"), c("attack_right", 128 if name == "bat" else 64), c("die_down" if name == "bat" else "die_b"))


def nexus():
    root = PACKS / "N3XUS/Source/N3XUS-Starter-FREE-v1.1/monsters"
    for folder in sorted(root.iterdir()):
        path = folder / f"{folder.name}-sheet.json"
        add("N3XUS", folder.name, tagged(path, "idle_right"), tagged(path, "walk_right"), tagged(path, "attack_right"), tagged(path, "death_right"))


def frak():
    root = PACKS / "Frakassets/Source/free_monster_pack_frakassets"
    for folder in sorted(p for p in root.iterdir() if p.is_dir()):
        prefix = folder / f"{folder.name}_32px_top-down"
        def c(tag):
            return tagged(prefix.with_suffix(".json"), tag, Path(f"{prefix}_outline_lit.png"), Path(f"{prefix}_outline_shine.png"))
        add("Frakassets", folder.name, c("Idle_East"), c("Walk_East"), c("Attack_East"))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for importer in [ninja, questers, nexus, frak]:
        importer()
    assert len({e["id"] for e in catalog}) == len(catalog), "Duplicate enemy IDs"
    header = "// Generated by scripts/import-enemies.py. Animation metadata only; images stay git-ignored.\n"
    header += "export interface ImportedEnemy { id: `mob_${string}`; name: string; pack: string; fps: number; clips: Record<string, { name: string; frames: number; seconds: number }>; note?: string }\n"
    (ROOT / "web/src/game/enemy-catalog.ts").write_text(header + "export const ENEMY_CATALOG: ImportedEnemy[] = " + json.dumps(catalog, indent=2) + ";\n", encoding="utf-8")
    (PACKS / "Enemy inventory.json").write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    # A local review sheet: all enemies, grouped by source, with their normalized appearance.
    cols = 8
    sheet = Image.new("RGB", (cols * 144, math.ceil(len(overview) / cols) * 132), "#31434d")
    g = ImageDraw.Draw(sheet)
    for i, (group, name, frame) in enumerate(overview):
        x, y = (i % cols) * 144, (i // cols) * 132
        sheet.paste(frame, (x + 24, y), frame)
        g.text((x + 3, y + 99), name[:23], fill="#ffffff")
        g.text((x + 3, y + 114), group, fill="#a9cbd8")
    sheet.save(PACKS / "Enemy roster.png")
    print(f"Imported {len(catalog)} enemy variants. Roster: Enemy Packs/Enemy roster.png")
