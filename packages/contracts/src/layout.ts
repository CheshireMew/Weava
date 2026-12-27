import * as z from 'zod';
export interface Block {
  id: string;
  type: string;
  props: Record<string, any>;
  children?: Block[];
  bindings?: Record<string, { source: 'entry' | 'field' | 'site'; key: string }>;
  style?: {
    width?: 'normal' | 'wide' | 'full';
    align?: 'left' | 'center' | 'right';
    padding?: number;
    gap?: number;
    background?: string;
    textColor?: string;
    fontSize?: number;
    headingSize?: number;
    columns?: { desktop: number; tablet: number; mobile: number };
  };
}
export const blockSchema: z.ZodType<Block> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    props: z.record(z.string(), z.any()).default({}),
    children: z.array(blockSchema).optional(),
    bindings: z
      .record(
        z.string(),
        z.object({ source: z.enum(['entry', 'field', 'site']), key: z.string().min(1) }),
      )
      .optional(),
    style: z
      .object({
        width: z.enum(['normal', 'wide', 'full']).optional(),
        align: z.enum(['left', 'center', 'right']).optional(),
        padding: z.number().min(0).max(160).optional(),
        gap: z.number().min(0).max(120).optional(),
        background: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .optional(),
        textColor: z
          .string()
          .regex(/^#[0-9a-f]{6}$/i)
          .optional(),
        fontSize: z.number().min(14).max(32).optional(),
        headingSize: z.number().min(20).max(72).optional(),
        columns: z
          .object({
            desktop: z.number().int().min(1).max(6),
            tablet: z.number().int().min(1).max(4),
            mobile: z.number().int().min(1).max(2),
          })
          .optional(),
      })
      .optional(),
  }),
);
export const layoutSchema = z.object({
  id: z.string().regex(/^[a-zA-Z][\w:-]*$/),
  label: z.string().min(1),
  kind: z.enum(['template', 'region', 'pattern']),
  appliesTo: z.enum(['page', 'content', 'any']).default('any'),
  blocks: z.array(blockSchema),
});
export type Layout = z.infer<typeof layoutSchema>;
