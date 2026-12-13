#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
mock 映射表 vs ground truth 对照 —— 量化 gen-aaawz-font-map.py 准确率
用法: python3 check-mock-map.py <map.json> <truth.json>
truth: {hex(cp): real_cp} 仅记录被交换字形; 未在 truth 中的码点应恒等映射(=cp)
"""
import sys, json

def main():
    map_path, truth_path = sys.argv[1], sys.argv[2]
    m = json.load(open(map_path))
    truth = json.load(open(truth_path))
    total = len(m)
    ok = err = 0
    errs = []
    tier_ok = tier_err = 0
    for k, v in m.items():
        cp = int(k, 16)
        # ground truth: 交换字形 → truth 值; 未交换 → 恒等
        expect = truth.get(k, cp)
        if v == expect:
            ok += 1
        else:
            err += 1
            errs.append((hex(cp), chr(cp), chr(v), chr(expect)))
    print(f'总条数: {total}')
    print(f'正确: {ok} ({ok * 100 / max(total, 1):.2f}%)')
    print(f'错误: {err} ({err * 100 / max(total, 1):.2f}%)')
    if errs:
        print('\n错误样本(码点 当前映射 正确答案):')
        for cp_h, ch, got, want in errs[:20]:
            print(f'  {cp_h} {ch} → {got} (应 {want})')
    # 按恒等/交换分组统计(交换字形是难点, 恒等字 T1 也应命中)
    sw_total = len(truth)
    sw_err = [e for e in errs if int(e[0], 16) in truth]
    id_err = [e for e in errs if int(e[0], 16) not in truth]
    print(f'\n交换字形(难点): {sw_total - len(sw_err)}/{sw_total} 正确 ({(sw_total - len(sw_err)) * 100 / max(sw_total, 1):.2f}%)')
    print(f'恒等字形: {total - sw_total - len(id_err)}/{total - sw_total} 正确')

if __name__ == '__main__':
    main()
