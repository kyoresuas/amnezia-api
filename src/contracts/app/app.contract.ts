import { TimeContract } from "@/contracts/time";

export const AppContract = {
  // Константы для AmneziaWG
  AmneziaWG: {
    // Имя Docker-контейнера
    DOCKER_CONTAINER: "amnezia-awg",

    // Имя интерфейса
    INTERFACE: "wg0",

    // Пути к файлам внутри контейнера
    PATHS: {
      CLIENTS_TABLE: "/opt/amnezia/awg/clientsTable",
      WG_CONF: "/opt/amnezia/awg/wg0.conf",
      SERVER_PUBLIC_KEY: "/opt/amnezia/awg/wireguard_server_public_key.key",
      WG_PSK: "/opt/amnezia/awg/wireguard_psk.key",
    } as const,

    // Значения по умолчанию
    DEFAULTS: {
      MTU: "1376",
      KEEPALIVE: "25",
      TRANSPORT: "udp",
    } as const,
  },

  // Константы для AmneziaWG 3.1
  AmneziaWG3: {
    // Имя Docker-контейнера. Контейнер тот же, что у AmneziaWG 2.0
    DOCKER_CONTAINER: "amnezia-awg2",

    // Имя интерфейса
    INTERFACE: "awg0",

    // Пути к файлам внутри контейнера
    PATHS: {
      CLIENTS_TABLE: "/opt/amnezia/awg/clientsTable",
      WG_CONF: "/opt/amnezia/awg/awg0.conf",
      SERVER_PUBLIC_KEY: "/opt/amnezia/awg/wireguard_server_public_key.key",
      WG_PSK: "/opt/amnezia/awg/wireguard_psk.key",
    } as const,

    // Значения по умолчанию
    DEFAULTS: {
      MTU: "1376",
      KEEPALIVE: "25",
      // В AmneziaWG 3.1 PersistentKeepalive задается диапазоном
      KEEPALIVE_V3: "25-35",
      TRANSPORT: "udp",
    } as const,

    // Значения параметров на случай, если серверный конфиг 2.0
    // содержит пустые/неинициализированные значения
    PARAM_DEFAULTS: {
      S3: "20",
      S4: "23",
      I1: "<r 2><b 0x858000010001000000000669636c6f756403636f6d0000010001c00c000100010000105a00044d583737>",
    } as const,
  },

  // Константы для Xray
  Xray: {
    // Имя Docker-контейнера с Xray
    DOCKER_CONTAINER: "amnezia-xray",

    // Пути к файлам внутри контейнера
    PATHS: {
      CONFIG_DIR: "/opt/amnezia/xray",
      SERVER_CONFIG: "/opt/amnezia/xray/server.json",
      UUID: "/opt/amnezia/xray/xray_uuid.key",
      PUBLIC_KEY: "/opt/amnezia/xray/xray_public.key",
      PRIVATE_KEY: "/opt/amnezia/xray/xray_private.key",
      SHORT_ID: "/opt/amnezia/xray/xray_short_id.key",
      TLS_CERT: "/opt/amnezia/xray/tls_cert.pem",
    } as const,

    // Значения по умолчанию для Xray
    DEFAULTS: {
      PORT: "443",
      SITE: "max.ru",
      API_PORT: "10085",
      LOCAL_PORT: 10808,
      FLOW: "xtls-rprx-vision",
      FINGERPRINT: "firefox",
    } as const,
  },

  // Общие параметры WireGuard-протоколов
  WG: {
    // Время в секундах после рукопожатия, в течение которого клиент считается онлайн
    ONLINE_THRESHOLD_SECONDS: 180,

    // Граница, выше которой значение lastHandshake считается заданным в наносекундах
    HANDSHAKE_NANO_THRESHOLD: 1_000_000_000_000,

    // Значение выключенного переключателя AmneziaWG 3.1
    TOGGLE_OFF: "off",
  } as const,

  // DNS-серверы по умолчанию для клиентских конфигов
  DNS: {
    PRIMARY: "1.1.1.1",
    SECONDARY: "1.0.0.1",
  } as const,

  // Ограничение частоты запросов
  RATE_LIMIT: {
    // Максимум запросов с одного IP за окно
    MAX: 100,

    // Длительность окна в миллисекундах
    WINDOW_MS: TimeContract.MINUTE,
  } as const,

  // Константы для генерации QR
  QR: {
    // Магическое число для чанков QR
    MAGIC_CODE: 1984,

    // Максимальный размер полезных данных в одном чанке (байты)
    CHUNK_SIZE: 850,

    // Уровень коррекции ошибок QR
    ERROR_CORRECTION_LEVEL: "L",
  } as const,
} as const;
