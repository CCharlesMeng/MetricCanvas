export interface DemoFilter {
  dims: Array<{ dim_name: string; operator?: unknown; dim_value_list: unknown[] }>;
  time?: { start?: string; end?: string };
}

export declare function readDemoFilter(filter: unknown): DemoFilter | undefined;
export declare function unsupportedDemoFilter(): import('../src/execute').DqeSimItemResult;
