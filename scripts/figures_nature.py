# -*- coding: utf-8 -*-
"""
figures_nature.py — 用 matplotlib 按 Nature 终稿规格重绘《算法说明》的 Figure 1–4。
数据来源：verify-results.json（由 verify-delay.js 实跑导出，种子 20261221）。
输出：docs/figures/*.png（GitHub 可显示）+ *.pdf + *.svg（矢量投稿版）。
规范参考：nature-figure-production/assets/nature_style.py（180 mm 双栏、7/6.5 pt 字号、
          perceptually-uniform 配色、禁用 jet/rainbow、save_all 关闭 tight bbox）。
"""
import json, os, sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

HERE = Path(__file__).resolve().parent
WORKSPACE = HERE.parent
DATA = json.loads((WORKSPACE / "tests" / "results" / "verify-results.json").read_text(encoding="utf-8"))
OUT = WORKSPACE / "docs" / "figures"
OUT.mkdir(parents=True, exist_ok=True)

# ---- Nature 规格 ----
MM = 1 / 25.4
DOUBLE = 180 * MM
SINGLE = 88 * MM
plt.rcParams.update({
    "font.family": "sans-serif",
    "font.sans-serif": ["Microsoft YaHei", "SimHei", "Arial", "Helvetica", "DejaVu Sans"],
    "mathtext.fontset": "dejavusans",
    "font.size": 7.0, "axes.titlesize": 7.0, "axes.labelsize": 7.0,
    "xtick.labelsize": 6.5, "ytick.labelsize": 6.5, "legend.fontsize": 6.5,
    "axes.linewidth": 0.6, "xtick.major.width": 0.6, "ytick.major.width": 0.6,
    "xtick.direction": "out", "ytick.direction": "out",
    "pdf.fonttype": 42, "svg.fonttype": "none", "figure.dpi": 300,
    "savefig.dpi": 300,
})

BLUE = "#1f5fa8"      # 主色：数据
RED = "#b23a2b"       # 强调：理论边界
GREY = "#8c8c8c"      # 次要：参考
GREEN = "#009988"     # 达标


def clean(ax, grid_axis="y"):
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.grid(axis=grid_axis, linestyle="--", linewidth=0.4, alpha=0.35, zorder=0)
    ax.set_axisbelow(True)


def save(fig, base):
    for ext in ("png", "pdf", "svg"):
        fig.savefig(OUT / f"{base}.{ext}", bbox_inches="tight", pad_inches=0.04)
    plt.close(fig)


# ---- Figure 1: T/T0 收敛 ----
def fig1():
    runs = DATA["ratioRuns"]
    x = [r["rep"] for r in runs]
    y = [r["ratio"] for r in runs]
    fig, ax = plt.subplots(figsize=(DOUBLE, 62 * MM))
    ax.axhline(7 / 6, color=RED, lw=1.0, ls="--", zorder=2, label=r"理论值 $7/6$")
    ax.plot(x, y, "-o", color=BLUE, ms=3.5, lw=1.2, zorder=3, label="实跑观测")
    ax.set_xlabel("独立重复编号 $R$")
    ax.set_ylabel(r"总时长比 $T/T_0$")
    ax.set_xticks(x)
    ax.set_ylim(1.163, 1.170)
    ax.legend(frameon=False, loc="lower right")
    clean(ax)
    fig.suptitle(r"a  7/6 缩放定理的数值收敛（$\kappa=T_0/(6\sum d_j)$）",
                 x=0.02, ha="left", fontsize=7.0, fontweight="bold")
    fig.tight_layout(rect=[0, 0, 1, 0.92])
    save(fig, "fig1_ratio_7_6")


# ---- Figure 2: 角色耗时梯度 ----
def fig2():
    rows = sorted(DATA["roleGradient"], key=lambda r: r["expectedMs"])
    names = [r["name"] for r in rows]
    vals = [r["expectedMs"] for r in rows]
    mults = [r["mult"] for r in rows]
    fig, ax = plt.subplots(figsize=(DOUBLE, 68 * MM))
    colors = [GREEN if v == min(vals) else (RED if v == max(vals) else BLUE) for v in vals]
    bars = ax.bar(range(len(names)), vals, color=colors, width=0.62,
                  edgecolor="white", linewidth=0.3, zorder=3)
    for i, (b, v, m) in enumerate(zip(bars, vals, mults)):
        ax.text(b.get_x() + b.get_width() / 2, v + 8, f"{v:.1f}",
                ha="center", va="bottom", fontsize=6.0)
        ax.text(b.get_x() + b.get_width() / 2, 25, f"m={m:.3f}",
                ha="center", va="bottom", fontsize=5.5, color="white")
    ax.set_xticks(range(len(names)))
    ax.set_xticklabels(names, rotation=20, ha="right")
    ax.set_ylabel(r"期望耗时 $\mathbb{E}[d]$（ms）")
    ax.set_ylim(0, max(vals) * 1.18)
    clean(ax)
    fig.suptitle(r"b  角色时间倍率与事件耗时梯度（20,000 次抽样）",
                 x=0.02, ha="left", fontsize=7.0, fontweight="bold")
    fig.tight_layout(rect=[0, 0, 1, 0.92])
    save(fig, "fig2_role_gradient")


# ---- Figure 3: 心跳一致性（对数轴） ----
def fig3():
    hb = DATA["heartbeat"]
    labels = ["相邻心跳\n最大间隔", "节拍上限\n(10 s)", "看门狗阈值\n(60 s)"]
    vals = [hb["maxGapS"], 10.0, 60.0]
    colors = [GREEN, GREY, RED]
    fig, ax = plt.subplots(figsize=(DOUBLE, 56 * MM))
    y = np.arange(len(labels))
    ax.barh(y, vals, color=colors, height=0.5, edgecolor="white", linewidth=0.3, zorder=3)
    for i, v in enumerate(vals):
        ax.text(v * 1.15, i, f"{v:g} s", va="center", fontsize=6.5, color=colors[i])
    ax.set_yticks(y); ax.set_yticklabels(labels)
    ax.set_xscale("log"); ax.set_xlim(0.01, 300)
    ax.set_xlabel("时间间隔（s，对数刻度）")
    clean(ax, grid_axis="x")
    fig.suptitle("c  心跳一致性：延宕注入不触发看门狗",
                 x=0.02, ha="left", fontsize=7.0, fontweight="bold")
    fig.tight_layout(rect=[0, 0, 1, 0.90])
    save(fig, "fig3_heartbeat_watchdog")


# ---- Figure 4: 实时运行不变量 ----
def fig4():
    rows = DATA["invariant"]
    names = [r["role"] for r in rows]
    vals = [r["ratio"] for r in rows]
    fig, ax = plt.subplots(figsize=(DOUBLE, 64 * MM))
    ax.axhline(7 / 6, color=RED, lw=1.0, ls="--", zorder=2, label=r"上限 $7/6$")
    x = np.arange(len(names))
    bars = ax.bar(x, vals, color=BLUE, width=0.5, edgecolor="white", linewidth=0.3, zorder=3)
    for b, v in zip(bars, vals):
        ax.text(b.get_x() + b.get_width() / 2, v + 0.0007, f"{v:.4f}",
                ha="center", va="bottom", fontsize=6.0)
    ax.set_xticks(x); ax.set_xticklabels(names)
    ax.set_ylabel(r"总时长比 $T/A$")
    ax.set_ylim(1.0, 7 / 6 + 0.008)
    ax.legend(frameon=False, loc="lower right")
    clean(ax)
    fig.suptitle(r"d  实时运行不变量 $S\leq A/6$ 的数值验证（55 次调用）",
                 x=0.02, ha="left", fontsize=7.0, fontweight="bold")
    fig.tight_layout(rect=[0, 0, 1, 0.92])
    save(fig, "fig4_runtime_invariant")


if __name__ == "__main__":
    fig1(); fig2(); fig3(); fig4()
    print("已按 Nature 规格输出 Figure 1–4 到", OUT)
    for p in sorted(OUT.glob("fig*")):
        print(f"  {p.name:36s} {p.stat().st_size / 1024:8.1f} KB")
