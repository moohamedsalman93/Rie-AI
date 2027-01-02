# GitNexus

This checkout is indexed as `Rie-AI-local`. Pass that name as the MCP
`repo` argument. The `Rie-AI` entry points to a separate checkout.

From this directory on Windows, refresh the index after source changes with
`scripts\rie-gitnexus.cmd analyze --index-only --name Rie-AI-local`.
Use `--force` if uncommitted edits are missing. The local index stays out of Git.
