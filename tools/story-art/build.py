"""Build the Story Mode art into frontend/public/assets/story/.

    python3 tools/story-art/build.py                 # everything (about 3-4 minutes on 4 cores)
    python3 tools/story-art/build.py --only gods     # gods | heralds | clans | regions | map | ui
    python3 tools/story-art/build.py --sheet DIR     # also write contact sheets (and 96px checks) into DIR

Everything is procedural and seeded (PIL + numpy + scipy; fontTools + brotli for the app's woff2 fonts), so a run
reproduces the same files. The characters are sculpted as height fields and relit (sculpt.py), in the spirit of
tools/armory: inflated masks, normals from heights, clay subsurface, metal reflections, cast shadows, cavity AO.
"""
import argparse, json, os, sys, time
from multiprocessing import Pool
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
OUT = os.environ.get("STORY_OUT", os.path.join(HERE, "..", "..", "frontend", "public", "assets", "story"))
URL = "/assets/story"
Q = 82

GOD_IDS = {"god-kpata": "kpata", "god-irole": "irole", "god-sarkin-yatsu": "sarkin-yatsu", "god-eleri-meta": "eleri-meta", "god-nna-onuogu": "nna-onuogu"}
NAMES = {
    "god-kpata": ("Kpàtá", "the Gecko of Small Lies"),
    "god-irole": ("Ìrọ̀lẹ́", "Lady of the Dusk Tide"),
    "god-sarkin-yatsu": ("Sarkin Yatsu", "King of Fingers"),
    "god-eleri-meta": ("Ẹlẹ́rìí Mẹ́ta", "the Three-Eyed Witness"),
    "god-nna-onuogu": ("Nna Ọnụọgụ", "Father of Numbers"),
    "herald-dimeji": ("Dimeji the Drum Boy", "Herald of Kpàtá"),
    "herald-iya-bisi": ("Iya Bisi of the Stalls", "Herald of Kpàtá"),
    "herald-tamuno": ("Tamuno the Ferryman", "Herald of Ìrọ̀lẹ́"),
    "herald-ebiere": ("Ebiere of the Nets", "Herald of Ìrọ̀lẹ́"),
    "herald-garba": ("Garba the Bellows", "Herald of Sarkin Yatsu"),
    "herald-hauwa": ("Hauwa of the Anvil", "Herald of Sarkin Yatsu"),
    "herald-obinna": ("Obinna the Scribe", "Herald of Ẹlẹ́rìí Mẹ́ta"),
    "herald-adaeze": ("Adaeze of the Scales", "Herald of Ẹlẹ́rìí Mẹ́ta"),
    "herald-twin-counters": ("The Twin Counters", "Heralds of Nna Ọnụọgụ"),
    "herald-ore": ("Ọ̀rẹ́", "the Last Champion"),
    "elder": ("The Elder", "your clan's elder"),
}
REGION_INFO = {
    "market-gate": ("The Market Gate", 1, "god-kpata"), "dusk-creek": ("The Dusk Creek", 2, "god-irole"),
    "forge-hills": ("The Forge Hills", 3, "god-sarkin-yatsu"), "harmattan-court": ("The Harmattan Court", 4, "god-eleri-meta"),
    "hall-of-numbers": ("The Hall of Numbers", 5, "god-nna-onuogu"), "council": ("The Council of the Count", 6, None),
}
LEVEL_OPPONENTS = ["herald-dimeji", "herald-iya-bisi", "god-kpata", "herald-tamuno", "herald-ebiere", "god-irole", "herald-garba", "herald-hauwa",
                   "god-sarkin-yatsu", "herald-obinna", "herald-adaeze", "god-eleri-meta", "herald-twin-counters", "herald-ore", "god-nna-onuogu", "council"]


def save(im, rel, q=Q, lossless=False):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, "WEBP", quality=q, method=6, lossless=lossless)
    return {"src": f"{URL}/{rel}", "width": im.width, "height": im.height}


def dominant(im, k=5, seed=0):
    """K-means over the opaque pixels: the colours that cover the most of the character, biggest first."""
    a = np.asarray(im.convert("RGBA").resize((128, 128 * im.height // im.width), Image.BILINEAR), np.float32) / 255
    px = a[a[..., 3] > 0.8][:, :3]
    if len(px) < k: return []
    rng = np.random.default_rng(seed)
    c = px[rng.choice(len(px), k, replace=False)]
    for _ in range(20):
        lab = np.argmin(((px[:, None] - c[None]) ** 2).sum(-1), 1)
        c = np.stack([px[lab == i].mean(0) if (lab == i).any() else c[i] for i in range(k)])
    counts = np.bincount(lab, minlength=k)
    order = np.argsort(-counts)
    return [{"hex": "#%02x%02x%02x" % tuple(int(v * 255) for v in c[i]), "share": round(float(counts[i] / counts.sum()), 3)} for i in order]


def avatar(im, crop, bg):
    """A 256 circular avatar (like assets/avatars): a soft disc in the character's colours behind a head crop."""
    cx, cy, r = crop
    N = 256
    head = im.crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r))).resize((N, N), Image.LANCZOS)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    d = np.hypot(xx - N / 2, yy - N * 0.42) / (N * 0.7)
    c0, c1 = (np.array([int(bg[0][i:i + 2], 16) for i in (1, 3, 5)], np.float32), np.array([int(bg[1][i:i + 2], 16) for i in (1, 3, 5)], np.float32))
    t = np.clip(d, 0, 1)[..., None]
    disc = (c0 * (1 - t) + c1 * t).astype(np.uint8)
    out = Image.fromarray(np.dstack([disc, np.full((N, N), 255, np.uint8)]), "RGBA")
    out.alpha_composite(head)
    m = Image.new("L", (N * 4, N * 4), 0); ImageDraw.Draw(m).ellipse((0, 0, N * 4 - 1, N * 4 - 1), fill=255)
    out.putalpha(m.resize((N, N), Image.LANCZOS))
    return out


def mixhex(a, b, t):
    ca = np.array([int(a[i:i + 2], 16) for i in (1, 3, 5)]); cb = np.array([int(b[i:i + 2], 16) for i in (1, 3, 5)])
    return "#%02x%02x%02x" % tuple(int(v) for v in ca + (cb - ca) * t)


# ----------------------------------------------------------------------------- jobs (run in worker processes)
def job_god(cid):
    import gods
    from sculpt import fade_bottom
    im, meta = gods.GODS[GOD_IDS[cid]](ss=2)
    im = fade_bottom(im, 0.9, 1.0)
    bg = (mixhex(meta["palette"][0], "#11162e", 0.35), mixhex(meta["palette"][0], "#05071a", 0.8))
    av = avatar(im, meta["avatar"], bg)
    return cid, "god", im, av, meta


def job_herald(cid):
    import heralds
    im, meta = heralds.build(cid, ss=2)
    bg = (mixhex(meta["palette"][0], "#11162e", 0.3), mixhex(meta["palette"][0], "#05071a", 0.8))
    av = avatar(im, meta["avatar"], bg)
    return cid, ("elder" if cid == "elder" else "herald"), im, av, meta


def job_clan(i):
    import banners
    c = banners.CLANS[i]
    return c["id"], banners.banner(c, ss=2), banners.emblem(c, ss=3), c


def job_region(rid):
    import scenes
    return rid, scenes.SCENES[rid]()


def job_map(_):
    import mapart
    return mapart.build()


def job_ui(_):
    import ui
    b, bmeta = ui.bubble()
    return dict(logo=ui.logo(), bubble=(b, bmeta), star=ui.star(), starEmpty=ui.star(True), nodeLocked=ui.node(True), nodeOpen=ui.node(False))


# ----------------------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", nargs="*", default=None)
    ap.add_argument("--sheet", default=None)
    ap.add_argument("--procs", type=int, default=4)
    args = ap.parse_args()
    want = set(args.only or ["gods", "heralds", "clans", "regions", "map", "ui"])
    t0 = time.time()
    mpath = os.path.join(OUT, "manifest.json")
    manifest = json.load(open(mpath)) if os.path.exists(mpath) and args.only else {}
    manifest.update({"version": 1, "generator": "tools/story-art/build.py",
                     "note": "Original art for Story Mode. Gods and their motifs are invented; not deities or signs of any living religion."})
    with Pool(args.procs) as pool:
        tasks = []
        if "gods" in want: tasks += [("char", pool.apply_async(job_god, (c,))) for c in GOD_IDS]
        if "heralds" in want:
            import heralds
            tasks += [("char", pool.apply_async(job_herald, (c,))) for c in heralds.HERALDS]
        if "clans" in want: tasks += [("clan", pool.apply_async(job_clan, (i,))) for i in range(6)]
        if "regions" in want: tasks += [("region", pool.apply_async(job_region, (r,))) for r in REGION_INFO]
        if "map" in want: tasks += [("map", pool.apply_async(job_map, (0,)))]
        if "ui" in want: tasks += [("ui", pool.apply_async(job_ui, (0,)))]
        chars = manifest.get("characters", {}); clans = manifest.get("clans", {}); regions = manifest.get("regions", {})
        sheet = {"char": [], "clan": [], "region": []}
        for kind, t in tasks:
            res = t.get()
            if kind == "char":
                cid, ck, im, av, meta = res
                name, title = NAMES[cid]
                chars[cid] = {"kind": ck, "name": name, "title": title, "god": meta.get("god"),
                              "portrait": save(im, f"portraits/{cid}.webp"), "avatar": save(av, f"portraits/{cid}-avatar.webp"),
                              "palette": meta["palette"], "accent": meta["accent"], "dominant": dominant(im)}
                sheet["char"].append((cid, im, av)); print("built", cid, round(time.time() - t0), flush=True)
            elif kind == "clan":
                cid, ban, emb, c = res
                clans[cid] = {"name": c["name"], "color": c["color"], "light": c["light"], "trim": c["trim"], "emblemMotif": c["emblem"],
                              "banner": save(ban, f"clans/{cid}-banner.webp"), "emblem": save(emb, f"clans/{cid}-emblem.webp"),
                              "dominant": dominant(ban, 4)}
                sheet["clan"].append((cid, ban, emb)); print("built", cid, round(time.time() - t0), flush=True)
            elif kind == "region":
                rid, im = res
                title, chapter, god = REGION_INFO[rid]
                regions[rid] = {"title": title, "chapter": chapter, "god": god, "background": save(im, f"regions/{rid}.webp"),
                                "palette": [d["hex"] for d in dominant(im.convert("RGBA"), 5)]}
                sheet["region"].append((rid, im)); print("built", rid, round(time.time() - t0), flush=True)
            elif kind == "map":
                im, nodes, bands = res
                manifest["map"] = dict(save(im, "journey-map.webp"), regions=bands,
                                       nodes=[{"level": i + 1, "x": x, "y": y, "opponent": LEVEL_OPPONENTS[i],
                                               "region": next(r for r, (lo, hi) in bands.items() if lo <= y <= hi)} for i, (x, y) in enumerate(nodes)],
                                       note="x, y are fractions of the map's width and height (node centres; the art has a stone pad under nodes 1-15 and the council table under 16).")
                sheet["map"] = im; print("built map", round(time.time() - t0), flush=True)
            elif kind == "ui":
                u = res
                manifest["logo"] = save(u["logo"], "logo.webp", q=90)
                b, bmeta = u["bubble"]
                manifest["ui"] = {"bubble": dict(save(b, "ui/bubble.webp", q=90), **bmeta),
                                  "star": save(u["star"], "ui/star.webp", q=90), "starEmpty": save(u["starEmpty"], "ui/star-empty.webp", q=90),
                                  "nodeLocked": save(u["nodeLocked"], "ui/node-locked.webp", q=90), "nodeOpen": save(u["nodeOpen"], "ui/node-open.webp", q=90)}
                sheet["ui"] = u; print("built ui", round(time.time() - t0), flush=True)
    order = list(GOD_IDS) + [c for c in NAMES if c not in GOD_IDS]
    manifest["characters"] = {k: chars[k] for k in order if k in chars}
    manifest["clans"] = {k: clans[k] for k in sorted(clans, key=lambda c: ["clan-indigo", "clan-bronze", "clan-palmwine", "clan-harmattan", "clan-creek", "clan-kola"].index(c))}
    manifest["regions"] = {k: regions[k] for k in REGION_INFO if k in regions}
    json.dump(manifest, open(mpath, "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    total = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs)
    print(f"done in {round(time.time() - t0)}s, {total / 1e6:.2f} MB in {OUT}")
    if args.sheet:
        contact_sheets(sheet, args.sheet)


def contact_sheets(sheet, d):
    """Contact sheets for review: portraits on the app's navy next to the existing clay characters, 96px avatars, and the rest."""
    os.makedirs(d, exist_ok=True)
    ink = (17, 22, 46, 255)
    order = {c: i for i, c in enumerate(list(GOD_IDS) + [c for c in NAMES if c not in GOD_IDS])}
    chars = sorted(sheet["char"], key=lambda c: order[c[0]])
    if chars:
        S = 300; cols = 6
        existing = [os.path.join(HERE, "..", "..", "frontend", "public", "assets", p) for p in ("characters/conductor.webp", "characters/kechi.webp", "avatars/avatar-3.webp")]
        items = [Image.open(p).convert("RGBA") for p in existing if os.path.exists(p)] + [c[1] for c in chars]
        rows = (len(items) + cols - 1) // cols
        im = Image.new("RGBA", (cols * S, rows * S), ink)
        for i, it in enumerate(items):
            t = it.copy(); t.thumbnail((S - 12, S - 12), Image.LANCZOS)
            im.alpha_composite(t, ((i % cols) * S + (S - t.width) // 2, (i // cols) * S + (S - t.height) // 2))
        im.convert("RGB").save(os.path.join(d, "contact-characters.jpg"), quality=88)
        # avatars at 96 px (the size they must read at) beside existing avatars
        ex = [Image.open(os.path.join(HERE, "..", "..", "frontend", "public", "assets", "avatars", f"avatar-{k}.webp")).convert("RGBA") for k in (1, 3, 5)]
        avs = ex + [c[2] for c in chars]
        A = 112
        im = Image.new("RGBA", (9 * A, ((len(avs) + 8) // 9) * A), ink)
        for i, a in enumerate(avs):
            im.alpha_composite(a.resize((96, 96), Image.LANCZOS), ((i % 9) * A + 8, (i // 9) * A + 8))
        im.convert("RGB").save(os.path.join(d, "contact-avatars-96.png"))
    if sheet["clan"] or sheet["region"]:
        im = Image.new("RGBA", (1800, 1500), ink)
        for i, (cid, ban, emb) in enumerate(sorted(sheet["clan"])):
            b = ban.resize((256, 384), Image.LANCZOS); im.alpha_composite(b, (30 + i * 290, 20))
            im.alpha_composite(emb.resize((96, 96), Image.LANCZOS), (110 + i * 290, 410))
        for i, (rid, r) in enumerate(sorted(sheet["region"], key=lambda r: REGION_INFO[r[0]][1])):
            t = r.convert("RGBA").resize((576, 324), Image.LANCZOS); im.alpha_composite(t, (24 + (i % 3) * 590, 530 + (i // 3) * 340))
        if "ui" in sheet:
            u = sheet["ui"]; x = 24
            for k in ("logo", "star", "starEmpty", "nodeLocked", "nodeOpen"):
                t = u[k].copy(); t.thumbnail((260, 220), Image.LANCZOS); im.alpha_composite(t, (x, 1230 + (220 - t.height) // 2)); x += t.width + 30
            b = u["bubble"][0]; im.alpha_composite(b, (x, 1250))
        im.convert("RGB").save(os.path.join(d, "contact-clans-regions-ui.jpg"), quality=86)
    if "map" in sheet:
        sheet["map"].resize((600, 1200), Image.LANCZOS).save(os.path.join(d, "contact-map.jpg"), quality=86)


if __name__ == "__main__":
    main()
