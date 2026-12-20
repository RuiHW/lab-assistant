#!/usr/bin/env bash
# Lab Assistant - macOS (Apple Silicon M 系列 & Intel) 一键安装 Miniforge + CRISPResso2
# 用法：在 macOS「终端 (Terminal)」执行：bash install-crispresso2-macos.sh [环境名，默认 crispresso2]

set -euo pipefail
ENV_NAME="${1:-crispresso2}"
ARCH="$(uname -m)"

if ! command -v conda >/dev/null 2>&1 && [ ! -x "$HOME/miniforge3/bin/conda" ]; then
  echo "==> 下载并安装 Miniforge3 (MacOSX-${ARCH})"
  curl -fsSL "https://github.com/conda-forge/miniforge/releases/latest/download/Miniforge3-MacOSX-${ARCH}.sh" -o /tmp/miniforge-mac.sh
  bash /tmp/miniforge-mac.sh -b -p "$HOME/miniforge3"
  rm -f /tmp/miniforge-mac.sh
  "$HOME/miniforge3/bin/conda" init zsh bash || true
fi

if [ -x "$HOME/miniforge3/bin/conda" ]; then
  export PATH="$HOME/miniforge3/bin:$PATH"
fi
eval "$(conda shell.bash hook)"

echo "==> 创建/更新 Conda 环境: ${ENV_NAME} (${ARCH})"
if ! conda create -n "${ENV_NAME}" -c bioconda -c conda-forge crispresso2 python=3.10 -y; then
  if [ "${ARCH}" = "arm64" ]; then
    echo "==> 原生 arm64 依赖安装未通过，切换 Rosetta (osx-64) 模式重试..."
    CONDA_SUBDIR=osx-64 conda create -n "${ENV_NAME}" -c bioconda -c conda-forge crispresso2 python=3.10 -y
    conda run -n "${ENV_NAME}" conda config --env --set subdir osx-64
  else
    exit 1
  fi
fi

echo "==> 验证 CRISPResso2 安装"
conda run -n "${ENV_NAME}" CRISPResso --version
echo "完成！现在回到 Mac 版「湿实验助手」点击「检测环境」即可使用。"
