/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Where people download the Windows desktop app (e.g. a GitHub release link). Optional. */
  readonly VITE_DESKTOP_DOWNLOAD_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
