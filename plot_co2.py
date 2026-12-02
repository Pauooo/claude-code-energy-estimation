"""
Grouped bar chart of daily emissions (kgCO2e, location-based): one bar per
method per day. Reads a CSV made by emissions.py.

Couch is left out: it estimates electricity only. ClaudeCarbon covers
operational emissions only; the Watershed bar is stacked into operational,
embodied hardware and amortised training.

  python3 emissions.py --by day --csv out.csv
  python3 plot_co2.py                   # reads out.csv, saves charts/co2_by_day.png
  python3 plot_co2.py other.csv
"""
import sys
from pathlib import Path

import matplotlib.pyplot as plt
import pandas as pd

import chart_style as cs

HERE = Path(__file__).parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "out.csv"

# method -> (label, [(column, part label, colour), ...]) ; parts are stacked bottom to top.
METHODS = {
    "claudecarbon": ("ClaudeCarbon", [
        ("op_loc", "operational", cs.TEAL),
    ]),
    "watershed-hyperscaler": ("Watershed (hyperscaler)", [
        ("op_loc", "operational", cs.ORANGE),
        ("embodied", "embodied hardware", "#F2A07B"),
        ("training", "training", "#F8CDB7"),
    ]),
}

df = pd.read_csv(src)
if "day" not in df.columns:
    sys.exit(f"{src} has no 'day' column. Create it with: python3 emissions.py --by day --csv {src.name}")
missing = set(METHODS) - set(df["method"])
if missing:
    sys.exit(f"{src} has no rows for: {', '.join(sorted(missing))}")

tokens = df[df["method"] == "couch"][["input", "output", "cache_write", "cache_read"]].to_numpy().sum()

fig, ax = cs.new_figure()

width = 0.36
n = len(METHODS)
top = 0
for k, (method, (label, parts)) in enumerate(METHODS.items()):
    rows = df[df["method"] == method].set_index("day")
    data = cs.calendar_days(rows[[c for c, _, _ in parts]].astype(float)).fillna(0)
    offset = pd.Timedelta(days=(k - (n - 1) / 2) * width)
    bottom = pd.Series(0.0, index=data.index)
    for col, part, color in parts:
        name = label if len(parts) == 1 else f"{label}: {part}"
        ax.bar(data.index + offset, data[col], bottom=bottom, width=width, color=color,
               label=f"{name} — mean {data[col].mean():.2f} kg/day", zorder=3)
        bottom += data[col]
    mean_color = parts[0][2]
    ax.axhline(bottom.mean(), color=mean_color, linestyle=":", linewidth=1.6, zorder=2)
    top = max(top, bottom.max())
    days = data.index

first, last = days.min(), days.max()
ax.set_ylim(0, top * 1.35)  # room for the legend
cs.style_axes(ax, days, "Emissions (kgCO2e per day)")
cs.add_text(
    fig,
    "Daily emissions of my Claude Code use, by estimation method",
    f"Estimated location-based emissions for {tokens / 1e9:.2f} billion tokens, "
    f"{first:%b %-d} – {last:%b %-d, %Y}. Cache reads at 10% of input energy.\n"
    "ClaudeCarbon: 384 gCO2e/kWh, operational only. Watershed: 341 gCO2e/kWh plus embodied hardware "
    "and training.\nDotted lines: mean total per calendar day (days without use count as 0). "
    "Couch is not shown: it estimates electricity only.",
    f"{cs.SOURCE_LOGS}; ClaudeCarbon v1.2, Watershed (2026) activity-tier factors",
)
cs.save(fig, "co2_by_day.png")
plt.show()
