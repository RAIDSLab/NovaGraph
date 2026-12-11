import type { ElementType } from "react";

import type { GraphSnapshotState } from "../../types";
import type VisualizerStore from "../../store";

import type {
  InputChangeResult,
  InputType,
} from "~/features/visualizer/inputs";

type ImportHandlerResult = GraphSnapshotState & {
  databaseName: string;
};

type ImportHandler = (data: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  values: Record<string, InputChangeResult<any>>;
  controller: VisualizerStore["controller"];
}) => Promise<ImportHandlerResult>;

type ImportValidator = (data: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  values: Record<string, InputChangeResult<any>>;
}) => {
  success: boolean;
  message?: string;
};

export interface ImportOption {
  // Display information for the menu
  label: string;
  value: string;
  icon: ElementType;

  // Display information for the input dialog
  title: string;
  description?: string;
  previewTitle?: string;
  previewDescription?: string;
  preview?: ElementType;
  note?: string;
  inputs: InputType[];
  validator?: ImportValidator;
  /**
   * Values to set on other inputs after one changes, such as the direction
   * switch after a file that declares its direction is chosen. The user can
   * still change those inputs afterwards.
   */
  onInputChange?: (
    key: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    result: InputChangeResult<any>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => Promise<Record<string, InputChangeResult<any>> | undefined>;
  handler: ImportHandler;
}
