---
title: 智能体核心技术(python)
date: 2026-12-29 12:00:00
tags: [ py ]
categories: [ 技术 ]
description: 对python的相关总结
link: python
updated: 2026-12-29 20:11:37
---

# [1.Python基础]{.pink}

## [1.1数据相关]{.yellow}
### 可不可变对象
维度|不可变对象 (Immutable)|可变对象 (Mutable)
| :---: | :---: | :---: |
常见类型|int、float、bool、str、tuple、frozenset|list、dict、set
修改行为|修改值会创建新对象，内存地址 id() 改变|原地修改内部元素，id() 保持不变
可哈希性|可哈希，可作为 dict 的键或 set 的元素|不可哈希，不能作为 dict 的键

元组能被修改吗?\
tuple虽然是不可变对象,但是它可以存可变对象list.\
不过需要注意的是修改list之后,tuple不可哈希

### is与==
==表示值是否相等
is表示两个变量是否指向同一个内存地址

### 赋值
- 直接赋值 b=a
- 浅拷贝:（copy.copy() / 切片 [:]）：新建外层容器，但内部嵌套的可变子对象仍共享引用。
- 深拷贝:内部嵌套全部复制.也就是说,改变子列表时,如果是浅拷贝就会有影响.

### 字典
平均查找、插入、删除时间复杂度均为 O(1)，通过开放寻址法解决哈希冲突。

## [1.2函数机制]{.yellow}

### *args 与 **kwargs
*args 将多余的位置参数打包为 tuple；\
**kwargs 将多余的关键字参数打包为 dict。
```python
def func(a, b, *args, **kwargs):
    print("必选参数:", a, b)
    print("*args 收到的多余位置参数 -> tuple:", args)
    print("**kwargs 收到的多余关键字参数 -> dict:", kwargs)


func(1, 2, 3, 4, x=10, y=20)
# 必选参数: 1 2
# *args 收到的多余位置参数 -> tuple: (3, 4)
# **kwargs 收到的多余关键字参数 -> dict: {'x': 10, 'y': 20}

```
反过来
```python
def add(x, y):
    return x + y

nums = (1, 2)
print(add(*nums))        # 3，等价于 add(1, 2)

kw = {"x": 10, "y": 5}
print(add(**kw))         # 15，等价于 add(x=10, y=5)

```
小结：\
*args：多余的位置参数打包成 tuple\
**kwargs：多余的关键字参数打包成 dict\
调用时 *列表/tuple、**字典 是解包，把内容摊开传进去


### 作用域（LEGB 规则）与闭包

;;;example 作用域
变量查找顺序：

Local（局部）→ Enclosing（闭包外层）→ Global（全局）→ Built-in（内置）。

修改闭包外层变量需用 nonlocal，修改全局变量需用 global。
;;;

;;;example 闭包
1.在外部函数内定义内部函数\
2.引用外部函数变量\
3.外部函数返回内部函数\
4.外部函数被调用

闭包为什么能保留外部变量:\
1.形成了变量捕获(内部引用外部变量)\
2.依赖python作用域链,保留了对外部变量的引用

闭包的作用:"保留状态","封装数据"\
装饰器(在不修改原函数前提下,增加额外功能)
数据封装,只暴露接口,内部隐藏
函数工厂(同一个函数内,给不同的参数不同的工具)

闭包问题:\
由于保留外部函数变量,所以容易内存泄露\
解决:\
及时回收
;;;























