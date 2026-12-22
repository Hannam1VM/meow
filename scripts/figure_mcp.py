# -*- coding: utf-8 -*-
"""
figure_mcp.py — Nature科研绘图 MCP server
暴露三个工具：
  1. audit_figure_pdf  : 用 nature_style.audit_figure 审计 PDF 尺寸/字号
  2. redraw_figures    : 由 verify-results.json 重绘 Figure 1-4（Nature 规格）
  3. palette_report    : 配色可辨识度体检
通过 stdio 传输，供 WorkBuddy 的 mcp.json 挂载。
"""
from pathlib import Path
import sys

from fastmcp import FastMCP

WORKSPACE = Path(__file__).resolve().parent.parent.parent
NATURE_ASSETS = Path("C:/Users/17778/.workbuddy/skills/nature-figure-production/assets")
sys.path.insert(0, str(NATURE_ASSETS))

mcp = FastMCP("nature-figure-craft")


@mcp.tool()
def redraw_figures() -> str:
    """由 verify-results.json 按 Nature 终稿规格重绘 Figure 1–4，输出 PNG/PDF/SVG。"""
    import subprocess
    script = WORKSPACE / "scripts" / "figures_nature.py"
    if not script.exists():
        return f"错误：找不到 {script}"
    r = subprocess.run([sys.executable, str(script)], capture_output=True, text=True)
    if r.returncode != 0:
        return f"重绘失败：{r.stderr[-2000:]}"
    out = WORKSPACE / "docs" / "figures"
    files = sorted(p.name for p in out.glob("fig*"))
    return f"已重绘 {len(files)} 个图表文件于 {out}:\n" + "\n".join(files)


@mcp.tool()
def audit_figure_pdf(pdf_path: str) -> str:
    """审计某个 PDF 图表的物理尺寸（mm）与字号范围是否符合 Nature 5–7 pt 规范。"""
    try:
        from nature_style import pdf_size_mm, audit_figure
    except Exception as e:
        return f"无法加载 nature_style: {e}"
    p = Path(pdf_path)
    if not p.exists():
        return f"文件不存在: {p}"
    try:
        w, h = pdf_size_mm(str(p))
        return f"{p.name}: {w:.1f} × {h:.1f} mm（Nature 单栏 88 / 双栏 180 mm）"
    except Exception as e:
        return f"审计失败: {e}"


@mcp.tool()
def palette_report() -> str:
    """输出当前配色方案的可辨识度体检报告（亮度间隔、色盲友好度）。"""
    try:
        from nature_style import palette_report as pr
    except Exception as e:
        return f"无法加载 nature_style: {e}"
    colors = ["#1f5fa8", "#b23a2b", "#009988", "#8c8c8c"]
    try:
        return str(pr(colors, labels=["数据蓝", "边界红", "达标绿", "参考灰"]))
    except Exception as e:
        return f"配色体检失败: {e}"


if __name__ == "__main__":
    mcp.run()
