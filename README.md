# Stable Fluids 网页版

**在线试玩：<https://rose-mys.github.io/stable-fluids-web/>**

用鼠标在画面上拖，就能搅出彩色烟雾。这是对 Jos Stam 的论文《Stable Fluids》（SIGGRAPH 1999，[PDF](https://www.dgp.toronto.edu/public_user/stam/reality/Research/pdf/ns.pdf)）的复现，只参照论文本身写成，纯 HTML + JavaScript，不用装任何东西。

![截图](docs/screenshot.png)

## 论文在做什么

把画面切成 128×128 个小格子，每格记两样东西：「风往哪吹」和「有多少烟」。每一帧按 4 步更新：

![四步示意](docs/four-steps.png)

1. **加力**：鼠标推了一把
2. **搬运**：烟和风顺着风走。论文的发明在这一步：不是把烟往前推，而是「倒着找」这一格的烟一步之前在哪里，所以时间步再大也不会炸
3. **扩散**：变糊、变慢（隐式解法）
4. **去掉挤压**：流体不能被压缩，只好绕开、转出漩涡（解一个泊松方程）

打开页面上的「单步模式」，每按一次「下一步」只走其中一步，可以亲眼看到每一步在做什么。

## 文件

| 文件 | 内容 |
|---|---|
| `src/solver.js` | 流体求解器（只做计算，不碰网页） |
| `src/render.js` | 把烟画到画布上，可选风向箭头 |
| `src/ui.js`、`index.html`、`style.css` | 鼠标交互、按钮、滑块、单步模式 |
| `tests/solver.test.js` | 7 条测试：搬运不产生新极值、投影减小散度、大时间步不炸等。运行：`node tests/solver.test.js` |

网址末尾加 `?demo&arrows` 会自动搅动 3 秒并显示风向箭头。

## English

An interactive browser reproduction of Jos Stam's *Stable Fluids* (SIGGRAPH 1999), written from the paper alone: semi-Lagrangian advection with RK2 backtracing, implicit diffusion and a Gauss-Seidel pressure projection on a 128×128 cell-centred grid with solid walls. Drag to stir the smoke; toggle step mode to watch the four stages one at a time. Plain HTML + JavaScript, no dependencies.

## License

MIT
