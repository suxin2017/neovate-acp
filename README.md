# @neovate/acp

WIP: 为 Neovate Code 实现的 Agent Client Protocol (ACP) 支持。

## 安装

```bash
npm install @neovate/acp
```

## 构建

```bash
npm run build
```

## 使用

目前配置得先用neovate /login 配置下apikey，这个插件才能读取

在支持 ACP 的客户端配置文件中添加：

```json
"agent_servers": {
  "Neovate Agent": {
    "favorite_models": [],
    "type": "custom",
    "command": "node",
    "args": ["/path/to/neovate-code-acp/dist/index.mjs"]
  }
}
```

将 `/path/to/neovate-code-acp` 替换为实际的项目路径。

## License

MIT
