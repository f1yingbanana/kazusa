// OpenClaw ships these entries without declarations; only what Kazusa reads.
declare module "openclaw/plugin-sdk/speech" {
  export interface SpeechProviderInfo {
    readonly id: string;
    readonly label: string;
    readonly defaultModel?: string;
    readonly models?: readonly string[];
    readonly voices?: readonly string[];
  }
  export function getSpeechProvider(
    id: string,
    cfg?: unknown,
  ): SpeechProviderInfo | undefined;
}

declare module "openclaw/plugin-sdk/tts-runtime" {
  export interface SpeechSynthesis {
    readonly success: boolean;
    readonly error?: string;
    readonly audioBuffer?: Buffer;
    readonly outputFormat?: string;
    readonly fileExtension?: string;
    readonly attempts?: readonly { readonly error?: string }[];
  }
  export function synthesizeSpeech(params: {
    text: string;
    cfg: unknown;
    prefsPath?: string;
    overrides?: { provider?: string };
    disableFallback?: boolean;
    timeoutMs?: number;
  }): Promise<SpeechSynthesis>;
}
