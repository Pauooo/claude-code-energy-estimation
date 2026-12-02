"""Shared look for the charts in plots/; saves them in charts/ at the project root."""
from pathlib import Path

import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import pandas as pd

BG = "#FCFBF8"
GREY = "#555555"
BLUE = "#4C78A8"
TEAL = "#72B7B2"
ORANGE = "#E8622C"
SAND = "#E4B363"

SOURCE_LOGS = "Claude Code session logs"


def new_figure():
    plt.rcParams.update({"font.family": "sans-serif", "font.size": 11})
    fig, ax = plt.subplots(figsize=(14, 8), facecolor=BG)
    ax.set_facecolor(BG)
    return fig, ax


def calendar_days(df):
    """Reindex a day-indexed frame to every calendar day (missing days -> NaN)."""
    df.index = pd.to_datetime(df.index)
    return df.reindex(pd.date_range(df.index.min(), df.index.max(), freq="D"))


def style_axes(ax, days, ylabel):
    """Grid, spines, one x label per day."""
    ax.set_ylabel(ylabel, fontsize=13)
    ax.set_xlim(days.min() - pd.Timedelta(days=0.6), days.max() + pd.Timedelta(days=0.6))
    ax.xaxis.set_major_locator(mdates.DayLocator())
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %-d"))
    plt.setp(ax.get_xticklabels(), rotation=45, ha="right")
    ax.grid(axis="y", color="#DDDDDD", linewidth=0.8, zorder=0)
    ax.set_axisbelow(True)
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color("#AAAAAA")
    ax.tick_params(colors=GREY, labelsize=11)
    ax.legend(loc="upper right", frameon=False, fontsize=11)


def add_text(fig, title, subtitle, source):
    fig.text(0.01, 0.97, title, fontsize=20, va="top")
    fig.text(0.01, 0.915, subtitle, fontsize=12, color="#333333", va="top")
    fig.text(0.99, 0.01, f"Source: {source}", fontsize=9, color="#777777", ha="right")


ROOT = Path(__file__).resolve().parent.parent  # project root
CHARTS_DIR = ROOT / "charts"


def save(fig, name):
    """Save the figure as charts/<name>, creating the folder if needed."""
    fig.subplots_adjust(left=0.07, right=0.98, top=0.83, bottom=0.12)
    CHARTS_DIR.mkdir(exist_ok=True)
    fig.savefig(CHARTS_DIR / name, dpi=120, facecolor=BG)
