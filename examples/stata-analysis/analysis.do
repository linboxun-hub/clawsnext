* ============================================================
* analysis.do — ClawsNext Stata 面板模板
*
* 用法：右侧 Stata 面板选这个文件 + 设好工作目录 → ▶ 运行。
* 跑完后「产物」tab 里会出现：
*   results\table1.html       回归表格（xml_tab 原生格式）
*   results\fig_scatter.svg   散点图 + 拟合线（SVG 矢量）
*   results\run.smcl          完整会话日志（可 translate 成 HTML）
*
* 设计原则：
* 1. 只跨版本通用命令 —— xml_tab（12+ 内置）、graph export svg（12+）、
*    translate。不依赖 esttab（要 ssc install，多一层联网依赖）。
* 2. set more off —— 批处理模式不分页，否则长输出会把进程卡住。
* 3. 所有导出走 results\ 相对目录 —— 面板只扫这个目录，产物不会污染数据目录。
* ============================================================

clear all
set more off

* ── 日志 ────────────────────────────────────────────────────
capture mkdir results
log using "results\run.smcl", replace

* ── 数据与回归 ──────────────────────────────────────────────
* 例：工资对教育/工龄/任期/性别/工会的 OLS，两列模型
* use "data\wage.dta", clear

* —— 演示数据（没有 wage.dta 时用这行生成一份，有就注释掉）——
clear
set obs 500
gen educ    = 12 + rnormal(0, 3.1)
gen exper   = rnormal(8, 4.5)
gen tenure  = rnormal(4, 3.2)
gen female  = runiform() < 0.45
gen union   = runiform() < 0.35
gen wage    = -2.87 + 0.841*educ + 0.193*exper + 0.419*tenure ///
            - 1.733*female + 0.946*union + rnormal(0, 4.6)
save "data\wage.dta", replace
* ————————————————————————————————————————————————

regress wage educ exper tenure
est store m1

regress wage educ exper tenure female union
est store m2

* ── 导出 1：回归表格 → HTML（xml_tab，Stata 12+ 内置）──
* 多模型并排，系数带星号，标准误括号内——Stata 原生表格观感
xml_tab m1 m2 using "results\table1.html", replace

* ── 导出 2：图 → SVG（矢量，面板渲染最清晰）─────────────
graph twoway (scatter wage educ) (lfit wage educ), ///
    title("教育与工资：散点图与拟合线")            ///
    subtitle("N = 500")                            ///
    ytitle("hourly wage (yuan)")                   ///
    xtitle("years of education")                   ///
    saving("results\fig_scatter.svg", replace)

* ── 日志收尾 ────────────────────────────────────────────────
log close

* ── 可选：整份会话日志转 HTML（Stata 原生观感的完整结果页）──
* translate "results\run.smcl" "results\run.html", replace

display _n "—— 运行完成：产物在 results\ 目录 ——"
