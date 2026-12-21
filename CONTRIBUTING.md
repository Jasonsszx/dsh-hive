# 贡献

欢迎提交 issue 与 pull request。

- 提交前请运行 `node --test --test-isolation=none test/*.test.mjs` 和 `node --check` 系列检查。
- 涉及数据格式的改动请同时更新 `lib/store.js` 的归一化逻辑与 README 的「边界」。
- 本仓库是 DSH 的本地插件，不引入外部依赖；请保持 `client.js` 无构建步骤可直接加载。

## 本地调试

1. 把仓库目录放到 DSH profile 的 `node_modules/@local/dsh-hive/`，或在 profile 的 `cordis.patch.yml` 里指向本地路径。
2. 修改 `client.js` 后在 DSH 页面刷新即可看到；修改 `lib/` 或 `index.js` 需要重启 DSH。
