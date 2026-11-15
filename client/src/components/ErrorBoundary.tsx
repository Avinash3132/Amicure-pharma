/**
 * Error Boundary (V1-101)
 *
 * Catches rendering errors and displays a recovery UI.
 */

import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { BrandLogo } from "./BrandLogo";
import { STRINGS } from "@/constants/strings";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary] Caught error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      return (
        <div className="min-h-screen flex items-center justify-center bg-background px-4">
          <div className="text-center max-w-sm animate-fade-in">
            <div className="mb-6">
              <BrandLogo size="lg" className="justify-center" />
            </div>
            <h1 className="font-heading text-2xl font-bold text-foreground mb-2">
              Something went wrong
            </h1>
            <p className="text-muted-foreground mb-1">{STRINGS.ERROR_GENERIC}</p>
            {import.meta.env.DEV && this.state.error && (
              <pre className="mt-3 text-left text-xs bg-muted rounded-md p-3 overflow-auto max-h-32 text-danger">
                {this.state.error.message}
              </pre>
            )}
            <button
              className="btn-primary mt-6"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
            >
              {STRINGS.RETRY}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
