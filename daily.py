import subprocess
import sys
from pathlib import Path

import pandas as pd
import matplotlib.pyplot as plt

import chart_style as cs

HERE = Path(__file__).parent

# Refresh usage.csv from the database before plotting.
# token_tracker.py swallows errors and exits 0, so check its output instead of the exit code.
result = subprocess.run(
    [sys.executable, str(HERE / "token_tracker.py"), "--export-csv", str(HERE / "usage.csv")],
    capture_output=True, text=True,
)
if "Exported to" not in result.stdout:
    sys.exit(f"CSV export failed: {result.stderr.strip() or result.stdout.strip()}")

df = pd.read_csv(HERE / "usage.csv", parse_dates=["timestamp"])
df["day"] = df["timestamp"].dt.date

# Column, legend label, colour; drawn bottom to top.
TYPES = [
    ("cache_read_input_tokens", "Cache read", cs.BLUE),
    ("cache_creation_input_tokens", "Cache write", cs.TEAL),
    ("input_tokens", "Input", cs.SAND),
    ("output_tokens", "Output", cs.ORANGE),
]
cols = [c for c, _, _ in TYPES]

daily = cs.calendar_days(df.groupby("day")[cols].sum()).fillna(0) / 1e6  # million tokens
first, last = daily.index.min(), daily.index.max()
total = daily.to_numpy().sum()
mean = daily.sum(axis=1).mean()

fig, ax = cs.new_figure()
bottom = pd.Series(0.0, index=daily.index)
for col, label, color in TYPES:
    share = daily[col].sum() / total * 100
    ax.bar(daily.index, daily[col], bottom=bottom, width=0.7, color=color,
           label=f"{label} ({share:.1f}%)", zorder=3)
    bottom += daily[col]
ax.axhline(mean, color=cs.GREY, linestyle=":", linewidth=1.6, zorder=2,
           label=f"Mean {mean:,.1f} M tokens/day")

ax.set_ylim(0, bottom.max() * 1.3)  # room for the legend
ax.yaxis.set_major_formatter(plt.FuncFormatter(lambda v, _: f"{v:,.0f}"))
cs.style_axes(ax, daily.index, "Tokens (millions per day)")
cs.add_text(
    fig,
    "Daily token use of my Claude Code use",
    f"{total:,.0f} million tokens across {len(df):,} model calls "
    f"({df['session_id'].nunique()} sessions), {first:%b %-d} – {last:%b %-d, %Y}.\n"
    "Stacked by token type; dotted line: mean per calendar day (days without use count as 0). Days in UTC.",
    cs.SOURCE_LOGS,
)
cs.save(fig, "daily_tokens.png")
plt.show()
