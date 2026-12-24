import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { RaylaneProjectFile, RAYLANE_PROJECT_FILE_SCHEMA_URL } from "@raylane/contracts";

import { fromLenientJson } from "./schemaJson.ts";

export const RaylaneProjectFileFromJson = fromLenientJson(RaylaneProjectFile);

const decodeRaylaneProjectFile = Schema.decodeExit(RaylaneProjectFileFromJson);

export function parseRaylaneProjectFile(contents: string): RaylaneProjectFile | null {
  const decoded = decodeRaylaneProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildRaylaneProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(RaylaneProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: RAYLANE_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
