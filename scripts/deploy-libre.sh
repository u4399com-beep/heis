#!/usr/bin/env bash
# LibreTranslate 一键部署(引擎部署向导调用; 也可手动执行)
# 环境: 已装 python3 + pip(项目依赖环境); 走可达镜像:
#   pip          → aliyun 镜像(默认 PyPI 慢/断流)
#   argos 索引   → jsdelivr(raw.githubusercontent 被重置)
#   argos 模型   → argos-net.com 直连(实测可达)
# 完成判据: python 内 import argostranslate 成功且 zh→en 语对在位
set -eu
cd "$(dirname "$0")/.."

echo "[deploy-libre] 1/3 pip 安装 LibreTranslate(aliyun 镜像)..."
pip install -q -i https://mirrors.aliyun.com/pypi/simple/ libretranslate 2>&1 | tail -2 || true

echo "[deploy-libre] 2/3 安装 Argos zh↔en 模型(索引走 jsdelivr 镜像)..."
export ARGOS_PACKAGE_INDEX="https://cdn.jsdelivr.net/gh/argosopentech/argospm-index@main/"
python3 - <<'PY'
from argostranslate import package
import argostranslate.translate as tr  # noqa: F401 (触发下载目录初始化)
installed = {(p.from_code, p.to_code) for p in package.get_installed_packages()}
targets = [('zh', 'en'), ('en', 'zh')]
missing = [t for t in targets if t not in installed]
if missing:
    package.update_package_index()
    avail = {(p.from_code, p.to_code): p for p in package.get_available_packages()}
    for pair in missing:
        p = avail.get(pair)
        if not p:
            print(f"[deploy-libre] 索引中找不到语对 {pair}, 尝试直链安装...")
            continue
        print(f"[deploy-libre] 下载并安装 {pair[0]}->{pair[1]} 模型(~70MB)...")
        path = p.download()
        package.install_from_path(path)
for pair in targets:
    assert pair in {(q.from_code, q.to_code) for q in package.get_installed_packages()}, f"语对 {pair} 安装失败"
print("[deploy-libre] zh<->en 模型已就位")
PY

echo "[deploy-libre] 3/3 验证翻译..."
python3 - <<'PY'
import argostranslate.translate as tr
out = tr.translate("你好", "zh", "en")
print(f"[deploy-libre] 自检: 你好 -> {out}")
PY

echo "[deploy-libre] 部署完成 — 在管理端切换 LibreTranslate 引擎即可使用"
