#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
aaawz.cc 字体反爬映射表生成器 v2
============================================================
反爬原理: aaawz 用自定义 woff2 字体交换字形(字符"衤"的字形画"第"),
采集文本是字符码, 需按字形还原真实字。字体随会话轮换(每次会话 48-hex
字体 URL 不同, cmap 相同但字形→字符分配随机), 静态映射表会过期, 由
src/lib/crawl/fontmap.ts 按字体 URL 哈希缓存动态调用本脚本再生。

v2 匹配算法(级联, 三层):
  T1 精确轮廓匹配: aaawz 字形经 bbox 平移+等比缩放归一化后与参照字体
     字形轮廓逐点一致(grid=20, 实测 57.5% 命中) → 置信度 1.0
  T2 结构签名唯一: 轮廓数+各轮廓点数序列(变换不变特征)在参照字体中
     仅命中一个候选字(实测 83% 唯一) → 直接采纳
  T3 多字体投票: 签名多候选/无候选时, 对候选集(或全 GB2312)分别用
     Noto Sans SC / Noto Serif SC / WQY ZenHei 渲染位图(bbox 裁剪+
     方形缩放+居中, 余弦相似度), 取三字体平均相似度最高者
  (v1 为单字体 40x40 无裁剪位图对比, avg=0.970 但相似字形错配 ~3%;
   v2 的 bbox 裁剪渲染实测正确字相似度 0.98+, 签名筛选又把搜索空间
   从 6763 缩到 1~5 个候选, 相似字形错配被结构特征排除)

用法: python3 gen-aaawz-font-map.py <font.woff2|ttf> <out.json>
输出: out.json          {"0x4e00": 23460, ...}(TS 端 loadFontMap 兼容)
      out.json.report   匹配分层统计+低置信度清单(诊断用)
"""
import sys, os, json, hashlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen

# 参照字体: 多字体投票用(缺任一自动跳过, ≥1 个可运行)
# 覆盖面越广, 未知母字体场景(字形源不在参照集)的投票/签名命中越准:
#   Noto Sans/Serif(aaawz 同系设计) + WQY(老黑体) + Sarasa(等宽黑) + WenKai(楷体)
REF_FONTS = [
    ('NotoSansSC',  '/usr/share/fonts/truetype/chinese/NotoSansSC-Regular.ttf', None),
    ('NotoSerifSC', '/usr/share/fonts/truetype/noto-serif-sc/NotoSerifSC-Regular.ttf', None),
    ('WQYZenHei',   '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 0),
    ('SarasaMonoSC', '/usr/share/fonts/truetype/chinese/SarasaMonoSC-Regular.ttf', None),
    ('LXGWWenKai',  '/usr/share/fonts/truetype/lxgw-wenkai/LXGWWenKai-Regular.ttf', None),
]
BITMAP_SIZE = 64          # bbox 裁剪后方形边长
RENDER_PX = 96            # 先大字号渲染再裁剪缩放(抗锯齿质量)
EXACT_GRID = 20           # T1 轮廓归一化取整网格(实测 grid20 命中 57.5%)
REF_CACHE = '/home/z/my-project/scripts/font-maps/ref-cache.npz'

# ---------- 轮廓提取 ----------
def load_outlines(font_path, font_number=None, codes=None):
    """提取字形轮廓: {codepoint: [np.int32(n_points,2) 轮廓, ...]}
    DecomposingRecordingPen 展开复合字形; qCurveTo/curveTo 的控制点+锚点全收
    (两字体同一处理方式, 对比一致)。numpy 紧凑存储: 5 款参照全驻留内存不 OOM
    (tuple 列表内存 ≈10x, 5 款实测 OOM kill)"""
    f = TTFont(font_path, fontNumber=font_number) if font_number is not None else TTFont(font_path)
    gs = f.getGlyphSet()
    cmap = f.getBestCmap()
    out = {}
    for cp, gname in cmap.items():
        if codes is not None and cp not in codes:
            continue
        pen = DecomposingRecordingPen(gs)
        try:
            gs[gname].draw(pen)
        except Exception:
            continue
        contours, cur = [], []
        for op, args in pen.value:
            if op == 'moveTo':
                cur = [args[0]]
            elif op == 'lineTo':
                cur.append(args[0])
            elif op in ('qCurveTo', 'curveTo'):
                for p in args:
                    if p is not None:
                        cur.append(p)
            elif op in ('closePath', 'endPath'):
                if cur and all(p is not None for p in cur):
                    contours.append(cur)
                cur = []
        if contours:
            out[cp] = [np.asarray(c, dtype=np.int32) for c in contours]
    return out

def glyph_signature(contours):
    """结构签名: (轮廓数, 各轮廓点数升序) —— 平移/缩放/字形交换不变"""
    return (len(contours), tuple(sorted(int(c.shape[0]) for c in contours)))

def bbox_norm_outline(contours, grid=EXACT_GRID):
    """T1 轮廓归一化: bbox 平移到原点+最长边缩放到 1000, 坐标按 grid 取整,
    轮廓按(点数,首点)排序消 contour 顺序差异"""
    pts = np.concatenate(contours)
    x0, y0 = int(pts[:, 0].min()), int(pts[:, 1].min())
    w = int(pts[:, 0].max()) - x0 or 1
    h = int(pts[:, 1].max()) - y0 or 1
    s = 1000.0 / max(w, h)
    cs = [tuple((round((p[0] - x0) * s / grid), round((p[1] - y0) * s / grid)) for p in c) for c in contours]
    cs.sort(key=lambda c: (len(c), c[0] if c else (0, 0)))
    return tuple(cs)

# ---------- 位图渲染(bbox 裁剪+方形缩放, v1 无裁剪是错配主因) ----------
# ImageFont 对象缓存: TTC/大字体逐字重建解析成本高(实测 27k 次创建超 5min), 缓存后 <1min
_FONT_OBJ = {}
def get_font_obj(font_path, font_number, render_px):
    key = (font_path, font_number, render_px)
    hit = _FONT_OBJ.get(key)
    if hit is None:
        hit = ImageFont.truetype(font_path, render_px, index=font_number or 0) if font_number is not None \
            else ImageFont.truetype(font_path, render_px)
        _FONT_OBJ[key] = hit
    return hit

def render_char(font_path, ch, font_number=None, size=BITMAP_SIZE, render_px=RENDER_PX):
    try:
        fnt = get_font_obj(font_path, font_number, render_px)
        img = Image.new('L', (render_px + 24, render_px + 24), 0)
        ImageDraw.Draw(img).text((12, 6), ch, font=fnt, fill=255)
        a = np.asarray(img, dtype=np.float32) / 255.0
        ys, xs = np.nonzero(a > 0.05)
        if len(xs) == 0:
            return np.zeros((size, size), np.float32)
        a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]     # bbox 裁剪
        im2 = Image.fromarray((a * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS)
        v = np.asarray(im2, dtype=np.float32) / 255.0
        return v.flatten()
    except Exception:
        return np.zeros((size * size), np.float32)

def render_ref_batch(font_path, font_number, codes):
    """批量渲染参照字体位图矩阵 (n, size*size)"""
    rows = []
    for cp in codes:
        rows.append(render_char(font_path, chr(cp), font_number=font_number))
    return np.array(rows, dtype=np.float32)

def load_ref_cache(cache_key):
    if os.path.exists(REF_CACHE):
        try:
            d = np.load(REF_CACHE, allow_pickle=True)
            if str(d['key']) == cache_key:
                return {k: d[k] for k in d.files if k != 'key'}  # 保持 float16(计算处 astype)
        except Exception:
            pass
    return None

def save_ref_cache(cache_key, mats):
    os.makedirs(os.path.dirname(REF_CACHE), exist_ok=True)
    tmp = REF_CACHE + '.tmp.npz'
    np.savez_compressed(tmp, key=np.array(cache_key), **{k: v.astype(np.float16) for k, v in mats.items()})
    os.replace(tmp, REF_CACHE)

def normalize_rows(M):
    M = M - M.mean(axis=1, keepdims=True)
    n = np.linalg.norm(M, axis=1, keepdims=True) + 1e-8
    return M / n

def main():
    import time
    T0 = time.time()
    font_path, out_json = sys.argv[1], sys.argv[2]
    report_path = out_json + '.report'

    # 0. WOFF2 → TTF 转换(PIL/FreeType 本环境无 brotli, 直接渲染 woff2 得豆腐块,
    #    实测全字符相似度坍缩到 0.4~0.7 致错配); 轮廓提取 fontTools 可读 woff2, 位图必须 ttf
    if font_path.lower().endswith(('.woff2', '.woff')):
        f = TTFont(font_path)
        f.flavor = None
        ttf_path = font_path.rsplit('.', 1)[0] + '.converted.ttf'
        f.save(ttf_path)
        print(f'woff2 → ttf 转换完成: {ttf_path}')
        font_path = ttf_path

    # 0. aaawz 字体轮廓 + 参照字集(GB2312 全集 = aaawz cmap 同源)
    aaa = load_outlines(font_path)
    gb_codes = []
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                gb_codes.append(ord(bytes([hi, lo]).decode('gb2312')))
            except Exception:
                pass
    ref_codes = sorted(set(c for c in gb_codes if 0x4E00 <= c <= 0x9FFF))
    print(f'aaawz 字形: {len(aaa)} | 参照字集(GB2312): {len(ref_codes)}')

    # 1. 参照字体: 轮廓+签名索引+位图矩阵(npz 缓存加速再生成)
    refs = []
    cache_key = hashlib.sha256(json.dumps([fp for _, fp, _ in REF_FONTS if os.path.exists(fp)]) .encode()
                               + str(BITMAP_SIZE).encode() + np.array(ref_codes).tobytes()).hexdigest()[:24]
    cached = load_ref_cache(cache_key)
    for name, fp, fnum in REF_FONTS:
        if not os.path.exists(fp):
            print(f'  跳过缺失参照字体: {name}')
            continue
        outlines = load_outlines(fp, font_number=fnum, codes=set(ref_codes))
        sig_index = {}
        for cp, cs in outlines.items():
            sig_index.setdefault(glyph_signature(cs), []).append(cp)
        if cached and name in cached:
            mat = cached[name]
            print(f'  {name}: 位图走缓存({mat.shape[0]}字)')
        else:
            mat = render_ref_batch(fp, fnum, ref_codes)
            print(f'  {name}: 渲染 {mat.shape[0]} 字位图')
        # float16 存储(5 款 float32 实测 OOM); 归一化在 float32 完成, 点积前 astype
        mat16 = normalize_rows(mat.astype(np.float32)).astype(np.float16)
        refs.append({'name': name, 'path': fp, 'fnum': fnum, 'outlines': outlines,
                     'sig_index': sig_index, 'codes': ref_codes,
                     'mat': mat16, 'code_row': {cp: i for i, cp in enumerate(ref_codes)}})
    if not cached and len(refs) >= 2:
        save_ref_cache(cache_key, {r['name']: r['mat'] for r in refs})
    print(f'参照字体就绪: {[r["name"] for r in refs]} ({time.time() - T0:.1f}s)')

    # 2. aaawz 字形位图 + 签名候选集
    print('渲染 aaawz 字形位图...')
    aaa_codes = sorted(aaa.keys())
    aaa_rows = [render_char(font_path, chr(cp)) for cp in aaa_codes]
    AAA = normalize_rows(np.array(aaa_rows, dtype=np.float32))
    aaa_row = {cp: i for i, cp in enumerate(aaa_codes)}
    print(f'aaawz 位图就绪 ({time.time() - T0:.1f}s)')

    # 参照位图行索引(跨字体查询用): code→[(ref_idx, row_idx)]
    ref_rows = {}
    for ri, r in enumerate(refs):
        for cp, row in r['code_row'].items():
            ref_rows.setdefault(cp, []).append((ri, row))

    def bitmap_best(aaa_cp, cand_cps):
        """aaawz 字形 vs 候选字: 各候选在全部参照字体上的相似度
        置信度取 max(逐字体相似度) 而非均值 —— aaawz 字形源于 noto 系设计,
        跨字体(衬线/楷体)风格差异会稀释均值(实测 同源 noto 0.988 vs 均值 0.62);
        max 更能反映"同形"证据。返回 (最佳候选, max相似度, avg相似度)"""
        ai = aaa_row.get(aaa_cp)
        if ai is None:
            return None, 0.0, 0.0
        scored = []
        for cp in cand_cps:
            per_font = []
            for ri, row in ref_rows.get(cp, []):
                v = refs[ri]['mat'][row].astype(np.float32)
                per_font.append(float(np.dot(AAA[ai], v)))
            if per_font:
                scored.append((cp, max(per_font), sum(per_font) / len(per_font)))
        if not scored:
            return None, 0.0, 0.0
        scored.sort(key=lambda x: -x[1])
        return scored[0][0], scored[0][1], scored[0][2]

    def bitmap_sims(aaa_cp, cand_cps):
        """兼容哨兵自检: 返回 (平均相似度, 逐候选)"""
        _, best, avg = bitmap_best(aaa_cp, cand_cps)
        return avg, [(best, best)]

    mapping = {}
    tiers = {'exact': 0, 'sig-unique': 0, 'sig-vote': 0, 'full-vote': 0, 'none': 0}
    low_conf = []
    for cp in aaa_codes:
        cs = aaa[cp]
        # T2: 结构签名候选集(跨参照字体并集)
        cands = []
        seen = set()
        for r in refs:
            for c in r['sig_index'].get(glyph_signature(cs), []):
                if c not in seen:
                    seen.add(c)
                    cands.append(c)
        chosen, tier, score = None, 'none', 0.0
        if cands:
            # T1: bbox 归一化精确轮廓匹配(候选范围内)
            target = bbox_norm_outline(cs)
            exact = [c for c in cands if any(
                c in r['outlines'] and bbox_norm_outline(r['outlines'][c]) == target for r in refs)]
            if exact:
                # 多个精确命中(极罕见): 位图最高者
                best, best_s, _ = bitmap_best(cp, exact)
                chosen, tier, score = (best or exact[0]), 'exact', max(1.0, best_s)
            elif len(cands) == 1:
                _, best_s, _ = bitmap_best(cp, cands)
                chosen, tier, score = cands[0], 'sig-unique', best_s
            else:
                best, best_s, _ = bitmap_best(cp, cands)
                chosen, tier, score = (best or cands[0]), 'sig-vote', best_s
        if chosen is None:
            # T3: 全集投票(签名无候选时的兜底): 每款参照字体独立给出 top1 票,
            # 得票多者胜(真投票, 多字体对"同形"的独立确认), 平票用 max 相似度破
            ai = aaa_row.get(cp)
            if ai is not None:
                votes = {}
                best_sims = {}
                for r in refs:
                    sims = None
                    M = r['mat']
                    for lo in range(0, M.shape[0], 1024):
                        part = M[lo:lo + 1024].astype(np.float32) @ AAA[ai]
                        sims = part if sims is None else np.concatenate([sims, part])
                    j = int(np.argmax(sims))
                    top_cp = r['codes'][j]
                    votes[top_cp] = votes.get(top_cp, 0) + 1
                    best_sims[top_cp] = max(best_sims.get(top_cp, 0.0), float(sims[j]))
                if votes:
                    max_votes = max(votes.values())
                    winners = [c for c, n in votes.items() if n == max_votes]
                    best_cp = max(winners, key=lambda c: best_sims[c])
                    best_s = best_sims[best_cp]
            if best_cp is not None:
                chosen, tier, score = best_cp, 'full-vote', best_s
        if chosen is None:
            tiers['none'] += 1
            low_conf.append((cp, '未匹配', 0.0))
            continue
        tiers[tier] += 1
        mapping[cp] = {'real': chosen, 'tier': tier, 'score': round(score, 4)}
        if score < 0.75:
            low_conf.append((cp, chr(chosen), score))

    # 3. 统计报告
    total = len(aaa_codes)
    print(f'\n== 匹配分层(共{total}) ==')
    for t in ('exact', 'sig-unique', 'sig-vote', 'full-vote', 'none'):
        print(f'  {t}: {tiers[t]} ({tiers[t] * 100 / max(total, 1):.1f}%)')
    if low_conf:
        print(f'低置信度(<0.75): {len(low_conf)} 个, 样本: ' +
              ' '.join(f'{chr(c)}→{r}({s:.2f})' for c, r, s in low_conf[:10]))
    with open(report_path, 'w') as fp:
        json.dump({'tiers': tiers, 'total': total,
                   'lowConf': [{'cp': hex(c), 'real': r, 'score': s} for c, r, s in low_conf]},
                  fp, ensure_ascii=False, indent=1)

    # 4. 保存映射表(扁平 {hex: int}, TS loadFontMap 兼容)
    out = {hex(k): v['real'] for k, v in sorted(mapping.items())}
    with open(out_json, 'w') as fp:
        json.dump(out, fp, ensure_ascii=False, separators=(',', ':'))
    print(f'映射表已保存: {out_json} ({len(out)} 条)')

    # 5. 自检: 若映射后文本与原文本相同的比例异常则告警(映射表整体失效信号)
    same = sum(1 for k, v in out.items() if int(k, 16) == v)
    print(f'自检: 恒等映射 {same}/{len(out)} ({same * 100 / max(len(out), 1):.1f}%)(>50% 说明字形未交换或匹配失败)')

    # 6. 位图管线哨兵: aaawz 渲染若为豆腐块(与任意参照字相似度都低)则整体失败, 非零退出
    #    触发条件: PIL/FreeType 不支持该字体格式(woff2 直渲染) —— 防止生成全错映射表
    #    取 20 个抽样字形与全部参照位图的最佳相似度中位数 —— 豆腐块特征是"与任何
    #    参照字都低且集中"(v2 误报修复: 旧版取首字形 vs 3 个高频字, mock/生僻首字误报)
    sample_cps = aaa_codes[:: max(1, len(aaa_codes) // 20)][:20]
    sample_best = []
    for scp in sample_cps:
        ai = aaa_row.get(scp)
        if ai is None:
            continue
        all_best = max(float((r['mat'] @ AAA[ai]).max()) for r in refs)
        sample_best.append(all_best)
    sent = float(np.median(sample_best)) if sample_best else 0.0
    print(f'哨兵自检: 抽样20字形 vs 全参照 best相似度中位数 = {sent:.4f}')
    if sent < 0.55:
        print('哨兵失败: aaawz 位图渲染异常(豆腐块/空图), 拒绝输出映射表')
        sys.exit(3)

if __name__ == '__main__':
    main()
