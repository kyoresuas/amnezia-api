import {
  IXrayConnection,
  XrayClientEntry,
  XrayServerConfig,
} from "@/types/xray";
import {
  buildXrayClientConfig,
  findVlessInboundIndex,
  parseTlsCertFingerprint,
  resolveXrayInboundParams,
} from "@/helpers/xrayConfig";
import { randomUUID } from "crypto";
import { APIError } from "@/utils/APIError";
import appConfig from "@/constants/appConfig";
import { AppContract } from "@/contracts/app";
import { XrayBackupData } from "@/types/server";
import { TimeContract } from "@/contracts/time";
import { encodeVpnConfig } from "@/helpers/encodeVpnConfig";
import { TrafficStats, CreateClientResult } from "@/types/clients";
import { ClientPeer, PeerStatus, ClientRecord } from "@/types/clients";
import { Protocol, ClientErrorCode, ServerErrorCode } from "@/types/shared";

/**
 * Сервис для работы с Xray
 */
export class XrayService {
  static key = "xrayService";

  constructor(private xray: IXrayConnection) {}

  /**
   * Экспортировать данные Xray для резервной копии
   */
  async exportBackup(): Promise<XrayBackupData> {
    const [serverConfig, uuidRaw, publicKeyRaw, privateKeyRaw, shortIdRaw] =
      await Promise.all([
        this.xray.readServerConfig(),
        this.xray.readFile(AppContract.Xray.PATHS.UUID),
        this.xray.readFile(AppContract.Xray.PATHS.PUBLIC_KEY),
        this.xray.readFile(AppContract.Xray.PATHS.PRIVATE_KEY),
        this.xray.readFile(AppContract.Xray.PATHS.SHORT_ID),
      ]);

    return {
      serverConfig,
      uuid: uuidRaw.trim(),
      publicKey: publicKeyRaw.trim(),
      privateKey: privateKeyRaw.trim(),
      shortId: shortIdRaw.trim(),
    };
  }

  /**
   * Импортировать данные Xray из резервной копии
   */
  async importBackup(data: XrayBackupData): Promise<void> {
    await Promise.all([
      this.xray.writeServerConfig(data.serverConfig),
      this.xray.writeFile(AppContract.Xray.PATHS.UUID, `${data.uuid.trim()}\n`),
      this.xray.writeFile(
        AppContract.Xray.PATHS.PUBLIC_KEY,
        `${data.publicKey.trim()}\n`,
      ),
      this.xray.writeFile(
        AppContract.Xray.PATHS.PRIVATE_KEY,
        `${data.privateKey.trim()}\n`,
      ),
      this.xray.writeFile(
        AppContract.Xray.PATHS.SHORT_ID,
        `${data.shortId.trim()}\n`,
      ),
    ]);

    await this.xray.restartContainer();
  }

  /**
   * Получить статистику трафика всех пользователей одним запросом к Xray Stats API
   */
  private async getAllTrafficStats(): Promise<Map<string, TrafficStats>> {
    const serverAddr = `127.0.0.1:${AppContract.Xray.DEFAULTS.API_PORT}`;
    const cmd = `xray api statsquery -server=${serverAddr} -pattern "user>>>" || true`;

    const stats = new Map<string, TrafficStats>();

    try {
      const { stdout } = await this.xray.run(cmd, {
        timeout: 3 * TimeContract.SECOND,
      });

      const parsed = JSON.parse(stdout || "{}") as {
        stat?: { name?: string; value?: string }[];
      };

      for (const item of parsed.stat ?? []) {
        const match = (item?.name ?? "").match(
          /^user>>>(.+)>>>traffic>>>(uplink|downlink)$/,
        );
        if (!match) continue;

        const [, id, direction] = match;
        const value = Number(item?.value ?? 0) || 0;

        const entry = stats.get(id) ?? { sent: 0, received: 0 };
        if (direction === "uplink") entry.sent = value;
        else entry.received = value;
        stats.set(id, entry);
      }
    } catch {
      // Статистика недоступна
    }

    return stats;
  }

  /**
   * Преобразовать json-конфигурацию
   */
  private parseServerConfig(raw: string): XrayServerConfig {
    if (!raw) return {};

    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object"
        ? (parsed as XrayServerConfig)
        : {};
    } catch {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }
  }

  /**
   * Получить список клиентов
   */
  async getClients(): Promise<ClientRecord[]> {
    const configRaw = await this.xray.readServerConfig();
    const serverConfig = this.parseServerConfig(configRaw);

    // Входные точки
    const inbounds = Array.isArray(serverConfig.inbounds)
      ? serverConfig.inbounds
      : [];

    const inboundIndex = findVlessInboundIndex(inbounds);
    if (inboundIndex < 0) return [];

    // Основная VLESS входная точка
    const inbound = inbounds[inboundIndex];

    // Клиенты внутри входной точки
    const clients = Array.isArray(inbound?.settings?.clients)
      ? inbound.settings?.clients
      : [];
    const clientsDisabled = Array.isArray(inbound?.settings?.clientsDisabled)
      ? inbound.settings?.clientsDisabled
      : [];

    // Один запрос статистики на весь список клиентов
    const trafficById = await this.getAllTrafficStats();

    const activeEntries: (ClientPeer & { username: string })[] = clients.map(
      (client: XrayClientEntry, index: number) => {
        // id
        const id = (client.id ?? "").trim() || `xray-client-${index + 1}`;

        // username
        const username = (client.username ?? "").trim() || id;

        // expiresAt (seconds)
        const expiresAt =
          typeof client.expiresAt === "number" ? client.expiresAt : null;
        const status = PeerStatus.Active;

        // Статистика трафика из заранее полученной карты (Xray индексирует её по email)
        const statsKey = (client.email ?? "").trim() || id;
        const traffic = trafficById.get(statsKey) ?? trafficById.get(id);

        return {
          username,
          id,
          name: null,
          allowedIps: [],
          lastHandshake: 0,
          traffic: {
            received: traffic?.received ?? 0,
            sent: traffic?.sent ?? 0,
          },
          endpoint: null,
          online: false,
          expiresAt,
          status,
          protocol: Protocol.XRAY,
        };
      },
    );

    const disabledEntries: (ClientPeer & { username: string })[] =
      clientsDisabled.map((client: XrayClientEntry, index: number) => {
        const id = (client.id ?? "").trim() || `xray-disabled-${index + 1}`;
        const username = (client.username ?? "").trim() || id;
        const expiresAt =
          typeof client.expiresAt === "number" ? client.expiresAt : null;

        return {
          username,
          id,
          name: null,
          allowedIps: [],
          lastHandshake: 0,
          traffic: { received: 0, sent: 0 },
          endpoint: null,
          online: false,
          expiresAt,
          status: PeerStatus.Disabled,
          protocol: Protocol.XRAY,
        };
      });

    const peerEntries: (ClientPeer & { username: string })[] = [
      ...activeEntries,
      ...disabledEntries,
    ];

    const users = new Map<string, ClientRecord>();

    for (const { username, ...peer } of peerEntries) {
      const entry = users.get(username) || { username, peers: [] };
      entry.peers.push(peer);
      users.set(username, entry);
    }

    return Array.from(users.values());
  }

  /**
   * Создать пользователя
   */
  async createClient(
    clientName: string,
    options?: { expiresAt?: number | null },
  ): Promise<CreateClientResult> {
    const clientId = randomUUID();

    // Считываем конфиг сервера
    const rawConfig = await this.xray.readServerConfig();
    const serverConfig = this.parseServerConfig(rawConfig);

    // Входные точки
    const inbounds = Array.isArray(serverConfig.inbounds)
      ? serverConfig.inbounds
      : [];

    const inboundIndex = findVlessInboundIndex(inbounds);

    // Если нет входных точек, то ошибка
    if (inboundIndex < 0) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    // Основная VLESS входная точка
    const inbound = inbounds[inboundIndex];

    // Настройки входной точки
    const settings = inbound.settings;
    if (!settings) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    // Клиенты внутри входной точки
    const clients = Array.isArray(settings.clients) ? settings.clients : [];

    // Если клиент уже существует, то ошибка
    if (clients.some((client) => client?.id === clientId)) {
      throw new APIError(ClientErrorCode.CONFLICT);
    }

    // Параметры транспорта и безопасности серверного inbound
    const inboundParams = resolveXrayInboundParams(inbound);

    // Ключи REALITY или отпечаток TLS-сертификата считываем до изменения конфига
    let realityPublicKey = "";
    let realityShortId = "";
    let tlsPinnedPeerCertSha256 = "";

    if (inboundParams.security === "reality") {
      const [publicKeyRaw, shortIdRaw] = await Promise.all([
        this.xray.readFile(AppContract.Xray.PATHS.PUBLIC_KEY),
        this.xray.readFile(AppContract.Xray.PATHS.SHORT_ID),
      ]);

      realityPublicKey = publicKeyRaw.trim();
      realityShortId =
        shortIdRaw.trim() ||
        inbound.streamSettings?.realitySettings?.shortIds?.[0]?.trim() ||
        "";

      // Если нет публичного ключа или shortId для REALITY, то ошибка
      if (!realityPublicKey || !realityShortId) {
        throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
      }
    } else if (inboundParams.security === "tls") {
      try {
        const { stdout } = await this.xray.run(
          `openssl x509 -noout -fingerprint -sha256 -in ${AppContract.Xray.PATHS.TLS_CERT} 2>/dev/null || true`,
        );
        tlsPinnedPeerCertSha256 = parseTlsCertFingerprint(stdout);
      } catch {
        // Самоподписанный сертификат может отсутствовать при внешнем TLS
      }
    }

    // Добавляем клиента в конфиг (email нужен для Xray Stats API)
    const clientEntry: XrayClientEntry = {
      id: clientId,
      email: clientId,
      ...(inboundParams.serverFlow ? { flow: inboundParams.serverFlow } : {}),
      username: clientName,
      expiresAt: options?.expiresAt ?? null,
    };

    clients.push(clientEntry);

    // Обновляем конфиг
    inbound.settings = {
      ...settings,
      clients,
    };

    // Обновляем конфиг сервера
    inbounds[inboundIndex] = inbound;
    serverConfig.inbounds = inbounds;

    // Обновляем конфиг сервера
    const updatedConfigString = JSON.stringify(serverConfig, null, 2);
    await this.xray.writeServerConfig(updatedConfigString);
    await this.xray.restartContainer();

    // Хост сервера
    const serverHost = appConfig.SERVER_PUBLIC_HOST || "";

    // Порт сервера
    const xrayPort =
      typeof inbound?.port === "number"
        ? inbound.port
        : Number(AppContract.Xray.DEFAULTS.PORT);

    // Конфиг клиента
    const xrayConfigData = buildXrayClientConfig({
      serverHost,
      port: xrayPort,
      clientId,
      inbound,
      params: inboundParams,
      realityPublicKey,
      realityShortId,
      tlsPinnedPeerCertSha256,
    });
    const xrayConfigString = JSON.stringify(xrayConfigData, null, 2);

    // DNS сервера
    const dns1 = AppContract.DNS.PRIMARY;
    const dns2 = AppContract.DNS.SECONDARY;

    // Конфиг контейнера Xray (port строкой — так его читает XrayServerConfig::fromJson в клиенте)
    const xrayContainerConfig = {
      container: AppContract.Xray.DOCKER_CONTAINER,
      xray: {
        last_config: xrayConfigString,
        port: String(xrayPort),
        site: inboundParams.site,
        transport_proto: inboundParams.transportProto,
      },
    };

    // Поддерживаемые плейсхолдеры в appConfig.SERVER_NAME:
    // {protocol} — протокол подключения (например, "Xray")
    // {username} — имя клиента (clientName)
    const baseServerName = appConfig.SERVER_NAME || "";
    const protocolName = "Xray";
    let description = baseServerName;

    if (/\{protocol\}|\{username\}/i.test(baseServerName)) {
      description = baseServerName
        .replace(/\{protocol\}/gi, protocolName)
        .replace(/\{username\}/gi, clientName);
    } else if (!baseServerName) {
      description = `${clientName} | ${protocolName}`;
    }

    // JSON для сервера
    const serverJson = {
      containers: [xrayContainerConfig],
      defaultContainer: AppContract.Xray.DOCKER_CONTAINER,
      description,
      dns1,
      dns2,
      hostName: serverHost,
    };

    // Кодируем конфиг в формат vpn:// для импорта в приложение
    const clientConfig = encodeVpnConfig(serverJson);

    return {
      id: clientId,
      config: clientConfig,
      protocol: Protocol.XRAY,
    };
  }

  /**
   * Обновить expiresAt клиента
   */
  async updateClient(
    clientId: string,
    options: { expiresAt?: number | null; status?: PeerStatus },
  ): Promise<boolean> {
    const rawConfig = await this.xray.readServerConfig();

    if (!rawConfig) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    const serverConfig = this.parseServerConfig(rawConfig);

    const inbounds = Array.isArray(serverConfig.inbounds)
      ? serverConfig.inbounds
      : [];

    const inboundIndex = findVlessInboundIndex(inbounds);
    if (inboundIndex < 0) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    const inbound = inbounds[inboundIndex];
    const settings = inbound.settings;

    if (!settings) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    const clients = Array.isArray(settings.clients) ? settings.clients : [];
    const clientsDisabled = Array.isArray(settings.clientsDisabled)
      ? settings.clientsDisabled
      : [];

    const now = Math.floor(Date.now() / 1000);
    const isExpired =
      typeof options.expiresAt === "number" && options.expiresAt <= now;
    const targetStatus =
      options.status ??
      (options.expiresAt !== undefined
        ? isExpired
          ? PeerStatus.Disabled
          : PeerStatus.Active
        : null);

    const activeIndex = clients.findIndex(
      (client: { id?: string }) => client?.id === clientId,
    );
    const disabledIndex = clientsDisabled.findIndex(
      (client: { id?: string }) => client?.id === clientId,
    );

    if (activeIndex < 0 && disabledIndex < 0) return false;

    if (activeIndex >= 0) {
      const updated = {
        ...clients[activeIndex],
        ...(options.expiresAt !== undefined
          ? { expiresAt: options.expiresAt }
          : {}),
      };
      if (targetStatus === PeerStatus.Disabled) {
        clients.splice(activeIndex, 1);
        clientsDisabled.push(updated);
      } else {
        clients[activeIndex] = updated;
      }
    } else if (disabledIndex >= 0) {
      const updated = {
        ...clientsDisabled[disabledIndex],
        ...(options.expiresAt !== undefined
          ? { expiresAt: options.expiresAt }
          : {}),
      };
      if (targetStatus === PeerStatus.Active) {
        clientsDisabled.splice(disabledIndex, 1);
        clients.push(updated);
      } else {
        clientsDisabled[disabledIndex] = updated;
      }
    }

    inbound.settings = {
      ...settings,
      clients,
      clientsDisabled,
    };
    inbounds[inboundIndex] = inbound;
    serverConfig.inbounds = inbounds;

    await this.xray.writeServerConfig(JSON.stringify(serverConfig, null, 2));
    await this.xray.restartContainer();

    return true;
  }

  /**
   * Удалить пользователя
   */
  async deleteClient(clientId: string): Promise<boolean> {
    const rawConfig = await this.xray.readServerConfig();

    // Если нет конфига, то ошибка
    if (!rawConfig) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    // Парсим конфиг сервера
    const serverConfig = this.parseServerConfig(rawConfig);

    // Входные точки
    const inbounds = Array.isArray(serverConfig.inbounds)
      ? serverConfig.inbounds
      : [];

    const inboundIndex = findVlessInboundIndex(inbounds);

    // Если нет входных точек, то ошибка
    if (inboundIndex < 0) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    // Основная входная точка
    const inbound = inbounds[inboundIndex];

    // Настройки входной точки
    const settings = inbound.settings;

    // Если нет настроек, то ошибка
    if (!settings) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    const clients = Array.isArray(settings.clients) ? settings.clients : [];
    const clientsDisabled = Array.isArray(settings.clientsDisabled)
      ? settings.clientsDisabled
      : [];
    const initialLength = clients.length + clientsDisabled.length;

    const updatedClients = clients.filter(
      (client: { id?: string }) => client?.id !== clientId,
    );
    const updatedDisabledClients = clientsDisabled.filter(
      (client: { id?: string }) => client?.id !== clientId,
    );

    if (
      updatedClients.length + updatedDisabledClients.length ===
      initialLength
    ) {
      return false;
    }

    // Обновляем конфиг
    inbound.settings = {
      ...settings,
      clients: updatedClients,
      clientsDisabled: updatedDisabledClients,
    };
    inbounds[inboundIndex] = inbound;
    serverConfig.inbounds = inbounds;

    // Обновляем конфиг сервера
    await this.xray.writeServerConfig(JSON.stringify(serverConfig, null, 2));

    // Перезапускаем контейнер
    await this.xray.restartContainer();

    return true;
  }

  /**
   * Заблокировать (отключить) всех клиентов с истекшим сроком действия
   * Записи не удаляются: клиенты переносятся в clientsDisabled
   */
  async disableExpiredClients(): Promise<number> {
    const now = Math.floor(Date.now() / 1000);

    const rawConfig = await this.xray.readServerConfig();
    if (!rawConfig) {
      throw new APIError(ServerErrorCode.INTERNAL_SERVER_ERROR);
    }

    const serverConfig = this.parseServerConfig(rawConfig);

    const inbounds = Array.isArray(serverConfig.inbounds)
      ? serverConfig.inbounds
      : [];

    const inboundIndex = findVlessInboundIndex(inbounds);
    if (inboundIndex < 0) return 0;

    const inbound = inbounds[inboundIndex];
    const settings = inbound.settings;
    const clients = Array.isArray(settings?.clients) ? settings!.clients! : [];
    const clientsDisabled = Array.isArray(settings?.clientsDisabled)
      ? settings!.clientsDisabled!
      : [];

    if (!clients.length) return 0;

    const isExpired = (client: XrayClientEntry): boolean => {
      const expiresAt = client?.expiresAt;
      return typeof expiresAt === "number" && expiresAt > 0 && expiresAt <= now;
    };

    const expired = clients.filter((c) => isExpired(c));
    const kept = clients.filter((c) => !isExpired(c));

    if (!expired.length) return 0;

    // Обновляем конфиг и применяем один раз
    inbound.settings = {
      ...(settings ?? {}),
      clients: kept,
      clientsDisabled: [...clientsDisabled, ...expired],
    };
    inbounds[inboundIndex] = inbound;
    serverConfig.inbounds = inbounds;

    await this.xray.writeServerConfig(JSON.stringify(serverConfig, null, 2));
    await this.xray.restartContainer();

    return expired.length;
  }
}
