export const IMPORT_TOOLS = ['sarif', 'zap', 'nuclei', 'nmap', 'nessus', 'openvas', 'burp', 'trivy', 'testssl', 'table'] as const;
export type ImportTool = (typeof IMPORT_TOOLS)[number];

export const IMPORT_BYTES = 100 * 1024 * 1024;
export const IMPORT_FINDINGS = 5_000;

export type Rating = 'critical' | 'high' | 'medium' | 'low' | 'info';
export const RATINGS: readonly Rating[] = ['critical', 'high', 'medium', 'low', 'info'];

export const LEFT_OUT = 'skip';
