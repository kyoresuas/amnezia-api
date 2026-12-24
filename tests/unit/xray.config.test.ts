import {
  buildXrayClientConfig,
  findVlessInboundIndex,
  parseTlsCertFingerprint,
  resolveXrayInboundParams,
} from "@/helpers/xrayConfig";
import { XrayInbound } from "@/types/xray";
import { describe, expect, it } from "vitest";

/**
 * Тестирование разбора и сборки конфигурации Xray
 */
describe("xrayConfig", () => {
  // Тестирование поиска основного VLESS inbound при наличии api inbound
  it("finds the VLESS inbound even when the API inbound comes first", () => {
    const inbounds: XrayInbound[] = [
      { protocol: "dokodemo-door", tag: "api", port: 10085 },
      { protocol: "vless", port: 443 },
    ];

    expect(findVlessInboundIndex(inbounds)).toBe(1);
    expect(findVlessInboundIndex([{ port: 443 }])).toBe(0);
    expect(findVlessInboundIndex([])).toBe(-1);
  });

  // Тестирование разбора отпечатка TLS-сертификата из вывода openssl
  it("parses a SHA-256 certificate fingerprint from openssl output", () => {
    const hex = "ab".repeat(32);
    const formatted = hex.toUpperCase().match(/.{2}/g)!.join(":");

    expect(parseTlsCertFingerprint(`sha256 Fingerprint=${formatted}\n`)).toBe(
      hex,
    );
    expect(parseTlsCertFingerprint("not-a-fingerprint")).toBe("");
  });

  // Тестирование параметров XHTTP + REALITY без flow
  it("disables flow and preserves xhttpSettings for XHTTP + REALITY", () => {
    const inbound: XrayInbound = {
      protocol: "vless",
      port: 443,
      settings: { clients: [] },
      streamSettings: {
        network: "xhttp",
        security: "reality",
        realitySettings: {
          dest: "www.microsoft.com:443",
          serverNames: ["www.microsoft.com"],
          shortIds: ["deadbeef"],
        },
        xhttpSettings: {
          host: "www.googletagmanager.com",
          path: "/tunnel",
          mode: "stream-one",
        },
      },
    };

    const params = resolveXrayInboundParams(inbound);
    const clientConfig = buildXrayClientConfig({
      serverHost: "vpn.example.com",
      port: 443,
      clientId: "client-uuid",
      inbound,
      params,
      realityPublicKey: "pub-key",
      realityShortId: "deadbeef",
    });

    expect(params).toMatchObject({
      network: "xhttp",
      security: "reality",
      transportProto: "tcp",
      clientFlow: "",
      serverFlow: "",
      site: "www.microsoft.com",
      sni: "www.microsoft.com",
    });

    const outbound = (
      clientConfig.outbounds as Record<string, unknown>[]
    )[0] as {
      settings: { vnext: { users: Record<string, unknown>[] }[] };
      streamSettings: Record<string, unknown>;
    };

    expect(outbound.settings.vnext[0].users[0]).toEqual({
      id: "client-uuid",
      encryption: "none",
    });
    expect(outbound.streamSettings).toMatchObject({
      network: "xhttp",
      security: "reality",
      xhttpSettings: {
        host: "www.googletagmanager.com",
        path: "/tunnel",
        mode: "stream-one",
      },
      realitySettings: {
        fingerprint: "firefox",
        serverName: "www.microsoft.com",
        publicKey: "pub-key",
        shortId: "deadbeef",
        spiderX: "",
      },
    });
  });

  // Тестирование параметров TLS с привязкой отпечатка сертификата
  it("builds TLS client settings with ALPN and pinned certificate SHA-256", () => {
    const pin = "cd".repeat(32);
    const inbound: XrayInbound = {
      protocol: "vless",
      port: 8443,
      settings: {
        clients: [{ id: "existing", flow: "xtls-rprx-vision-udp443" }],
      },
      streamSettings: {
        network: "tcp",
        security: "tls",
        tlsSettings: {
          serverName: "cdn.example.com",
          alpn: ["h2", "http/1.1"],
          fingerprint: "Mozilla/5.0",
        },
      },
    };

    const params = resolveXrayInboundParams(inbound);
    const clientConfig = buildXrayClientConfig({
      serverHost: "vpn.example.com",
      port: 8443,
      clientId: "client-uuid",
      inbound,
      params,
      tlsPinnedPeerCertSha256: pin,
    });

    expect(params).toMatchObject({
      network: "tcp",
      security: "tls",
      transportProto: "tcp",
      clientFlow: "xtls-rprx-vision-udp443",
      serverFlow: "xtls-rprx-vision",
      fingerprint: "firefox",
      sni: "cdn.example.com",
    });

    const outbound = (
      clientConfig.outbounds as Record<string, unknown>[]
    )[0] as {
      streamSettings: Record<string, unknown>;
    };

    expect(outbound.streamSettings).toEqual({
      network: "tcp",
      security: "tls",
      tlsSettings: {
        serverName: "cdn.example.com",
        alpn: ["h2", "http/1.1"],
        fingerprint: "firefox",
        pinnedPeerCertSha256: pin,
      },
    });
  });

  // Тестирование mKCP: UDP-транспорт, сброс REALITY в none и перенос kcpSettings
  it("uses UDP and clears flow and REALITY for mKCP inbounds", () => {
    const inbound: XrayInbound = {
      protocol: "vless",
      port: 443,
      settings: { clients: [] },
      streamSettings: {
        network: "kcp",
        security: "reality",
        kcpSettings: {
          tti: 50,
          mtu: 1350,
          uplinkCapacity: 5,
          downlinkCapacity: 20,
          cwndMultiplier: 1,
        },
      },
    };

    const params = resolveXrayInboundParams(inbound);
    const clientConfig = buildXrayClientConfig({
      serverHost: "vpn.example.com",
      port: 443,
      clientId: "client-uuid",
      inbound,
      params,
    });

    expect(params).toMatchObject({
      network: "kcp",
      security: "none",
      transportProto: "udp",
      clientFlow: "",
      serverFlow: "",
    });

    const outbound = (
      clientConfig.outbounds as Record<string, unknown>[]
    )[0] as {
      streamSettings: Record<string, unknown>;
    };

    expect(outbound.streamSettings).toEqual({
      network: "kcp",
      security: "none",
      kcpSettings: inbound.streamSettings?.kcpSettings,
    });
  });
});
