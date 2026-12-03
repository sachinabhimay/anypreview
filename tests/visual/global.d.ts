export {};
declare global {
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
    __edit: { saved: string[]; savedBase64: string[]; statuses: string[]; changes: string[]; failSaves: number };
  }
}
