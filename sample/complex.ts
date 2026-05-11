type Primitive = string | number | boolean | null;

export type SimpleUser = {
  id: string;
  name: string;
};

export type DeepReadonly<T> = {
  readonly [K in keyof T]: T[K] extends Primitive
    ? T[K]
    : T[K] extends Array<infer Item>
      ? ReadonlyArray<DeepReadonly<Item>>
      : DeepReadonly<T[K]>;
};

export type RouteParams<Path extends string> =
  Path extends `${infer _Start}:${infer Param}/${infer Rest}`
    ? { [K in Param | keyof RouteParams<Rest>]: string }
    : Path extends `${infer _Start}:${infer Param}`
      ? { [K in Param]: string }
      : {};

export interface ApiResponse<TPayload> {
  data: DeepReadonly<TPayload>;
  meta: {
    requestId: string;
    links: Record<string, RouteParams<"/org/:orgId/project/:projectId">>;
  };
}

export type ExpensiveApiShape = ApiResponse<{
  users: Array<SimpleUser & { roles: Array<"admin" | "editor" | "viewer"> }>;
  settings: {
    flags: Record<`feature_${number}`, boolean>;
    nested: DeepReadonly<{ a: { b: { c: { d: string[] } } } }>;
  };
}>;
