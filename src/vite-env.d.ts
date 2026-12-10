/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the S5-GW-015 gateway API. The only place the origin may come from. */
  readonly VITE_GW_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
