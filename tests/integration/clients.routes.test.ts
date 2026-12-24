import { Protocol } from "@/types/shared";
import { createClientRecord } from "../factories";
import { AppFastifyInstance } from "@/types/shared";
import { ClientsService } from "@/services/clients";
import { TEST_API_KEY } from "../config/setupTestEnvironment";
import { closeTestApp, createClientsTestApp } from "../helpers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const AUTH_HEADERS = { "x-api-key": TEST_API_KEY } as const;

/**
 * Создать фикстуру клиентов
 */
const clients = [
  createClientRecord({ username: "alice", protocol: Protocol.AMNEZIAWG }),
  createClientRecord({ username: "bob", protocol: Protocol.AMNEZIAWG3 }),
  createClientRecord({ username: "carol", protocol: Protocol.XRAY }),
];

/**
 * Создать фикстуру функции получения клиентов
 */
const getClients = vi.fn<ClientsService["getClients"]>(async () => clients);

/**
 * Создать фикстуру функции обновления клиента
 */
const updateClient = vi.fn<ClientsService["updateClient"]>(
  async () => undefined,
);

/**
 * Тестирование маршрутов клиентов
 */
describe("clients routes", () => {
  let app: AppFastifyInstance;

  // Создать тестовое приложение
  beforeAll(async () => {
    app = await createClientsTestApp({ getClients, updateClient });
  });

  // Закрыть тестовое приложение
  afterAll(async () => {
    await closeTestApp(app);
  });

  // Тестирование применения пагинации и сохранения общего количества
  it("applies pagination and preserves the total count", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/clients?skip=1&limit=1",
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ total: 3, items: [clients[1]] });
    expect(getClients).toHaveBeenCalledOnce();
  });

  // Тестирование отклонения PATCH запросов без мутации
  it("rejects PATCH requests without a mutation", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: "/clients",
      headers: AUTH_HEADERS,
      payload: {
        clientId: "existing-client",
        protocol: Protocol.AMNEZIAWG,
      },
    });

    expect(response.statusCode).toBe(400);
    expect(updateClient).not.toHaveBeenCalled();
  });

  // Тестирование отклонения неверной пагинации перед вызовом сервиса
  it("rejects invalid pagination before calling the service", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/clients?limit=101",
      headers: AUTH_HEADERS,
    });

    expect(response.statusCode).toBe(400);
    expect(getClients).not.toHaveBeenCalled();
  });

  // Тестирование отклонения неверного API ключа
  it("rejects an invalid API key", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/clients",
      headers: { "x-api-key": "wrong-key" },
    });

    expect(response.statusCode).toBe(401);
    expect(getClients).not.toHaveBeenCalled();
  });

  // Тестирование локализованного сообщения в ответе с ошибкой авторизации
  it("returns a localized message for an unauthorized request", async () => {
    const russian = await app.inject({ method: "GET", url: "/clients" });
    const english = await app.inject({
      method: "GET",
      url: "/clients",
      headers: { "accept-language": "en" },
    });

    expect(russian.statusCode).toBe(401);
    expect(russian.json()).toEqual({ message: "Требуется авторизация" });
    expect(english.statusCode).toBe(401);
    expect(english.json()).toEqual({ message: "Not Authorized" });
  });

  // Тестирование локализованного сообщения в успешном ответе PATCH /clients
  it("returns a localized success message according to Accept-Language", async () => {
    const english = await app.inject({
      method: "PATCH",
      url: "/clients",
      headers: {
        ...AUTH_HEADERS,
        "accept-language": "en",
      },
      payload: {
        clientId: "existing-client",
        protocol: Protocol.AMNEZIAWG,
        expiresAt: null,
      },
    });

    expect(english.statusCode).toBe(200);
    expect(english.json()).toEqual({ message: "Successfully saved" });
  });
});
