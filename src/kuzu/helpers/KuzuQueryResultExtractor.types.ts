export type SuccessQueryResult = {
  success: true;
  objects: Record<string, any>[];
  truncated?: boolean;
  totalCount?: number;
};

export type ErrorQueryResult = {
  success: false;
  message: string;
};
