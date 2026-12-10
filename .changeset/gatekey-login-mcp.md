---
"@rubrica/mcp": minor
---

O conector de IA e o `rubrica mcp` funcionam em sites com login pelo GateKey. No conector online, a cada mensagem o papel da pessoa é conferido no GateKey (com cache curto) e quem foi suspenso ou perdeu o acesso deixa de usar as ferramentas. No MCP local, o `rubrica mcp login` entra pelo navegador, na página do GateKey, em vez de pedir senha no terminal. No modo senha nada muda.
