export {};
declare global {
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
  }
}
