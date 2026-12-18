import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import amqp, { AmqpConnectionManager } from 'amqp-connection-manager';
import * as Minio from 'minio';
import * as winston from 'winston';

// Configure Logger
export const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      ),
    }),
  ],
});

// App Config
export const config = {
  port: process.env.PORT || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || 'tms_super_secret_access_key_987654321',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'tms_super_secret_refresh_key_123456789',
    accessExp: process.env.JWT_ACCESS_EXPIRATION || '24h',
    refreshExp: process.env.JWT_REFRESH_EXPIRATION || '30d',
  },
  minio: {
    endPoint: process.env.MINIO_ENDPOINT || 'localhost',
    port: Number(process.env.MINIO_PORT) || 9000,
    accessKey: process.env.MINIO_ACCESS_KEY || 'minio_admin',
    secretKey: process.env.MINIO_SECRET_KEY || 'minio_password',
    // Public-facing base URL for MinIO (rewrite docker-internal URLs for browsers)
    // Dev:  http://localhost:9000
    // Prod: https://cdn.terrifictravel.co.uk
    publicUrl: process.env.MINIO_PUBLIC_URL || 'http://localhost:9000',
  },
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT) || 6379,
    password: (process.env.REDIS_PASSWORD || '').trim() || undefined,
  },
  rabbitmq: {
    url: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
    exchange: 'travel.events',
  },
  smtp: {
    host: (process.env.SMTP_HOST || 'smtp.gmail.com').trim().replace(/^["']|["']$/g, ''),
    port: Number(process.env.SMTP_PORT) || 587,
    user: (process.env.SMTP_USER || '').trim().replace(/^["']|["']$/g, ''),
    pass: (process.env.SMTP_PASSWORD || '').trim().replace(/^["']|["']$/g, ''),
    from: (process.env.SMTP_FROM || 'no-reply@terrifictravel.co.uk').trim().replace(/^["']|["']$/g, ''),
  },
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  backendUrl: process.env.BACKEND_URL || 'http://localhost:3000',
  leadWebhookSecret: (process.env.LEAD_WEBHOOK_SECRET || 'tms_lead_webhook_secret_key_2026').trim().replace(/^["']|["']$/g, ''),
  metaPageAccessToken: (process.env.META_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '').trim().replace(/^["']|["']$/g, ''),
};

// Database Singleton
export const prisma = new PrismaClient();

// Redis Singleton
export const redis = new Redis({
  host: config.redis.host,
  port: config.redis.port,
  ...(config.redis.password ? { password: config.redis.password } : {}),
  lazyConnect: true,
});

// RabbitMQ Connection Singleton
export const rabbitMQConnection = amqp.connect([config.rabbitmq.url]);
rabbitMQConnection.on('connect', () => logger.info('RabbitMQ connected!'));
rabbitMQConnection.on('disconnect', (err: any) => logger.error('RabbitMQ disconnected!', err.err));

// MinIO Singleton
export const minioClient = new Minio.Client({
  endPoint: config.minio.endPoint,
  port: config.minio.port,
  useSSL: false,
  accessKey: config.minio.accessKey,
  secretKey: config.minio.secretKey,
});
