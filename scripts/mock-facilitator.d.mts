export declare function startMockFacilitator(overrides?: {
  port?: number
  verify?: (body: unknown) => [number, unknown]
  settle?: (body: unknown) => [number, unknown]
  supported?: () => unknown
}): Promise<{ url: string; close: () => Promise<void> }>
