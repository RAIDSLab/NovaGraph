import { FileCode2 } from "lucide-react";

import { downloadFile, stringifySafe } from "../utils";
import { prepareExportPayload } from "../prepare-export-payload";

import type { ExportOption } from "./types";

export const ExportJSON: ExportOption = {
  label: "Export to JSON",
  value: "export-to-json",
  icon: FileCode2,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export: (data: Record<string, any>) => {
    const json = JSON.stringify(
      prepareExportPayload(data),
      (_, value) => stringifySafe(value),
      2
    );
    downloadFile(json, "data.json", "application/json");
  },
};
