# -*- coding: utf-8 -*-
"""MEOW Android 内置 Python 字体反混淆入口（由 Chaquopy 调用）。

所有依赖（CPython 3.13 / numpy / fontTools）与参考字模数据均随 APK 预置，
首次启动由 MeowPython 部署到应用私有目录，全离线运行。
"""
import json
import os
import sys


def check_env(decipher_dir):
    import numpy
    import fontTools
    try:
        import PIL
        pillow_version = PIL.__version__
    except ImportError:
        pillow_version = "outline-mode"
    return json.dumps({
        "ok": True,
        "python": sys.version.split()[0],
        "numpy": numpy.__version__,
        "fontTools": fontTools.__version__,
        "pillow": pillow_version,
        "refBits": os.path.isfile(os.path.join(decipher_dir, "ref_bits.npy")),
        "refChars": os.path.isfile(os.path.join(decipher_dir, "ref_chars.json")),
        "cachedMaps": len([x for x in os.listdir(os.path.join(decipher_dir, "maps")) if x.endswith(".map.json")])
        if os.path.isdir(os.path.join(decipher_dir, "maps")) else 0,
    }, ensure_ascii=False)


def decipher(font_base64, decipher_dir):
    if not font_base64:
        return json.dumps({"ok": False, "error": "empty font_base64"}, ensure_ascii=False)
    try:
        if decipher_dir not in sys.path:
            sys.path.insert(0, decipher_dir)
        import mobile_decipher
        return json.dumps(mobile_decipher.build_map(font_base64, decipher_dir), ensure_ascii=False)
    except Exception as e:
        return json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False)
