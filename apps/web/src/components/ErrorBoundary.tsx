import { Component, type ReactNode } from 'react';

interface Props {
  label: string;
  children: ReactNode;
}

/** Isola falhas de um painel: o resto do terminal continua funcionando. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error) {
    console.error(`[YeStrading] erro no painel ${this.props.label}`, error);
  }

  override render() {
    if (this.state.error) {
      return (
        <section role="alert" className="rounded border border-down/60 bg-panel p-3 text-sm">
          <p className="text-down">
            O painel {this.props.label} falhou: {this.state.error.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="mt-2 rounded border border-line px-2.5 py-1 text-xs hover:bg-raised"
          >
            Recarregar o painel
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}
