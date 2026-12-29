#!/usr/bin/env node
// Dies the way a Python server written for mcp 1.x does when mcp 2.x is
// installed. The last line is the SDK's own message, word for word.
console.error('Traceback (most recent call last):')
console.error('  File "server.py", line 1, in <module>')
console.error('    from mcp.server.fastmcp import FastMCP')
console.error("ModuleNotFoundError: No module named 'mcp.server.fastmcp'. This is mcp 2.x, where FastMCP was renamed to MCPServer (from mcp.server.mcpserver import MCPServer) and other APIs changed; see the migration guide at https://py.sdk.modelcontextprotocol.io/v2/migration/#fastmcp-renamed-to-mcpserver or pin 'mcp<2' to keep running v1 code.")
process.exit(1)
