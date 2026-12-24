import { Protocol } from "@/types/shared";
import { PeerStatus } from "@/types/clients";
import appConfig from "@/constants/appConfig";
import { createClientRecord } from "../factories";
import { ClientsService } from "@/services/clients";
import { createProtocolServiceMock } from "../mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_SERVER_MAX_PEERS } from "../config/setupTestEnvironment";

const originalAppConfig = {
  SERVER_MAX_PEERS: appConfig.SERVER_MAX_PEERS,
  PROTOCOLS_ENABLED: appConfig.PROTOCOLS_ENABLED,
};

/**
 * Создать субъект тестирования
 */
const createSubject = () => {
  const xray = createProtocolServiceMock(Protocol.XRAY);
  const amneziaWg = createProtocolServiceMock(Protocol.AMNEZIAWG);
  const amneziaWg3 = createProtocolServiceMock(Protocol.AMNEZIAWG3);

  return {
    service: new ClientsService(
      xray.service,
      amneziaWg.service,
      amneziaWg3.service,
    ),
    protocols: { xray, amneziaWg, amneziaWg3 },
  };
};

/**
 * Настроить конфигурацию приложения для тестов клиентов
 */
beforeEach(() => {
  appConfig.SERVER_MAX_PEERS = undefined;
  appConfig.PROTOCOLS_ENABLED = [
    Protocol.XRAY,
    Protocol.AMNEZIAWG,
    Protocol.AMNEZIAWG3,
  ];
});

/**
 * Восстановить конфигурацию приложения
 */
afterEach(() => {
  Object.assign(appConfig, originalAppConfig);
});

/**
 * Тестирование сервиса клиентов
 */
describe("ClientsService", () => {
  // Тестирование объединения пиров одного клиента из разных протоколов
  it("merges peers with the same username across enabled protocols", async () => {
    const xray = createProtocolServiceMock(Protocol.XRAY, [
      createClientRecord({ username: "alice", protocol: Protocol.XRAY }),
    ]);
    const amneziaWg = createProtocolServiceMock(Protocol.AMNEZIAWG, [
      createClientRecord({
        username: "alice",
        protocol: Protocol.AMNEZIAWG,
      }),
    ]);
    const amneziaWg3 = createProtocolServiceMock(Protocol.AMNEZIAWG3, [
      createClientRecord({
        username: "bob",
        protocol: Protocol.AMNEZIAWG3,
      }),
    ]);
    const service = new ClientsService(
      xray.service,
      amneziaWg.service,
      amneziaWg3.service,
    );

    const clients = await service.getClients();

    expect(clients).toHaveLength(2);
    expect(clients.find(({ username }) => username === "alice")?.peers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ protocol: Protocol.XRAY }),
        expect.objectContaining({ protocol: Protocol.AMNEZIAWG }),
      ]),
    );
    expect(clients.find(({ username }) => username === "bob")?.peers).toEqual([
      expect.objectContaining({ protocol: Protocol.AMNEZIAWG3 }),
    ]);
  });

  // Тестирование маршрутизации создания клиента в выбранный протокол
  it("routes client creation to the selected protocol", async () => {
    const { service, protocols } = createSubject();

    await expect(
      service.createClient({
        clientName: "alice",
        protocol: Protocol.AMNEZIAWG,
        expiresAt: 4_102_444_800,
      }),
    ).resolves.toMatchObject({
      protocol: Protocol.AMNEZIAWG,
    });
    expect(protocols.amneziaWg.spies.createClient).toHaveBeenCalledWith(
      "alice",
      { expiresAt: 4_102_444_800 },
    );
    expect(protocols.xray.spies.createClient).not.toHaveBeenCalled();
    expect(protocols.amneziaWg3.spies.createClient).not.toHaveBeenCalled();
  });

  // Тестирование запрета операций для выключенного протокола
  it("rejects client creation for a disabled protocol", async () => {
    const { service, protocols } = createSubject();
    appConfig.PROTOCOLS_ENABLED = [Protocol.XRAY];

    await expect(
      service.createClient({
        clientName: "alice",
        protocol: Protocol.AMNEZIAWG,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(protocols.amneziaWg.spies.createClient).not.toHaveBeenCalled();
  });

  // Тестирование передачи параметров обновления сервису протокола
  it("forwards client updates to the selected protocol", async () => {
    const { service, protocols } = createSubject();

    await expect(
      service.updateClient({
        clientId: "client-id",
        protocol: Protocol.XRAY,
        status: PeerStatus.Disabled,
        expiresAt: 4_102_444_800,
      }),
    ).resolves.toBeUndefined();
    expect(protocols.xray.spies.updateClient).toHaveBeenCalledWith(
      "client-id",
      {
        status: PeerStatus.Disabled,
        expiresAt: 4_102_444_800,
      },
    );
  });

  // Тестирование ошибки при обновлении отсутствующего клиента
  it("returns not found when the protocol cannot update a client", async () => {
    const { service, protocols } = createSubject();
    protocols.xray.spies.updateClient.mockResolvedValue(false);

    await expect(
      service.updateClient({
        clientId: "missing-id",
        protocol: Protocol.XRAY,
        status: PeerStatus.Disabled,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // Тестирование ошибки при удалении отсутствующего клиента
  it("returns not found when the protocol cannot delete a client", async () => {
    const { service, protocols } = createSubject();
    protocols.amneziaWg.spies.deleteClient.mockResolvedValue(false);

    await expect(
      service.deleteClient({
        clientId: "missing-id",
        protocol: Protocol.AMNEZIAWG,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  // Тестирование изоляции ошибки протокола при отключении просроченных клиентов
  it("continues disabling expired clients when one protocol fails", async () => {
    const { service, protocols } = createSubject();
    protocols.xray.spies.disableExpiredClients.mockResolvedValue(2);
    protocols.amneziaWg.spies.disableExpiredClients.mockRejectedValue(
      new Error("protocol unavailable"),
    );
    protocols.amneziaWg3.spies.disableExpiredClients.mockResolvedValue(1);

    await expect(service.disableExpiredClients()).resolves.toBe(3);
    expect(protocols.xray.spies.disableExpiredClients).toHaveBeenCalledOnce();
    expect(
      protocols.amneziaWg.spies.disableExpiredClients,
    ).toHaveBeenCalledOnce();
    expect(
      protocols.amneziaWg3.spies.disableExpiredClients,
    ).toHaveBeenCalledOnce();
  });

  // Тестирование ограничения количества пиров при создании клиентов в параллельных протоколах
  it("enforces the peer limit across concurrent protocol creates", async () => {
    const xray = createProtocolServiceMock(Protocol.XRAY, [
      createClientRecord({ username: "existing", protocol: Protocol.XRAY }),
    ]);
    const amneziaWg = createProtocolServiceMock(Protocol.AMNEZIAWG);
    const amneziaWg3 = createProtocolServiceMock(Protocol.AMNEZIAWG3);
    const service = new ClientsService(
      xray.service,
      amneziaWg.service,
      amneziaWg3.service,
    );
    appConfig.SERVER_MAX_PEERS = TEST_SERVER_MAX_PEERS;

    const results = await Promise.allSettled([
      service.createClient({
        clientName: "first",
        protocol: Protocol.XRAY,
      }),
      service.createClient({
        clientName: "second",
        protocol: Protocol.AMNEZIAWG,
      }),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { statusCode: 409 },
    });

    const createCalls =
      xray.spies.createClient.mock.calls.length +
      amneziaWg.spies.createClient.mock.calls.length +
      amneziaWg3.spies.createClient.mock.calls.length;
    expect(createCalls).toBe(1);
  });

  // Тестирование сериализации создания и удаления клиента в одном протоколе
  it("serializes create and delete operations on the same protocol", async () => {
    const { service, protocols } = createSubject();
    const events: string[] = [];

    let markCreateStarted!: () => void;
    const createStarted = new Promise<void>((resolve) => {
      markCreateStarted = resolve;
    });

    let resolveCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      resolveCreate = resolve;
    });

    protocols.amneziaWg3.spies.createClient.mockImplementationOnce(async () => {
      events.push("create:start");
      markCreateStarted();
      await createGate;
      events.push("create:end");
      return {
        id: "new-id",
        config: "vpn://test",
        protocol: Protocol.AMNEZIAWG3,
      };
    });

    protocols.amneziaWg3.spies.deleteClient.mockImplementationOnce(async () => {
      events.push("delete:start");
      return true;
    });

    const createPromise = service.createClient({
      clientName: "alice",
      protocol: Protocol.AMNEZIAWG3,
    });
    await createStarted;

    const deletePromise = service.deleteClient({
      clientId: "existing-id",
      protocol: Protocol.AMNEZIAWG3,
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(events).toEqual(["create:start"]);

    resolveCreate();
    await Promise.all([createPromise, deletePromise]);

    expect(events).toEqual(["create:start", "create:end", "delete:start"]);
  });
});
