import nodemailer, { type Transporter } from 'nodemailer';

/**
 * E-mail transacional do modo SaaS (confirmar endereço, redefinir senha) por SMTP genérico:
 * serve para qualquer provedor (Resend, Amazon SES, Brevo, Postmark, Gmail com senha de app…).
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(m: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  /** `smtps://usuario:senha@smtp.exemplo.com:465` (TLS) ou `smtp://...:587` (STARTTLS). */
  url: string;
  /** Remetente: `YeStrading <nao-responda@exemplo.com>`. */
  from: string;
}

export function smtpFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const url = env.YES_SMTP_URL?.trim();
  const from = env.YES_MAIL_FROM?.trim();
  return url && from ? { url, from } : null;
}

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter;

  constructor(private readonly cfg: SmtpConfig) {
    this.transport = nodemailer.createTransport(cfg.url);
  }

  async send(m: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.cfg.from,
      to: m.to,
      subject: m.subject,
      text: m.text,
    });
  }
}

/** Textos dos e-mails (português válido no Brasil e em Portugal). */
export const MAIL = {
  verify: (name: string, link: string): Omit<MailMessage, 'to'> => ({
    subject: 'Confirme o seu e-mail no YeStrading',
    text: [
      `Olá, ${name}.`,
      '',
      'Para confirmar este endereço de e-mail na sua conta do YeStrading, abra o link abaixo (vale por 48 horas):',
      '',
      link,
      '',
      'Se não foi você que criou a conta, ignore esta mensagem.',
    ].join('\n'),
  }),
  reset: (name: string, link: string): Omit<MailMessage, 'to'> => ({
    subject: 'Redefinir a senha do YeStrading',
    text: [
      `Olá, ${name}.`,
      '',
      'Recebemos um pedido para redefinir a senha da sua conta. Para escolher uma senha nova, abra o link abaixo (vale por 1 hora e só pode ser usado uma vez):',
      '',
      link,
      '',
      'Se não foi você, ignore esta mensagem: a sua senha atual continua valendo.',
    ].join('\n'),
  }),
};
