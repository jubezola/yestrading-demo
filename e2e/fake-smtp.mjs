// SMTP falso para o E2E do SaaS: recebe os e-mails do servidor (porta 4327) e os expõe em
// HTTP (porta 4326, GET /messages) para o teste abrir os links de confirmação e de senha.
import http from 'node:http';
import { SMTPServer } from 'smtp-server';

const smtpPort = Number(process.env.FAKE_SMTP_PORT ?? 4327);
const httpPort = Number(process.env.FAKE_SMTP_HTTP_PORT ?? 4326);
const messages = [];

new SMTPServer({
  authOptional: true,
  disabledCommands: ['STARTTLS'],
  onData(stream, session, cb) {
    let raw = '';
    stream.on('data', (c) => (raw += c.toString()));
    stream.on('end', () => {
      // corpo em quoted-printable: desfaz as quebras "=\r\n" e os "=3D"
      const body = raw
        .replace(/=\r?\n/g, '')
        .replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      messages.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: body });
      cb();
    });
  },
}).listen(smtpPort, '127.0.0.1');

http
  .createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url === '/messages' ? messages : { ok: true }));
  })
  .listen(httpPort, '127.0.0.1', () => console.log(`smtp falso em ${smtpPort} (http ${httpPort})`));
