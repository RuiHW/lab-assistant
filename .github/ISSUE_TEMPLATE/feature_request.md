---
name: 功能需求 / Feature Request
about: 梳理新实验模块、同步逻辑或交互改进需求
title: "feat: "
labels: enhancement
---

## 背景与痛点 / Background
<!-- 描述当前实验中遇到的问题或需要支持的场景 -->

## 目标方案 / Proposed Solution
<!-- 期望的功能行为、计算规则或交互方式 -->

## 影响范围 / Scope
- [ ] 核心计算 / Schema（`packages/shared`）
- [ ] Web / PWA UI（`packages/web`）
- [ ] Google Drive 同步（`google-drive.js`）
- [ ] Desktop（Tauri）/ Android（Capacitor）
- [ ] 文档 / Release 流程

## 验收标准 / Acceptance Criteria
- [ ] 单元测试覆盖关键逻辑
- [ ] 移动端（390×844）与桌面端无横向溢出、符合 UI 4 项后处理规范
- [ ] 涉及破坏性操作或同步逻辑时有安全兜底
