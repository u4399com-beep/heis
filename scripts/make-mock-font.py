#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
构造"字形交换"模拟字体 —— 离线量化 gen-aaawz-font-map.py v2 三层匹配准确率
============================================================
原理: aaawz 反爬字体 = 把真实字 Y 的字形复制到字符 X 的码点(其余表不变)。
本脚本用参照字体真实字形构造同样结构的 mock 字体, 置换表即 ground truth,
生成器输出的映射表与 ground truth 对照 → 精确量化准确率(真实站点封 IP
无法访问时的替代验证, 且可复现)。

两种模式(不同字形源, 模拟母字体差异):
  same : 字形源 = Noto Sans SC —— 模拟"母字体与参照一致"的理想情形
         (T1 精确轮廓应接近 100% 命中, 验证管线正确性)
  cross: 字形源 = Noto Serif SC —— 模拟"母字体为另一款字体"的现实情形
         (aaawz 字形与 Noto Sans 有风格差异, 验证 T2/T3 抗歧义)

用法: python3 make-mock-font.py <same|cross> <out.ttf> <out-truth.json> [swap_ratio]
  swap_ratio: 字形交换比例(默认 0.55, aaawz 实测大部分字形被交换)
"""
import sys, json, random
from fontTools.ttLib import TTFont

SRC_FONTS = {
    'same': '/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf',
    'cross': '/usr/share/fonts/truetype/noto-serif-sc/NotoSerifSC-Regular.ttf',
    # 未知母字体模拟(字形源不在参照集 → T1 无法精确命中, 压测 T2/T3):
    'sarasa': '/usr/share/fonts/truetype/chinese/SarasaMonoSC-Regular.ttf',
    'kai': '/usr/share/fonts/truetype/lxgw-wenkai/LXGWWenKai-Regular.ttf',
    'black': '/usr/share/fonts/truetype/noto-serif-sc/NotoSerifSC-Black.ttf',
    # mix: 每字形随机来自多源(模拟真实拼字库/多字体补字)
    'mix': [
        '/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf',
        '/usr/share/fonts/truetype/noto-serif-sc/NotoSerifSC-Regular.ttf',
        '/usr/share/fonts/truetype/chinese/SarasaMonoSC-Regular.ttf',
        '/usr/share/fonts/truetype/lxgw-wenkai/LXGWWenKai-Regular.ttf',
        '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    ],
}

def gb2312_codes():
    codes = []
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                codes.append(ord(bytes([hi, lo]).decode('gb2312')))
            except Exception:
                pass
    return sorted(set(c for c in codes if 0x4E00 <= c <= 0x9FFF))

def main():
    mode, out_ttf, out_truth = sys.argv[1], sys.argv[2], sys.argv[3]
    swap_ratio = float(sys.argv[4]) if len(sys.argv) > 4 else 0.55
    src_paths = SRC_FONTS[mode]
    if isinstance(src_paths, list):
        src_path = src_paths[0]  # 骨架字体
    else:
        src_path = src_paths
    # 字形源字体(提供真实字形) 与 骨架字体(提供 cmap/glyf 结构)
    # 骨架也用同款(自身字形先占位, 再被置换), 结构简单可靠
    f = TTFont(src_path)
    gs = f.getGlyphSet()
    cmap = f.getBestCmap()
    codes = [c for c in gb2312_codes() if c in cmap]
    print(f'[{mode}] 骨架/字形源: {src_path} | GB2312 覆盖: {len(codes)} 字')

    # cp → glyphName
    cp2gn = {c: cmap[c] for c in codes}
    glyf = f['glyf']
    hmtx = f['hmtx']
    # 保存全部字形副本(深拷贝防止 composite 引用自交换)
    import copy
    glyph_backup = {gn: copy.deepcopy(glyf[gn]) for gn in set(cp2gn.values())}
    hmtx_backup = {gn: hmtx[gn] for gn in set(cp2gn.values())}

    # mix 模式: 从各源字体提取字形副本 {cp: (glyph_obj, advance)}
    mix_glyphs = None
    if isinstance(src_paths, list):
        mix_glyphs = {}
        for sp in src_paths[1:]:
            sf = TTFont(sp, fontNumber=0 if sp.endswith('.ttc') else None)
            sc = sf.getBestCmap()
            sg = sf['glyf']
            sh = sf['hmtx']
            for c in codes:
                if c in sc:
                    gn = sc[c]
                    try:
                        mix_glyphs.setdefault(c, (copy.deepcopy(sg[gn]), sh[gn]))
                    except Exception:
                        pass
        print(f'  mix 源字形就绪: {len(mix_glyphs)} 字')

    rng = random.Random(20261212)  # 固定种子 → 可复现
    shuffled = codes[:]
    rng.shuffle(shuffled)

    truth = {}
    n_swap = 0
    for i, cp in enumerate(codes):
        src_cp = shuffled[i]
        # swap_ratio 比例交换字形, 其余保持自身(aaawz 实测部分字形未动)
        if rng.random() < swap_ratio and src_cp != cp:
            dst_gn = cp2gn[cp]
            if mix_glyphs is not None and src_cp in mix_glyphs:
                gobj, adv = mix_glyphs[src_cp]
                glyf[dst_gn] = copy.deepcopy(gobj)
                hmtx[dst_gn] = adv
            else:
                src_gn = cp2gn[src_cp]
                glyf[dst_gn] = copy.deepcopy(glyph_backup[src_gn])
                hmtx[dst_gn] = hmtx_backup[src_gn]
            truth[hex(cp)] = src_cp  # 码点 cp 的字形画的字 = src_cp
            n_swap += 1
    print(f'字形交换: {n_swap}/{len(codes)} ({swap_ratio:.0%}), 恒等保留: {len(codes) - n_swap}')

    f.flavor = None
    tmp_path = out_ttf + '.full.ttf'
    f.save(tmp_path)
    # subset 裁剪到 GB2312 字符集(aaawz 真实字体即 ~6763 字形, Noto 全集 30885 会让生成器逐字渲染超时)
    from fontTools import subset
    sub = subset.Subsetter(subset.Options(layout_features='*', hinting=True, desubroutinize=True))
    sub.populate(unicodes=codes)
    subfont = TTFont(tmp_path)
    sub.subset(subfont)
    subfont.save(out_ttf)
    import os
    os.remove(tmp_path)
    with open(out_truth, 'w') as fp:
        json.dump(truth, fp, ensure_ascii=False)
    print(f'模拟字体: {out_ttf} | ground truth: {out_truth} ({len(truth)} 条)')

if __name__ == '__main__':
    main()
