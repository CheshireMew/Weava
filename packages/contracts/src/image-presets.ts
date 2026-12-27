import * as z from 'zod';
export const mediaGroupSchema = z.object({
  id: z
    .string()
    .min(1)
    .refine((id) => id !== '__ungrouped__'),
  label: z.string().trim().min(1).max(100),
  archived: z.boolean().default(false),
});
export type MediaGroup = z.infer<typeof mediaGroupSchema>;
export const imageSpecSchema = z.object({
  width: z.number().int().min(16).max(2400),
  height: z.number().int().min(16).max(2400).optional(),
  fit: z.enum(['cover', 'contain']).default('cover'),
  format: z.enum(['webp', 'avif', 'jpeg', 'png']).default('webp'),
  quality: z.number().int().min(20).max(100).default(82),
});
export const imagePresetSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(100),
  archived: z.boolean().default(false),
  spec: imageSpecSchema,
});
export type ImageSpec = z.infer<typeof imageSpecSchema>;
