export type CspMode = "enforce" | "report-only" | false;
export function normalizeOrigin(value: unknown): string | null;
export function inlineScriptHashes(html: string): string[];
export function appCsp(options?: {
  aiFrameOrigin?: string;
  scriptHashes?: string[];
}): string;
export function appHeaders(options?: {
  aiFrameOrigin?: string;
  scriptHashes?: string[];
  csp?: CspMode;
}): Record<string, string>;
export function aiFrameCsp(options?: { appOrigin?: string }): string;
export function aiFrameHeaders(options?: {
  appOrigin?: string;
  csp?: boolean;
}): Record<string, string>;
export function headersFile(headers: Record<string, string>): string;
export function cspModeFromEnv(
  env?: Record<string, string | undefined>
): CspMode;
