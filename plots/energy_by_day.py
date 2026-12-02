"""
Grouped bar chart of daily electricity use: one bar per method per day.
Reads a CSV made by emissions.py.

  python3 emissions.py --by day --csv out.csv
  python3 -m plots.energy_by_day             # reads out.csv, saves charts/energy_by_day.png
  python3 -m plots.energy_by_day other.csv
"""
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd

from plots import style

# Which rows of the CSV to draw, in order, with label and colour.
METHODS = {
    "couch": ("Couch (blog)", style.BLUE),
    "claudecarbon": ("ClaudeCarbon", style.TEAL),
    "watershed-hyperscaler": ("Watershed (hyperscaler)", style.ORANGE),
}


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else style.ROOT / "out.csv"
    df = pd.read_csv(src)
    if "day" not in df.columns:
        sys.exit(f"{src} has no 'day' column. Create it with: python3 emissions.py --by day --csv {src.name}")
    missing = set(METHODS) - set(df["method"])
    if missing:
        sys.exit(f"{src} has no rows for: {', '.join(sorted(missing))}")

    kwh = style.calendar_days(df.pivot(index="day", columns="method", values="kwh")[list(METHODS)])
    tokens = df[df["method"] == "couch"][["input", "output", "cache_write", "cache_read"]].to_numpy().sum()
    first, last = kwh.index.min(), kwh.index.max()

    fig, ax = style.new_figure()
    width = 0.27
    n = len(METHODS)
    for k, (method, (label, color)) in enumerate(METHODS.items()):
        offset = pd.Timedelta(days=(k - (n - 1) / 2) * width)
        mean = kwh[method].fillna(0).mean()
        ax.bar(kwh.index + offset, kwh[method].fillna(0), width=width, color=color,
               label=f"{label} — mean {mean:.1f} kWh/day", zorder=3)
        ax.axhline(mean, color=color, linestyle=":", linewidth=1.6, zorder=2)

    ax.set_ylim(0, kwh.max().max() * 1.3)  # room for the legend
    style.style_axes(ax, kwh.index, "Electricity use (kWh per day)")
    style.add_text(
        fig,
        "Daily electricity use of my Claude Code use, three estimation methods",
        f"Estimated electricity for {tokens / 1e9:.2f} billion tokens, "
        f"{first:%b %-d} – {last:%b %-d, %Y}. One bar per method per day; "
        "cache reads at 10% of input energy.\n"
        "Dotted lines: mean per calendar day for each method (days without use count as 0).",
        f"{style.SOURCE_LOGS}; Couch (2026), ClaudeCarbon v1.2, Watershed (2026) activity-tier factors",
    )
    style.save(fig, "energy_by_day.png")
    plt.show()


if __name__ == "__main__":
    main()
