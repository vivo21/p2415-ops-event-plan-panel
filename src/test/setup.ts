/**
 * Vitest setup.
 *
 * jsdom lacks a few browser APIs TDesign's components touch. They are stubbed
 * here rather than worked around inside the components, so the components under
 * test stay production-only code.
 */
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
// rAF 覆盖必须在任何组件代码之前装载（见 raf.ts 注释）。
import "./raf";

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: () => false
    }) as unknown as MediaQueryList;
}

if (!("ResizeObserver" in globalThis)) {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

if (!("IntersectionObserver" in globalThis)) {
  class IntersectionObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
    root = null;
    rootMargin = "0px";
    thresholds: number[] = [];
  }
  globalThis.IntersectionObserver =
    IntersectionObserverStub as unknown as typeof IntersectionObserver;
}

// Object URLs are used by the CSV download path; jsdom's implementation is
// absent, and the export test needs a stable string to assert against.
if (!URL.createObjectURL) {
  let counter = 0;
  URL.createObjectURL = () => `blob:mock-${++counter}`;
  URL.revokeObjectURL = () => {};
}

afterEach(() => {
  cleanup();
});
