import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1),
  WEB_ORIGIN: z.url(),
  LEGACY_READ_ONLY: z.enum(['true','false']).optional(),
});

export function readConfig() {
  return schema.parse(process.env);
}
