#!/usr/bin/env bash
# Lab Assistant - Windows WSL2 (Ubuntu) 一键安装 Miniforge + CRISPResso2
# 用法：先在 Windows 管理员 PowerShell 执行 `wsl --install -d Ubuntu` 并重启，
#       然后在 Ubuntu 终端里执行：bash install-crispresso2-wsl.sh [环境名，默认 crispresso2]

set -euo pipefail
ENV_NAME="${1:-crispresso2}"

echo "==> 安装基础依赖 (curl / bzip2 / ca-certificates)"
sudo apt-get update -y
sudo apt-get install -y curl bzip2 ca-certificates

if ! command -v conda >/dev/null 2>&1 && [ ! -x "$HOME/miniforge3/bin/conda" ]; then
  echo "==> 下载并安装 Miniforge3 (Linux-$(uname -m))"
  curl -fsSL "https://github.com/conda-forge/miniforge/releases/latest/download/Miniforge3-Linux-$(uname -m).sh" -o /tmp/miniforge-wsl.sh
  bash /tmp/miniforge-wsl.sh -b -p "$HOME/miniforge3"
  rm -f /tmp/miniforge-wsl.sh
  "$HOME/miniforge3/bin/conda" init bash
fi

if [ -x "$HOME/miniforge3/bin/conda" ]; then
  export PATH="$HOME/miniforge3/bin:$PATH"
fi
eval "$(conda shell.bash hook)"

echo "==> 创建/更新 Conda 环境: ${ENV_NAME}"
conda create -n "${ENV_NAME}" -c bioconda -c conda-forge crispresso2 python=3.10 -y

echo "==> 验证 CRISPResso2 安装"
conda run -n "${ENV_NAME}" CRISPResso --version
echo "完成！现在回到 Windows 版「湿实验助手」点击「检测环境」即可使用。"
