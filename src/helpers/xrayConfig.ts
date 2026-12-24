import { AppContract } from "@/contracts/app";
import { XrayInbound, XrayClientEntry } from "@/types/xray";

export type XrayNetwork = "tcp" | "xhttp" | "kcp";
export type XraySecurity = "reality" | "tls" | "none";

export type XrayInboundParams = {
  network: XrayNetwork;
  security: XraySecurity;
  transportProto: "tcp" | "udp";
  clientFlow: string;
  serverFlow: string;
  site: string;
  sni: string;
  fingerprint: string;
  alpn: string[];
};

export type BuildXrayClientConfigOptions = {
  serverHost: string;
  port: number;
  clientId: string;
  inbound: XrayInbound;
  params: XrayInboundParams;
  realityPublicKey?: string;
  realityShortId?: string;
  tlsPinnedPeerCertSha256?: string;
};

/**
 * Найти индекс основного VLESS inbound в конфиге Xray (пропуская служебный api inbound)
 */
export const findVlessInboundIndex = (inbounds: XrayInbound[]): number => {
  if (!inbounds.length) return -1;

  const vlessIndex = inbounds.findIndex(
    (inbound) => inbound?.protocol?.toLowerCase() === "vless",
  );
  if (vlessIndex >= 0) return vlessIndex;

  const nonApiIndex = inbounds.findIndex(
    (inbound) =>
      inbound?.protocol?.toLowerCase() !== "dokodemo-door" &&
      inbound?.tag !== "api",
  );

  return nonApiIndex >= 0 ? nonApiIndex : 0;
};

/**
 * Извлечь имя хоста из значения realitySettings.dest вида host:443
 */
const extractHostFromDest = (dest?: string): string => {
  const trimmed = (dest ?? "").trim();
  if (!trimmed) return "";

  const colonIndex = trimmed.lastIndexOf(":");
  return colonIndex > 0 ? trimmed.slice(0, colonIndex) : trimmed;
};

/**
 * Нормализовать значение uTLS fingerprint (заменяет устаревший Mozilla/5.0)
 */
const normalizeFingerprint = (fingerprint?: string): string => {
  const trimmed = (fingerprint ?? "").trim();

  if (!trimmed || trimmed.toLowerCase().includes("mozilla/5.0")) {
    return AppContract.Xray.DEFAULTS.FINGERPRINT;
  }

  return trimmed;
};

/**
 * Разобрать SHA-256 отпечаток сертификата из вывода openssl x509 -fingerprint -sha256
 */
export const parseTlsCertFingerprint = (output: string): string => {
  const match = output.match(/Fingerprint\s*=\s*([0-9a-fA-F:\s]+)/i);
  const raw = (match?.[1] ?? output).replace(/[:\s]/g, "").toLowerCase();

  return /^[0-9a-f]{64}$/.test(raw) ? raw : "";
};

/**
 * Определить параметры транспорта, безопасности и flow по серверному inbound Xray
 */
export const resolveXrayInboundParams = (
  inbound: XrayInbound,
): XrayInboundParams => {
  const stream = inbound.streamSettings;
  const rawNetwork = (stream?.network ?? "tcp").trim().toLowerCase();
  const network: XrayNetwork =
    rawNetwork === "xhttp" || rawNetwork === "kcp" ? rawNetwork : "tcp";

  const rawSecurity = (stream?.security ?? "reality").trim().toLowerCase();
  let security: XraySecurity =
    rawSecurity === "tls" || rawSecurity === "none" ? rawSecurity : "reality";

  // В Amnezia mKCP несовместим с REALITY и переключается на security=none
  if (network === "kcp" && security === "reality") {
    security = "none";
  }

  const transportProto: "tcp" | "udp" = network === "kcp" ? "udp" : "tcp";

  // Flow допустим только для raw/tcp с REALITY или TLS
  const supportsFlow =
    network === "tcp" && (security === "reality" || security === "tls");

  const existingClients: XrayClientEntry[] = [
    ...(Array.isArray(inbound.settings?.clients)
      ? inbound.settings.clients
      : []),
    ...(Array.isArray(inbound.settings?.clientsDisabled)
      ? inbound.settings.clientsDisabled
      : []),
  ];

  const clientWithExplicitFlow = existingClients.find(
    (client) => typeof client?.flow === "string",
  );

  const clientFlow = supportsFlow
    ? clientWithExplicitFlow !== undefined
      ? clientWithExplicitFlow.flow!.trim()
      : AppContract.Xray.DEFAULTS.FLOW
    : "";

  const serverFlow = clientFlow.endsWith("-udp443")
    ? clientFlow.slice(0, -"-udp443".length)
    : clientFlow;

  const reality = stream?.realitySettings;
  const tls = stream?.tlsSettings;

  const siteFromDest = extractHostFromDest(reality?.dest);
  const realitySni =
    reality?.serverNames?.[0]?.trim() || reality?.serverName?.trim() || "";
  const tlsSni = tls?.serverName?.trim() || "";

  const site =
    siteFromDest || realitySni || tlsSni || AppContract.Xray.DEFAULTS.SITE;
  const sni =
    security === "reality"
      ? realitySni || site
      : security === "tls"
        ? tlsSni || site
        : "";

  const fingerprint = normalizeFingerprint(
    security === "tls" ? tls?.fingerprint : reality?.fingerprint,
  );

  const alpn = Array.isArray(tls?.alpn)
    ? tls.alpn.map((item) => item.trim()).filter(Boolean)
    : [];

  return {
    network,
    security,
    transportProto,
    clientFlow,
    serverFlow,
    site,
    sni,
    fingerprint,
    alpn,
  };
};

/**
 * Собрать клиентскую JSON-конфигурацию Xray, совместимую с Amnezia Client 5.1.x
 */
export const buildXrayClientConfig = ({
  serverHost,
  port,
  clientId,
  inbound,
  params,
  realityPublicKey = "",
  realityShortId = "",
  tlsPinnedPeerCertSha256 = "",
}: BuildXrayClientConfigOptions): Record<string, unknown> => {
  const user: Record<string, unknown> = {
    id: clientId,
    encryption: "none",
  };

  if (params.clientFlow) {
    user.flow = params.clientFlow;
  }

  const streamSettings: Record<string, unknown> = {
    network: params.network,
    security: params.security,
  };

  if (params.security === "reality") {
    streamSettings.realitySettings = {
      fingerprint: params.fingerprint,
      serverName: params.sni,
      publicKey: realityPublicKey,
      shortId: realityShortId,
      spiderX: "",
    };
  } else if (params.security === "tls") {
    const tlsSettings: Record<string, unknown> = {
      serverName: params.sni,
    };

    if (params.alpn.length) {
      tlsSettings.alpn = params.alpn;
    }

    // В Amnezia для mKCP + TLS uTLS fingerprint не выставляется
    if (params.network !== "kcp") {
      tlsSettings.fingerprint = params.fingerprint;
    }

    if (tlsPinnedPeerCertSha256) {
      tlsSettings.pinnedPeerCertSha256 = tlsPinnedPeerCertSha256;
    }

    streamSettings.tlsSettings = tlsSettings;
  }

  if (params.network === "xhttp" && inbound.streamSettings?.xhttpSettings) {
    streamSettings.xhttpSettings = {
      ...inbound.streamSettings.xhttpSettings,
    };
  }

  if (params.network === "kcp" && inbound.streamSettings?.kcpSettings) {
    streamSettings.kcpSettings = {
      ...inbound.streamSettings.kcpSettings,
    };
  }

  return {
    log: {
      loglevel: "error",
    },
    inbounds: [
      {
        listen: "127.0.0.1",
        port: AppContract.Xray.DEFAULTS.LOCAL_PORT,
        protocol: "socks",
        settings: {
          udp: true,
        },
      },
    ],
    outbounds: [
      {
        protocol: "vless",
        settings: {
          vnext: [
            {
              address: serverHost || AppContract.Xray.DEFAULTS.SITE,
              port,
              users: [user],
            },
          ],
        },
        streamSettings,
      },
    ],
  };
};
