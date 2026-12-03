import type { BeString, UnionToIntersection } from '@m170/types';
import type { RouteHandler, RouteOptions } from 'fastify';

/** ============= 路由处理 ============= */

type APIItem = {
  method: unknown;
  req: unknown;
  resp: unknown;
};

type APIModel = {
  prefix: string;
  routes: {
    [key in `/${string}`]: {
      [key2 in `/${string}`]: APIItem;
    };
  };
};

type ToRouteGeneric<T extends APIItem> = {
  Body: T['method'] extends 'POST' ? T['req'] : unknown;
  Querystring: T['method'] extends 'GET' ? T['req'] : unknown;
  Reply: T['resp'];
  // Params?: RequestParamsDefault;
  // Headers?: RequestHeadersDefault;
};

type Route<T extends APIItem, Url extends string> = {
  url: Url;
  method: T['method'];
  handler: (
    ...items: Parameters<RouteHandler<ToRouteGeneric<T>>>
  ) => Promise<T['resp']>;
} & Omit<RouteOptions, 'url' | 'method' | 'handler'>;

export type APIRoutes<T extends APIModel> = UnionToIntersection<
  {
    [key in keyof T['routes']]: {
      [
        key2 in keyof T['routes'][key] as `${BeString<key>}${BeString<key2>}`
      ]: T['routes'][key][key2] extends APIItem
        ? Route<T['routes'][key][key2], `${BeString<key>}${BeString<key2>}`>
        : never;
    };
  }[keyof T['routes']]
>;

export type APISource<T extends APIModel> = UnionToIntersection<
  {
    [key in keyof T['routes']]: {
      [
        key2 in keyof T['routes'][key] as `${BeString<key>}${BeString<key2>}`
      ]: T['routes'][key][key2];
    };
  }[keyof T['routes']]
>;
