// Ollama falso para o E2E ("análise do coach com LLM mockado"): 1º turno pede a ferramenta
// get_trade; 2º turno responde citando só números que vieram da ferramenta.
import http from 'node:http';

const port = Number(process.env.FAKE_OLLAMA_PORT ?? 4322);

http
  .createServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'modelo-e2e' }] }));
      return;
    }
    if (req.url !== '/api/chat') {
      res.writeHead(404).end();
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      const tool = [...body.messages].reverse().find((m) => m.role === 'tool');
      let lines;
      if (tool) {
        const t = JSON.parse(tool.content);
        const text = t.error
          ? `Não encontrei o trade: ${t.error}`
          : `No ${t.tradeId}, a entrada foi às ${t.entryTime} e o resultado ficou em ${t.net}.`;
        lines = [
          { message: { content: text } },
          { done: true, prompt_eval_count: 120, eval_count: 30 },
        ];
      } else {
        lines = [
          {
            message: {
              content: '',
              tool_calls: [{ function: { name: 'get_trade', arguments: { trade: 'T1' } } }],
            },
          },
          { done: true, prompt_eval_count: 80, eval_count: 10 },
        ];
      }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.end(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`ollama falso em ${port}`));
