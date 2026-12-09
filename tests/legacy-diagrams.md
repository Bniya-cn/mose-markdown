# 旧图表兼容

流程图、时序图与原来的 Markdown 一起保存在本地。

## 审稿流程

```flow
st=>start: 开始写作
draft=>operation: 完成初稿
check=>condition: 审稿通过？
revision=>subroutine: 修订文稿
publish=>end: 发布
st->draft->check
check(yes,right)->publish
check(no)->revision
```

## 同步时序

```sequence
Title: 本地文稿同步
participant 写作端 as Writer
participant 文件系统 as Store
Writer->Store: 提交当前文稿
Note right of Store: 写入工作区
Store-->Writer: 确认已保存
```

## 旧别名

```flowchart
st=>start: 准备
e=>end: 完成
st->e
```
