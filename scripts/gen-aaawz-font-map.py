#!/usr/bin/env python3
"""
aaawz.cc 字体反爬映射表生成器
- aaawz 字体的 glyph 字形被交换(字符"蛐"的字形画"分")
- 用 numpy 位图对比 aaawz glyph vs Noto Sans SC 字形, 建立字符→真实字映射
- 输出 scripts/aaawz-font-map.json (字符码→真实字码点)
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
import json, sys

SIZE = 40

def render_glyphs(font_path, codes, size=SIZE):
    """批量渲染字符为灰度位图, 返回 (n, size*size) 矩阵"""
    font = ImageFont.truetype(font_path, size)
    arrs = []
    for cp in codes:
        img = Image.new('L', (size, size), 0)
        d = ImageDraw.Draw(img)
        try:
            d.text((2, 0), chr(cp), font=font, fill=255)
        except Exception:
            pass
        a = np.asarray(img, dtype=np.float32) / 255.0
        # 居中裁剪到有效区域后归一化
        arrs.append(a.flatten())
    return np.array(arrs, dtype=np.float32)

def main():
    # 1. 加载 aaawz 字体 cmap
    f = TTFont('/tmp/font.woff2')
    cmap = f.getBestCmap()
    aaa_codes = sorted(cmap.keys())  # 6763 个被交换的字符码
    print(f'aaawz 字符数: {len(aaa_codes)}')

    # 2. Noto 参照字集: 用 GB2312 全集(6763 字) + 常用符号
    #    GB2312 一级二级字库码点
    noto_codes = []
    # GB2312 范围: 高字节 0xB0-0xF7, 低字节 0xA1-0xFE
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                ch = bytes([hi, lo]).decode('gb2312')
                noto_codes.append(ord(ch))
            except Exception:
                pass
    # 去重并确保在 CJK 区
    noto_codes = sorted(set(c for c in noto_codes if 0x4E00 <= c <= 0x9FFF))
    print(f'Noto 参照字数: {len(noto_codes)}')

    # 3. 渲染位图
    print('渲染 aaawz 字形...')
    A = render_glyphs('/tmp/aaawz.ttf', aaa_codes)
    print('渲染 Noto 字形...')
    B = render_glyphs('/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf', noto_codes)

    # 4. 归一化(减均值), 计算余弦相似度矩阵
    A -= A.mean(axis=1, keepdims=True)
    B -= B.mean(axis=1, keepdims=True)
    A /= (np.linalg.norm(A, axis=1, keepdims=True) + 1e-8)
    B /= (np.linalg.norm(B, axis=1, keepdims=True) + 1e-8)

    print('计算相似度矩阵...')
    # 分批计算避免内存爆炸
    mapping = {}
    batch = 512
    for i in range(0, len(aaa_codes), batch):
        sim = A[i:i+batch] @ B.T  # (batch, len(noto_codes))
        best = sim.argmax(axis=1)
        best_score = sim.max(axis=1)
        for j, b in enumerate(best):
            mapping[aaa_codes[i+j]] = {'real': noto_codes[b], 'score': float(best_score[j])}

    # 5. 统计置信度
    scores = [v['score'] for v in mapping.values()]
    print(f'相似度: min={min(scores):.3f} avg={sum(scores)/len(scores):.3f} max={max(scores):.3f}')
    low = sum(1 for s in scores if s < 0.85)
    print(f'低置信度(<0.85): {low} 个 ({low*100/len(scores):.1f}%)')

    # 6. 保存映射表
    out = {hex(k): v['real'] for k, v in sorted(mapping.items())}
    with open('/home/z/my-project/scripts/aaawz-font-map.json', 'w') as fp:
        json.dump(out, fp, ensure_ascii=False, separators=(',', ':'))
    print(f'映射表已保存: scripts/aaawz-font-map.json ({len(out)} 条)')

    # 7. 验证: 用映射表解码示例文本
    sample = '蛐征鸩廊彗嶂蜾菜谊'
    decoded = ''.join(chr(mapping.get(ord(c), {}).get('real', ord(c))) if ord(c) in mapping else c for c in sample)
    print(f'验证解码: {sample} → {decoded}')

if __name__ == '__main__':
    main()
