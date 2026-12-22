# -*- coding: utf-8 -*-
"""MEOW 像素风图标：电光绿背景 + 一对白色像素猫耳朵。
纯色绿 + 白两色，无其它杂色。用 32x32 网格逐格绘制，放大后边缘清晰。"""
from PIL import Image, ImageDraw
import os, sys

S = 512          # 高清画布
CELL = 16        # 每个逻辑像素 = 16 实际像素（32x32 网格）
N = S // CELL
GREEN = (0, 217, 146, 255)   # #00d992 电光绿
WHITE = (255, 255, 255, 255)
TRANSPARENT = (0, 0, 0, 0)


def in_round(gx, gy, n=N, r=5):
    """格子中心是否落在圆角矩形内（像素阶梯圆角）"""
    x, y = gx + 0.5, gy + 0.5
    nx = min(max(x, r), n - r)
    ny = min(max(y, r), n - r)
    return (x - nx) ** 2 + (y - ny) ** 2 <= r * r


def px(d, gx, gy, color, w=1, h=1):
    x0, y0 = gx * CELL, gy * CELL
    d.rectangle((x0, y0, x0 + CELL * w - 1, y0 + CELL * h - 1), fill=color)


def ear_cells(cx, y0, y1):
    """生成一个像素三角猫耳的格子集合（尖端朝上，阶梯加宽）"""
    cells = []
    for gy in range(y0, y1 + 1):
        half = (gy - y0) // 2 + 1
        for gx in range(cx - half, cx + half + 1):
            cells.append((gx, gy))
    return cells


def main(out_dir):
    img = Image.new('RGBA', (S, S), TRANSPARENT)
    d = ImageDraw.Draw(img)

    # 绿色圆角背景（像素阶梯圆角）
    for gy in range(N):
        for gx in range(N):
            if in_round(gx, gy):
                px(d, gx, gy, GREEN)

    # 一对白色像素猫耳：左耳 cx=8，右耳 cx=23，y=8..19
    ears = ear_cells(8, 8, 19) + ear_cells(23, 8, 19)
    for gx, gy in ears:
        if in_round(gx, gy):
            px(d, gx, gy, WHITE)

    os.makedirs(out_dir, exist_ok=True)
    png = os.path.join(out_dir, 'app.png')
    ico = os.path.join(out_dir, 'app.ico')
    img.save(png, 'PNG')

    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    img.save(ico, 'ICO', sizes=sizes)
    print('PNG:', png)
    print('ICO:', ico)
    print('sizes:', sizes)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    main(out)
