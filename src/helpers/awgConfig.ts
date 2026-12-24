import {
  AwgParams,
  AwgVersion,
  WgConfigPeer,
  WgDumpPeerStats,
  ClientTableEntry,
} from "@/types/amnezia";
import { APIError } from "@/utils/APIError";
import { AppContract } from "@/contracts/app";
import { ClientErrorCode } from "@/types/shared";

// Базовые параметры обфускации, общие для всех версий AmneziaWG
const BASE_KEYS: readonly string[] = ["Jc", "Jmin", "Jmax", "S1", "S2"];

// Magic-заголовки пакетов
const MAGIC_HEADER_KEYS: readonly string[] = ["H1", "H2", "H3", "H4"];

// Размеры мусора, добавленные в AmneziaWG 2.0
const AWG2_KEYS: readonly string[] = ["S3", "S4"];

// Специальный мусор, добавленный в AmneziaWG 1.5
export const AWG_SPECIAL_JUNK_KEYS: readonly string[] = [
  "I1",
  "I2",
  "I3",
  "I4",
  "I5",
];

// Параметры, добавленные в AmneziaWG 3.1
export const AWG3_KEYS: readonly string[] = [
  "HeaderProtectionKey",
  "ContentPaddingAddition",
  "RekeyAfterTime",
  "RekeyTimeout",
  "RejectAfterTime",
  "KeepaliveTimeout",
  "MaxHandshakeAttempts",
];

// Переключатели, добавленные в AmneziaWG 3.1
export const AWG3_TOGGLE_KEYS: readonly string[] = [
  "RandomTrailers",
  "DisableCookies",
];

/**
 * Прочитать активное значение параметра из конфига
 */
const readActiveParam = (config: string, key: string): string =>
  config.match(new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, "mi"))?.[1] || "";

/**
 * Прочитать закомментированное значение параметра из конфига
 */
const readCommentedParam = (config: string, key: string): string =>
  config
    .match(new RegExp(`^\\s*#\\s*${key}\\s*=\\s*(.*?)\\s*$`, "mi"))?.[1]
    ?.trim() || "";

/**
 * Проверить, что значение специального мусора пригодно для клиентского конфига
 */
const isValidSpecialJunk = (value: string): boolean =>
  Boolean(value) && !value.includes("#") && !value.includes("[Peer]");

/**
 * Проверить, что переключатель AmneziaWG 3.1 включен
 */
export const isAwgToggleEnabled = (value: string): boolean => {
  const trimmed = value.trim();

  return (
    Boolean(trimmed) && trimmed.toLowerCase() !== AppContract.WG.TOGGLE_OFF
  );
};

/**
 * Прочитать параметр AmneziaWG из серверного конфига
 */
export const readAwgParam = (config: string, key: string): string =>
  readActiveParam(config, key) || readCommentedParam(config, key);

/**
 * Разобрать параметры AmneziaWG из серверного конфига
 */
export const parseAwgParams = (config: string): AwgParams => {
  const params: AwgParams = {};

  for (const key of [...BASE_KEYS, ...AWG2_KEYS, ...MAGIC_HEADER_KEYS]) {
    params[key] = readAwgParam(config, key);
  }

  for (const key of AWG_SPECIAL_JUNK_KEYS) {
    const value = readAwgParam(config, key);

    // I2–I5 могут содержать остатки разметки конфига, такие значения не переносим
    params[key] = key === "I1" || isValidSpecialJunk(value) ? value : "";
  }

  // Параметры 3.1 определяют версию протокола, поэтому закомментированные не учитываем
  for (const key of AWG3_KEYS) {
    params[key] = readActiveParam(config, key);
  }

  for (const key of AWG3_TOGGLE_KEYS) {
    const value = readActiveParam(config, key);

    params[key] = isAwgToggleEnabled(value) ? value : "";
  }

  return params;
};

/**
 * Определить версию протокола AmneziaWG по набору параметров
 */
export const resolveAwgVersion = (params: AwgParams): AwgVersion | null => {
  const hasValue = (key: string) => Boolean(params[key]?.trim());

  // 3.1: защита заголовков, рандомизация таймингов и трейлеры
  if (AWG3_KEYS.some(hasValue) || AWG3_TOGGLE_KEYS.some(hasValue)) {
    return AwgVersion.V3_1;
  }

  // 2.0: размеры мусора S3/S4 и диапазоны magic-заголовков
  if (
    AWG2_KEYS.some(hasValue) ||
    MAGIC_HEADER_KEYS.some((key) => params[key]?.includes("-"))
  ) {
    return AwgVersion.V2;
  }

  // 1.5: специальный мусор I1–I5
  if (AWG_SPECIAL_JUNK_KEYS.some(hasValue)) {
    return AwgVersion.V1_5;
  }

  return null;
};

/**
 * Убрать из конфига строки с пустыми значениями
 */
export const dropEmptyConfigLines = (config: string): string =>
  config
    .split("\n")
    .filter((line) => !/^\s*\S+\s*=\s*$/.test(line))
    .join("\n");

/**
 * Разобрать секции [Peer] из конфига WireGuard/AmneziaWG
 */
export const parseWgConfigPeers = (config: string): WgConfigPeer[] => {
  if (!config) return [];

  const sections = config.split("[Peer]").slice(1);
  const peers: WgConfigPeer[] = [];

  for (const section of sections) {
    const id = section.match(/PublicKey\s*=\s*([^\s]+)/i)?.[1];
    if (!id) continue;

    const allowedIps =
      section
        .match(/AllowedIPs\s*=\s*([^\n]+)/i)?.[1]
        ?.split(",")
        .map((item) => item.trim())
        .filter(Boolean) ?? [];

    peers.push({ id, allowedIps });
  }

  return peers;
};

/**
 * Разобрать вывод dump WireGuard/AmneziaWG для получения runtime-статистики
 */
export const parseWgDumpStats = (
  dump: string,
): Map<string, WgDumpPeerStats> => {
  const stats = new Map<string, WgDumpPeerStats>();

  if (!dump) return stats;

  for (const rawLine of dump.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;

    const parts = line.split("\t");
    if (parts.length < 8) continue;

    const id = parts[0];
    if (!id) continue;

    const endpoint = parts[2] && parts[2] !== "(none)" ? parts[2] : null;
    const rawHandshake = Number(parts[4]) || 0;
    const lastHandshake =
      rawHandshake > AppContract.WG.HANDSHAKE_NANO_THRESHOLD
        ? Math.floor(rawHandshake / 1_000_000_000)
        : rawHandshake;

    stats.set(id, {
      endpoint,
      lastHandshake,
      received: Number(parts[5]) || 0,
      sent: Number(parts[6]) || 0,
    });
  }

  return stats;
};

/**
 * Выбрать первый свободный IP-адрес в подсети с учётом адреса сервера и отключённых клиентов
 */
export const allocateNextClientIp = (
  config: string,
  clientsTable: ClientTableEntry[],
): string => {
  const used = new Set<number>();

  // Извлекаем префикс подсети и адрес самого интерфейса сервера
  const addressMatch = /Address\s*=\s*([0-9]+\.[0-9]+\.[0-9]+)\.(\d+)/i.exec(
    config,
  );
  const prefix = addressMatch?.[1] || "10.8.1";

  if (addressMatch?.[2]) {
    used.add(Number(addressMatch[2]));
  }

  // Резервируем IP активных peer'ов из конфига в этой же подсети
  const escapedPrefix = prefix.replace(/\./g, "\\.");
  const peerIpPattern = new RegExp(
    `AllowedIPs\\s*=\\s*[^\\n]*\\b${escapedPrefix}\\.(\\d+)\\s*/32`,
    "gi",
  );

  for (const match of config.matchAll(peerIpPattern)) {
    used.add(Number(match[1]));
  }

  // Резервируем сохранённые IP клиентов из clientsTable (включая отключённых)
  const savedIpPattern = new RegExp(`^${escapedPrefix}\\.(\\d+)(?:/\\d+)?$`);

  for (const entry of clientsTable) {
    const savedIp = entry?.userData?.allowedIp?.trim();
    const match = savedIp ? savedIpPattern.exec(savedIp) : null;
    if (match?.[1]) {
      used.add(Number(match[1]));
    }
  }

  // Находим первый свободный IP
  for (let host = 1; host <= 254; host++) {
    if (!used.has(host)) {
      return `${prefix}.${host}`;
    }
  }

  throw new APIError(ClientErrorCode.CONFLICT, {
    msg: "swagger.errors.NO_FREE_IP",
  });
};
