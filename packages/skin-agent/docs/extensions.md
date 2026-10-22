# 扩展

保留 Pi 的扩展机制：事件、工具、命令、快捷键、供应商和界面集成。

全局扩展放在 `~/.skin/agent/extensions/`，项目扩展放在 `.skin/extensions/`；支持 `settings.json` 的 `extensions` 字段和 `skin --extension <路径>`。项目代码沿用信任机制，`--no-extensions` 禁用自动发现。

包资源可用 `skin install <来源>`、`skin list`、`skin remove <来源>`、`skin config` 管理，修改后 `/reload`。

内置 `skin` 提供业务工具；`mcp` 提供服务接入；`tool-search` 提供按需发现；`llama.cpp` 保留本地模型集成。`-builtin:mcp` 等配置可停用可选内置扩展。代码沙箱扩展已删除。

工具事件统一使用通用 `toolName`、`input`、`content` 和 `details`，不再导出 read/bash/edit 等编程工具的专用事件类型或工厂。常规工具发现、嵌套调用与结果渲染仍可使用。

扩展是用户配置的本地代码，可注册额外能力。配置应指向可信来源；模型不能借助已移除的内置工具自行安装或编写扩展。
