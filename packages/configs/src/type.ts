import type { MEDO_ENV } from '@repo/types';

export type { MEDO_ENV };

/** 环境变量只区分环境和是否线上，连接信息不放这里。 */
export type ProcessEnv = {
  NODE_ENV?: 'production';
  MEDO_ENV?: MEDO_ENV;
  PROD?: '0' | '1';
};

export type PgConf = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  path: string;
};

/** 系统配置。服务启动读这份，不从环境变量拿数据库地址。 */
export type CONF = {
  /** 与 CMC-AI 保持相同的 AI 配置结构。 */
  AI?: {
    deepseek?: {
      apiKey: string;
      /** 支持 OpenAI 兼容代理和 Anthropic Messages 接口。 */
      baseUrl?: string;
      model?: string;
      protocol?: 'openai' | 'anthropic';
    };
  };
  redis: {
    host: string;
    port: number;
  };
  es: {
    node: string;
  };
  pg: PgConf;
  authorization: {
    jwt_secret: string;
    jwt_exp: number;
    admin: {
      username: string;
      password: string;
      nickname?: string;
      email?: string;
    };
    /** 第三方调用。请求头 `Authorization: Basic base64(app-id:app-secret)`。 */
    apps?: {
      'app-id': string;
      'app-secret': string;
      available?: boolean;
    }[];
  };
};
