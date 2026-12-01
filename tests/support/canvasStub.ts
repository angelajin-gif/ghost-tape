// jsdom has no canvas. This installs a recording 2D context on `HTMLCanvasElement.prototype`, so
// views that draw can run in jsdom. It draws nothing; it only counts calls.

export interface CanvasStub {
  /** Calls per method name, over every canvas. */
  readonly calls: Map<string, number>;
  restore(): void;
}

export function stubCanvasContext(): CanvasStub {
  const calls = new Map<string, number>();
  const original = HTMLCanvasElement.prototype.getContext;
  const makeContext = (): unknown => {
    const store: Record<string, unknown> = {};
    return new Proxy(store, {
      get(target, key: string) {
        if (key in target) return target[key];
        return (): undefined => {
          calls.set(key, (calls.get(key) ?? 0) + 1);
          return undefined;
        };
      },
      set(target, key: string, value) {
        target[key] = value;
        return true;
      },
    });
  };
  HTMLCanvasElement.prototype.getContext = ((): unknown => makeContext()) as typeof HTMLCanvasElement.prototype.getContext;
  return {
    calls,
    restore() {
      HTMLCanvasElement.prototype.getContext = original;
    },
  };
}
