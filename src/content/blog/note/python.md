---
title: 智能体核心技术(python)
date: 2026-12-29 12:00:00
tags: [ py ]
categories: [ 技术 ]
description: 对python的相关总结
link: python
---

# Python 基础

## 数据相关
### 可不可变对象
维度|不可变对象 (Immutable)|可变对象 (Mutable)
| :---: | :---: | :---: |
常见类型|int、float、bool、str、tuple、frozenset|list、dict、set
修改行为|修改值会创建新对象，内存地址 id() 改变|原地修改内部元素，id() 保持不变
可哈希性|可哈希，可作为 dict 的键或 set 的元素|不可哈希，不能作为 dict 的键

元组能被修改吗?\
tuple 虽然是不可变对象,但是它可以存可变对象 list.\
不过需要注意的是修改 list 之后,tuple 不可哈希

### is 与==
==表示值是否相等
is 表示两个变量是否指向同一个内存地址

### 赋值
- 直接赋值 b=a
- 浅拷贝:（copy.copy() / 切片 [:]）：新建外层容器，但内部嵌套的可变子对象仍共享引用。
- 深拷贝:内部嵌套全部复制.也就是说,改变子列表时,如果是浅拷贝就会有影响.

### 字典
平均查找、插入、删除时间复杂度均为 O(1)，通过开放寻址法解决哈希冲突。

## 函数机制

### *args 与 **kwargs
*args 将多余的位置参数打包为 tuple；\
**kwargs 将多余的关键字参数打包为 dict。































