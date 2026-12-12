@echo off
rem Conduit Studio's MCP bridge under Conduit's own executable, for agents that drop their config's env
rem (the Codex app's Work chats): it sets ELECTRON_RUN_AS_NODE itself. Conduit.exe is one folder up.
set ELECTRON_RUN_AS_NODE=1
"%~dp0..\Conduit.exe" "%~dp0studio-mcp.js" %*
