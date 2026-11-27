import * as z from 'zod';

/** Shared by HTTP validation and backup scheduling. Filesystem checks belong to core. */
export const backupPolicySchema = z.object({
  enabled: z.boolean(),
  path: z.string().min(1),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
export type BackupPolicy = z.infer<typeof backupPolicySchema>;
