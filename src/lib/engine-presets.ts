// ============================================================
// 翻译引擎预设注册表 — 部署向导数据源(简介/优缺点/最低部署要求)
// 与 mini-services/translate-service 三引擎一一对应; 部署动作见 engine-deploy.ts
// ============================================================

export type PresetEngineId = 'opus' | 'libre' | 'hymt'

export interface EngineRequirement {
  ram: string
  disk: string
  cpu: string
  network?: string
}

export interface EnginePreset {
  id: PresetEngineId
  name: string
  vendor: string
  tagline: string
  quality: string // 质量档(实测结论)
  speed: string   // 速度档(实测结论, 314字章节基准)
  pros: string[]
  cons: string[]
  requirements: EngineRequirement
  /** 部署方式简述(向导按钮下方说明) */
  deployKind: string
  /** 估时(参考) */
  eta: string
}

export const ENGINE_PRESETS: EnginePreset[] = [
  {
    id: 'libre',
    name: 'LibreTranslate',
    vendor: '开源社区 · Argos-MT/CTranslate2',
    tagline: '本地自托管翻译服务, Argos 神经翻译模型, Python 独立进程',
    quality: '中(句级 NMT, 专名易错译)',
    speed: '快(~150+字/s, 实测最快)',
    pros: [
      '速度压倒性快: 314字章节 5.5s, 批量翻译效率首选',
      '完全离线(模型落盘后), 无外部依赖 API',
      'Apache-2.0 开源, 可自由商用',
      '语对可扩展(社区 Argos 模型 40+ 语对)',
    ],
    cons: [
      '质量中档: 人名/专名易错译(田洪武→Tam Hong Moo)',
      '英文产出常残留中文标点',
      'Python 进程常驻 ~500MB 内存',
    ],
    requirements: { ram: '≥1GB 可用', disk: '≈2GB(pip 依赖+每语对 ~70MB 模型)', cpu: 'x86_64 任意双核', network: '安装需 PyPI + argos 模型源(已内置可达镜像)' },
    deployKind: 'pip 安装 LibreTranslate + 预装 zh↔en Argos 模型',
    eta: '约 3-8 分钟(视网络)',
  },
  {
    id: 'opus',
    name: 'OPUS-MT',
    vendor: '开源 OPUS-MT · transformers.js(ONNX)',
    tagline: '轻量 ONNX 神经翻译, 随 translate-service 进程运行(Worker 线程)',
    quality: '中(与 libre 同档, 长句偶发语法错乱)',
    speed: '慢(~6字/s, CPU WASM 推理)',
    pros: [
      '零额外进程: 随 translate-service 启动, Worker 隔离不卡主线程',
      '模型极小: 每语对 ~50MB',
      'MIT 开源, 完全离线推理',
    ],
    cons: [
      'CPU WASM 推理慢: 314字章节 ~2 分钟',
      '质量中档且不稳: 长句偶发语法错乱',
    ],
    requirements: { ram: '≥512MB 可用', disk: '≈200MB(依赖+模型)', cpu: 'x86_64 双核起', network: '首次自动从 hf-mirror 下载模型' },
    deployKind: '触发一次预热翻译即自动下载模型',
    eta: '约 1-3 分钟',
  },
  {
    id: 'hymt',
    name: 'HY-MT1.5-1.8B',
    vendor: '腾讯混元翻译模型 · GGUF 量化',
    tagline: '1.8B 参数大模型翻译, llama.cpp CPU 推理, 质量最佳',
    quality: '高(专名保留/行文流畅/术语准确)',
    speed: '最慢(~5字/s, 适合后台批量)',
    pros: [
      '质量最佳(实测): 人名一致/术语准确/标点规范',
      '33 语种+方言+文言, 书籍翻译首选',
      'GGUF 量化后单文件 1.1GB, 离线推理',
    ],
    cons: [
      'CPU 推理慢: 314字章节 ~3.5 分钟, 全书需小时级',
      '常驻内存 ~2GB(小内存机器需与 libre 引擎互斥切换)',
    ],
    requirements: { ram: '≥3GB 可用(模型常驻 ~2GB)', disk: '≈1.2GB(单 GGUF 文件)', cpu: 'x86_64 四核佳(AVX2)', network: '首次从 hf-mirror 下载 1.1GB' },
    deployKind: '下载 GGUF 量化模型(hf-mirror 直链, 断点续传)',
    eta: '视带宽 ~5-20 分钟',
  },
]

export function isPresetEngine(v: unknown): v is PresetEngineId {
  return v === 'opus' || v === 'libre' || v === 'hymt'
}
