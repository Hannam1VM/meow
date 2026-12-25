# -*- coding: utf-8 -*-
"""
学习通字体反混淆解密器（独立子进程）。
stdin : 一行 JSON  {"font_base64": "...."}
stdout: 一行 JSON  {"ok": true, "map": {"乱码字":"真实字", ...}}
原理：加密字体是思源黑体子集，字形轮廓=真实汉字，仅码位被替换。用该字体把
每个乱码字符渲染成 40x40 位图，与预置的思源黑体全部汉字位图做汉明距离，
最近邻即真实汉字。每套字体映射随机，故按当前页面字体动态解密。
"""
import sys, os, json, base64
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
REF_BITS = os.path.join(HERE, 'ref_bits.npy')       # (N,200) uint8 packed
REF_CHARS = os.path.join(HERE, 'ref_chars.json')
NORM = 40
SIZE = 100
CANVAS = 160

_M = None
_CHARS = None
def _ref():
    global _M, _CHARS
    if _M is None:
        packed = np.load(REF_BITS)                   # (N,200)
        _M = np.unpackbits(packed, axis=1).astype(np.int16)  # (N,1600)
        _CHARS = json.load(open(REF_CHARS, encoding='utf-8'))
    return _M, _CHARS

def render_vec(font, ch):
    img = Image.new('L', (CANVAS, CANVAS), 255)
    ImageDraw.Draw(img).text((CANVAS//2, CANVAS//2), ch, font=font, fill=0, anchor='mm')
    a = np.array(img) < 128
    if not a.any(): return None
    rows = np.where(a.any(axis=1))[0]; cols = np.where(a.any(axis=0))[0]
    crop = a[rows.min():rows.max()+1, cols.min():cols.max()+1]
    im = Image.fromarray((crop*255).astype('uint8')).resize((NORM,NORM), Image.LANCZOS)
    return (np.array(im)>100).astype(np.int16).flatten(), crop.shape[0]/crop.shape[1]

def build_map(font_base64):
    M, chars = _ref()
    tmp = os.path.join(HERE, '_cx_tmp_font.ttf')
    with open(tmp,'wb') as f: f.write(base64.b64decode(font_base64))
    try:
        cf = TTFont(tmp)
        cmap = cf.getBestCmap()
        font = ImageFont.truetype(tmp, SIZE)
        out = {}
        for cp in sorted(cmap):
            if cp>0xFFFF: continue
            ch = chr(cp)
            r = render_vec(font, ch)
            if not r: continue
            cv, ratio = r
            diff = np.abs(M - cv).sum(axis=1)         # 汉明距离（0/1 差）
            # 宽高比粗筛：先按 ink 比例排除差异大的，减少形近误判
            order = np.argsort(diff)[:3]
            out[ch] = chars[order[0]]
        return out
    finally:
        try: os.remove(tmp)
        except: pass

def main():
    try:
        req = json.loads(sys.stdin.readline())
        b64 = req.get('font_base64','')
        if not b64:
            print(json.dumps({'ok':False,'error':'empty font_base64'},ensure_ascii=False)); return
        m = build_map(b64)
        print(json.dumps({'ok':True,'map':m},ensure_ascii=False))
    except Exception as e:
        print(json.dumps({'ok':False,'error':str(e)},ensure_ascii=False))

if __name__=='__main__':
    main()
