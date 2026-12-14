import { describe, expect, it } from 'vitest';
import { detectLocale, localize } from './i18n';

describe('i18n pt-BR / pt-PT', () => {
  it('detecta pelo navegador', () => {
    expect(detectLocale(['pt-PT', 'en'])).toBe('pt-PT');
    expect(detectLocale(['pt-BR'])).toBe('pt-BR');
    expect(detectLocale(['pt'])).toBe('pt-BR');
    expect(detectLocale(['en-US', 'pt-pt'])).toBe('pt-PT');
    expect(detectLocale(['fr'])).toBe('pt-BR');
  });

  it('adapta o vocabulário mantendo maiúsculas', () => {
    expect(localize('Configurações', 'pt-PT')).toBe('Definições');
    expect(localize('Salvar plano', 'pt-PT')).toBe('Guardar plano');
    expect(localize('Usuário ou senha inválidos.', 'pt-PT')).toBe(
      'Utilizador ou palavra-passe inválidos.',
    );
    expect(localize('Abrir pregão', 'pt-PT')).toBe('Abrir sessão');
    expect(localize('Zerar posição', 'pt-PT')).toBe('Fechar posição');
    expect(localize('Fatos primeiro: os números vêm do motor', 'pt-PT')).toBe(
      'Factos primeiro: os números vêm do motor',
    );
    expect(localize('Importar arquivo CSV', 'pt-PT')).toBe('Importar ficheiro CSV');
  });

  it('não mexe em partes de palavras, códigos nem em pt-BR', () => {
    expect(localize('salvamento, telefone, timestamp, sometime, fatorial', 'pt-PT')).toBe(
      'salvamento, telefone, timestamp, sometime, fatorial',
    );
    expect(localize('Configurações', 'pt-BR')).toBe('Configurações');
  });

  it('pregão → sessão com concordância do determinante e do adjetivo', () => {
    expect(localize('Abrir um pregão simulado', 'pt-PT')).toBe('Abrir uma sessão simulada');
    expect(localize('Pregão encerrado', 'pt-PT')).toBe('Sessão encerrada');
    expect(localize('Encerre o pregão antes de importar.', 'pt-PT')).toBe(
      'Encerre a sessão antes de importar.',
    );
    expect(localize('5 pregões sem nenhuma violação; Próximo pregão', 'pt-PT')).toBe(
      '5 sessões sem nenhuma violação; Próxima sessão',
    );
    expect(localize('Antes da zeragem', 'pt-PT')).toBe('Antes da liquidação automática');
  });

  it('é idempotente (o adaptador pode passar várias vezes no mesmo texto)', () => {
    const s = 'Salvar o registro do usuário no pregão; zerar e baixar o arquivo.';
    const once = localize(s, 'pt-PT');
    expect(once).toBe(
      'Guardar o registo do utilizador na sessão; fechar e descarregar o ficheiro.',
    );
    expect(localize(once, 'pt-PT')).toBe(once);
  });
});
