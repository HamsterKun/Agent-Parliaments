import type { ParliamentsApi } from '../shared/ipc';

declare global {
  interface Window {
    parliaments: ParliamentsApi;
  }
}

export {};
