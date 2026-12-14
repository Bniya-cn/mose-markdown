---
title: "混合文档"
tags: [技术笔记, 保真]
---

# 项目笔记

今天梳理发布流程。这个段落可以继续写。[^note]

[^note]: 来源：**内部记录**。
    第二行缩进必须原样保留。

这里也引用 [**规范**][spec]、[SPEC][] 和 [spec]。再次提到同一条脚注[^note]。

[spec]: https://example.invalid/spec "原始标题"

## 表格

| 字段名 | 类型建议 | 约束 | 说明 |
|---|---|---|---|
| `id` | `BIGINT` | 主键自增 | 记录主键 |
| `item_code` | `VARCHAR(64)` | 非空 | 如 `test_01`、`test_02` |

| 组件 | 示例 |
| :-------- | -------: |
| 编译 | A\|B |

## 后续

- [ ] 复查发布时间

<div class="appendix">
  <span>只保留这段 HTML 原文。</span>
</div>
