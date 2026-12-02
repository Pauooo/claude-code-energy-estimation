"""
Stacked bar chart of tokens per day, by token type.

  python3 -m plots.daily_tokens     # saves charts/daily_tokens.png
"""
import sys

import matplotlib.pyplot as plt
import pandas as pd

from plots import style
from usage_store import UsageStore

# Token type, legend label, colour; drawn bottom to top.
TYPES = [
    ("cache_read", "Cache read", style.BLUE),
    ("cache_write", "Cache write", style.TEAL),
    ("input", "Input", style.SAND),
    ("output", "Output", style.ORANGE),
]


def main():
    with UsageStore.open() as store:
        days = store.token_counts(by="day")
        totals = store.totals()
    if not days:
        sys.exit("The usage store is empty. Run: python3 token_tracker.py --backfill")

    cols = [c for c, _, _ in TYPES]
    per_day = pd.DataFrame(
        {day: {c: sum(t[c] for t in models.values()) for c in cols} for day, models in days.items()}
    ).T
    daily = style.calendar_days(per_day[cols]).fillna(0) / 1e6  # million tokens
    first, last = daily.index.min(), daily.index.max()
    total = daily.to_numpy().sum()
    mean = daily.sum(axis=1).mean()

    fig, ax = style.new_figure()
    bottom = pd.Series(0.0, index=daily.index)
    for col, label, color in TYPES:
        share = daily[col].sum() / total * 100
        ax.bar(daily.index, daily[col], bottom=bottom, width=0.7, color=color,
               label=f"{label} ({share:.1f}%)", zorder=3)
        bottom += daily[col]
    ax.axhline(mean, color=style.GREY, linestyle=":", linewidth=1.6, zorder=2,
               label=f"Mean {mean:,.1f} M tokens/day")

    ax.set_ylim(0, bottom.max() * 1.3)  # room for the legend
    ax.yaxis.set_major_formatter(plt.FuncFormatter(lambda v, _: f"{v:,.0f}"))
    style.style_axes(ax, daily.index, "Tokens (millions per day)")
    style.add_text(
        fig,
        "Daily token use of my Claude Code use",
        f"{total:,.0f} million tokens across {totals['requests']:,} requests "
        f"({totals['sessions']} sessions), {first:%b %-d} – {last:%b %-d, %Y}.\n"
        "Stacked by token type; dotted line: mean per calendar day (days without use count as 0). Days in UTC.",
        style.SOURCE_LOGS,
    )
    style.save(fig, "daily_tokens.png")
    plt.show()


if __name__ == "__main__":
    main()
