import type { RunOptions } from "@/types/amnezia";
import type { CommandResult } from "@/types/shared";

export interface IXrayConnection {
  run(cmd: string, options?: RunOptions): Promise<CommandResult>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  readServerConfig(): Promise<string>;
  writeServerConfig(content: string): Promise<void>;
  restartContainer(): Promise<void>;
}

export type XrayClientEntry = {
  id?: string;
  email?: string;
  flow?: string;
  username?: string;
  expiresAt?: number | null;
};

export type XrayRealitySettings = {
  dest?: string;
  privateKey?: string;
  serverName?: string;
  serverNames?: string[];
  shortIds?: string[];
  fingerprint?: string;
};

export type XrayTlsSettings = {
  serverName?: string;
  alpn?: string[];
  fingerprint?: string;
  certificates?: {
    certificateFile?: string;
    keyFile?: string;
  }[];
};

export type XrayStreamSettings = {
  network?: string;
  security?: string;
  realitySettings?: XrayRealitySettings;
  tlsSettings?: XrayTlsSettings;
  xhttpSettings?: Record<string, unknown>;
  kcpSettings?: Record<string, unknown>;
};

export type XrayInbound = {
  port?: number;
  protocol?: string;
  tag?: string;
  settings?: {
    clients?: XrayClientEntry[];
    clientsDisabled?: XrayClientEntry[];
  };
  streamSettings?: XrayStreamSettings;
};

export type XrayServerConfig = {
  inbounds?: XrayInbound[];
};
