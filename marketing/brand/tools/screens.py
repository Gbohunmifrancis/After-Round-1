"""Copies the real game screens used in the promo set into assets/screens/.

    python3 tools/screens.py

The frames come from the launch trailer's recordings (marketing/launch-video/.work/footage: the production web app talking
to the real API, captured at 390×844 CSS px, device scale 3 → 1170×2532). That folder is gitignored, so the picks are
committed here as JPEGs; re-run this only after re-recording the trailer (see marketing/launch-video/README.md).
"""
from pathlib import Path

from PIL import Image

KIT = Path(__file__).resolve().parents[1]
FOOTAGE = KIT.parent / "launch-video/.work/footage"
OUT = KIT / "assets/screens"

PICKS = {
    "home": ("splash", 100),  # Home: Play Now, Create Room, Story Mode card
    "table-win": ("match-fingers", 180),  # the 3D table, TOTAL 5, WIN, Kpàtá's speech bubble
    "choose-number": ("match-target", 72),  # Choose your number on the 3D table, Oracle's Whisper
    "duel": ("duel", 155),  # the slap duel: PERFECT and PAH!
    "journey": ("story", 30),  # the Count of the Gods journey map
    "kpata": ("story", 180),  # Kpàtá, the gecko of small lies
    "shop": ("shop", 160),  # heritage hand skins with needle chips
    "streak": ("streak", 150),  # day 7: Mai Gadi Sule unlocked
    # Play Store screenshots (marketing/play-store)
    "fingers": ("match-fingers", 40),  # Lay your fingers: the Oracle's odds, the finger picker, "You cannot repeat your last value"
    "win": ("match-fingers", 185),  # You called 5! Round is yours (the table, WIN, confetti, Kpàtá's excuse)
    "duel-perfect": ("duel", 158),  # the slap duel: PERFECT, PAH!, LOCKED! Perfect · 100%
    "leaderboard": ("leaderboard", 0),  # the weekly podium and the ranks
    # The overlapping panorama's seam screens
    "players": ("players", 56),  # Who's around: online players, Watch / Challenge
    "clans": ("clans", 84),  # Choose your clan (Palm-Wine)
    "outfits": ("shop", 0),  # Wardrobe: outfits
    "ranks": ("leaderboard", 112),  # the ranks below the podium
    "duel-aim": ("duel", 110),  # Oya, slap am! The needle sweeping toward the green
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (clip, frame) in PICKS.items():
        src = FOOTAGE / clip / f"{frame:05d}.jpg"
        if not src.exists():
            raise SystemExit(f"missing {src}: record the trailer footage first (marketing/launch-video/README.md)")
        im = Image.open(src).convert("RGB")
        im.save(OUT / f"{name}.jpg", quality=86, optimize=True, progressive=True)
        print("screen:", OUT / f"{name}.jpg", im.size)


if __name__ == "__main__":
    main()
