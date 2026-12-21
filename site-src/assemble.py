#!/usr/bin/env python3
"""Assemble site/index.html from site-src/template.html + site-src/figures/*.html.

site/ is the publish surface: only index.html, assets/ and .nojekyll live there. The sources
(template, figure fragments, PLAN.md) stay in site-src/ so they are not deployed.

Each figure fragment gets a <title>/<desc> pair injected as the first children of
its <svg> element (accessibility, per site/PLAN.md), and the template comment
<!--FIG:name--> is replaced by the fragment.

Selected in-app guide screenshots (client/public/guides/screens/, the source of truth)
are copied into site/assets/screenshots/ so the published page never references
../client/. The list below is explicit on purpose: only figures the page actually
shows get published.
"""
import hashlib
import re
import shutil
from pathlib import Path

BUILD = Path(__file__).parent
REPO = BUILD.parent
GUIDE_SCREENS = REPO / "client" / "public" / "guides" / "screens"
SITE_SHOTS = REPO / "site" / "assets" / "screenshots"

# Guide screenshots used by the published walkthrough, in figure order.
GUIDE_ASSETS = [
    "replies-table.webp",   # Study Appointments: open replies
    "replies-family.webp",
    "offer-picker.webp",    # step 2: availability check
    "offer-responded.webp", # step 2: family's choice, unconfirmed
    "calendar-0.webp",      # step 3: booking 2, before the move
    "calendar-1.webp",      # step 3: booking 2, after the move
    "reply.webp",
    "replies-claimed.webp", # step 4: outcome and resolve
    "defer-form.webp",      # alternate case: deferred follow-up
    "deferred.webp",
    "preview.webp",         # training: the reschedule request
    "progress.webp",        # training: supervisor progress view
]


def sync_guide_assets():
    SITE_SHOTS.mkdir(parents=True, exist_ok=True)
    for name in GUIDE_ASSETS:
        src = GUIDE_SCREENS / name
        dst = SITE_SHOTS / name
        if not src.exists():
            raise SystemExit(f"missing guide screenshot: {src}")
        want = hashlib.sha256(src.read_bytes()).hexdigest()
        have = hashlib.sha256(dst.read_bytes()).hexdigest() if dst.exists() else None
        if want != have:
            shutil.copyfile(src, dst)
            print(f"copied guide asset {name}")


sync_guide_assets()

FIGS = {
    "fig1-nested": (
        "The three layers",
        "Three nested rings: society, containing the lab operations layer provided by DRDB, containing the experiment.",
    ),
    "fig1-nested-phone": (
        "The three layers, narrow",
        "Society changes at the top, the DRDB operations layer absorbs it in the middle, and the experiment at the bottom stays the same.",
    ),
    "fig2-age-windows": (
        "Eligibility windows on a shared age axis",
        "Five study age windows plotted from birth to sixty months, with markers for two siblings in one family and a vertical line at today.",
    ),
    "fig2-age-windows-phone": (
        "Eligibility windows on a shared age axis, narrow",
        "Five study age windows from birth to five years, with two siblings in one family moving along the axis over six months.",
    ),
    "fig3-timeline": (
        "DRDB history, March 2020 to November 2026",
        "A timeline in three phases: remote recruitment, return to the lab, and a lab operations platform, with dated milestones.",
    ),
    "fig4-lifecycle": (
        "The path of one family",
        "Registered, eligible, contacted, scheduled, visited, completed, with an auto-released recovery state and a no-more-contact terminal state.",
    ),
    "fig4-lifecycle-phone": (
        "The path of one family, narrow",
        "Registered, eligible, contacted, scheduled, visited and completed from top to bottom, with an auto-released recovery state and a no-more-contact terminal state.",
    ),
    "fig5-er": (
        "The main records and how they relate",
        "Families and children, appointments and conversations, and labs, studies and personnel, joined through the appointment record.",
    ),
    "fig6-architecture": (
        "How DRDB runs",
        "A browser talks to a Node.js API, which writes to MariaDB and reaches Gmail, Google Calendar, and an optional language model.",
    ),
}

template = (BUILD / "template.html").read_text(encoding="utf-8")

for name, (title, desc) in FIGS.items():
    fragment = (BUILD / "figures" / f"{name}.html").read_text(encoding="utf-8").strip()
    n = name
    open_tag_start = fragment.index("<svg ")
    open_tag_end = fragment.index(">", open_tag_start)
    open_tag = fragment[open_tag_start:open_tag_end]
    if 'aria-label="' in open_tag:
        label = open_tag.split('aria-label="')[1].split('"')[0]
        open_tag = open_tag.replace(f'aria-label="{label}"', f'aria-labelledby="{n}-title {n}-desc"')
        title = label.rstrip(".") + "."
    fragment = (
        fragment[:open_tag_start]
        + open_tag
        + f">\n      <title id=\"{n}-title\">{title}</title>\n      <desc id=\"{n}-desc\">{desc}</desc>"
        + fragment[open_tag_end + 1 :]
    )
    comment = f"<!--FIG:{name}-->"
    assert comment in template, comment
    template = template.replace(comment, fragment)

# Every screenshot the page references must exist in the published folder.

refs = set(re.findall(r'assets/screenshots/([A-Za-z0-9._-]+)', template))
missing = [r for r in sorted(refs) if not (SITE_SHOTS / r).exists()]
if missing:
    raise SystemExit(f"published screenshots missing: {missing}")
print(f"all {len(refs)} referenced screenshots present in site/assets/screenshots")

# Check guide assets and in-page navigation before replacing the published page.
invalid = sorted(name for name in refs if not name.endswith(".webp"))
if invalid:
    raise SystemExit(f"screenshots must be WebP: {invalid}")
ids = set(re.findall(r'\sid="([^"]+)"', template))
targets = set(re.findall(r'(?:href="#|popovertarget=")([^"]+)"', template))
if targets - ids:
    raise SystemExit(f"missing page targets: {sorted(targets - ids)}")

out = BUILD.parent / "site" / "index.html"
out.write_text(template, encoding="utf-8")
print(f"wrote {out} ({len(template.splitlines())} lines)")
