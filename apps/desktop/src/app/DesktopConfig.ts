import { OtlpHeadersFromString, OtlpProtocol } from "@raylane/shared/observability";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Option from "effect/Option";

import { clientOnlyBuild } from "./DesktopStatePaths.ts";

const trimNonEmptyOption = (value: string): Option.Option<string> => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

export const trimmedString = (name: string) =>
  Config.String(name).pipe(Config.option, Config.map(Option.flatMap(trimNonEmptyOption)));

const optionalBoolean = (name: string) =>
  Config.Boolean(name).pipe(Config.option, Config.map(Option.getOrElse(() => false)));

const commaSeparatedStrings = (name: string) =>
  trimmedString(name).pipe(
    Config.map(
      Option.match({
        onNone: () => [],
        onSome: (value) =>
          value
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0),
      }),
    ),
  );

const compactEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

const clientOnly = clientOnlyBuild
  ? Config.succeed(true)
  : optionalBoolean("RAYLANE_DESKTOP_CLIENT_ONLY");

// A standalone client can be launched from a checkout that also runs a combined dev stack.
const localOption = <A>(setting: Config.Config<A>) =>
  clientOnly.pipe(
    Config.flatMap((standalone) =>
      standalone ? Config.succeed(Option.none<A>()) : setting.pipe(Config.option),
    ),
  );

export const DesktopConfig = Config.all({
  clientOnly,
  appDataDirectory: trimmedString("APPDATA"),
  xdgConfigHome: trimmedString("XDG_CONFIG_HOME"),
  xdgDataHome: trimmedString("XDG_DATA_HOME"),
  raylaneHome: trimmedString("RAYLANE_HOME").pipe(
    Config.flatMap((primary) =>
      Option.isSome(primary) ? Config.succeed(primary) : trimmedString("RAYLANE_HOME"),
    ),
  ),
  devServerUrl: localOption(Config.URL("VITE_DEV_SERVER_URL")),
  appUserModelIdOverride: trimmedString("RAYLANE_DESKTOP_APP_USER_MODEL_ID").pipe(
    Config.flatMap((primary) =>
      Option.isSome(primary)
        ? Config.succeed(primary)
        : trimmedString("RAYLANE_DESKTOP_APP_USER_MODEL_ID"),
    ),
  ),
  devRemoteRaylaneServerEntryPath: trimmedString("RAYLANE_DEV_REMOTE_T3_SERVER_ENTRY_PATH"),
  configuredBackendPort: localOption(Config.Port("RAYLANE_PORT")),
  commitHashOverride: trimmedString("RAYLANE_COMMIT_HASH"),
  desktopLanHostOverride: trimmedString("RAYLANE_DESKTOP_LAN_HOST"),
  desktopHttpsEndpointUrls: commaSeparatedStrings("RAYLANE_DESKTOP_HTTPS_ENDPOINTS"),
  otlpTracesUrl: trimmedString("RAYLANE_OTLP_TRACES_URL"),
  otlpMetricsUrl: trimmedString("RAYLANE_OTLP_METRICS_URL"),
  otlpLogsUrl: trimmedString("RAYLANE_OTLP_LOGS_URL"),
  otlpExportIntervalMs: Config.Int("RAYLANE_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "RAYLANE_OTLP_HEADERS").pipe(Config.option),
  otlpProtocol: Config.schema(OtlpProtocol, "RAYLANE_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  desktopLauncherPath: trimmedString("RAYLANE_DESKTOP_LAUNCHER_PATH"),
  appImagePath: trimmedString("APPIMAGE"),
  disableAutoUpdate: optionalBoolean("RAYLANE_DISABLE_AUTO_UPDATE"),
  mockUpdates: optionalBoolean("RAYLANE_DESKTOP_MOCK_UPDATES"),
  mockUpdateServerPort: Config.Port("RAYLANE_DESKTOP_MOCK_UPDATE_SERVER_PORT").pipe(
    Config.withDefault(3000),
  ),
});

export const layerTest = (env: Readonly<Record<string, string | undefined>>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: compactEnv(env) }));
