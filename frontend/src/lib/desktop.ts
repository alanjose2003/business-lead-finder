/** The desktop (Electron) app exposes `window.desktop` through its preload script. In a normal browser it is undefined. */
export type Bounds = { x: number; y: number; width: number; height: number };

export type BrowserTab = {
  id: number; title: string; url: string; loading: boolean; canGoBack: boolean; canGoForward: boolean;
  favicon: string; secure: "secure" | "insecure" | "none"; error: string; unread: number;
};
export type BrowserState = { activeId: number | null; tabs: BrowserTab[] };

export interface DesktopBridge {
  isDesktop: true;
  /** Google sign-in in the user's own browser (Google refuses sign-in inside embedded windows). Resolves with the Google ID token. */
  signIn(clientId: string): Promise<string>;
  browser: {
    open(bounds: Bounds): Promise<void>;
    hide(): Promise<void>;
    getState(): Promise<BrowserState>;
    newTab(url?: string): Promise<number | null>;
    closeTab(id: number): Promise<void>;
    activate(id: number): Promise<void>;
    go(id: number, input: string): Promise<void>;
    back(id: number): Promise<void>;
    forward(id: number): Promise<void>;
    reload(id: number): Promise<void>;
    stop(id: number): Promise<void>;
    home(id: number): Promise<void>;
    onState(cb: (state: BrowserState) => void): () => void;
  };
}

declare global {
  interface Window { desktop?: DesktopBridge }
}

export const desktop: DesktopBridge | undefined = typeof window !== "undefined" ? window.desktop : undefined;
