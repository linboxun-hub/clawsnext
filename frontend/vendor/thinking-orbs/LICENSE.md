# thinking-orbs

来源：npm 包 `thinking-orbs`（MIT © Jakub Antalik）
vendored 自 StatG 项目的 design_preview（与上游 Nuphus 无关）

- `index-B8WsUNf5.js` —— 引擎实现（ES module，导出 MODE_DRAWS / MODE_FRAMES /
  STATE_TO_MODE / finalizeFrame / makeProj / paint / paintFrame / paintLines /
  radiusScale / resolvePreset）
- `thinking-orbs.engine.es.js` —— re-export 门面（供 index.html 以 <script type="module"> 引入）

用途：思考球动画（画完后用 globalCompositeOperation="source-in" + 品牌色整块填充做单色化）。
许可：MIT，见 https://www.npmjs.com/package/thinking-orbs
