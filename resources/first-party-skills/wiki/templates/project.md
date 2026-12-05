# Wiki Schema (Project)

本项目知识库用于沉淀架构设计、模块边界、接口契约、运维/排障记录与关键业务决议（默认位于 `<项目>/.agent/wiki/`，可随 Git 共享）。

## Recommended Sections

- **Architecture & Decisions**：系统边界、模块职责、关键 ADR 与权衡背景。
- **Modules & Contracts**：核心模块说明、数据契约、命令与配置约定。
- **Operations & Pitfalls**：已知坑位、排障步骤、环境依赖与发布清单。
- **Meeting & Requirement Notes**：经确认的产品/需求决议，注明日期与依据。

## Project-Specific Rules

- 严禁写入任何 API Key、密码、访问 Token 或私密凭据（只能按环境变量名提及）。
- 保留精确命令、路径、端口、版本号与约束条件，不改写为模糊散文。
- 代码或决议变更覆盖旧事实时，保留关键演进说明与生效时间，避免静默丢失上下文。
